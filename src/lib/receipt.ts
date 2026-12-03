import { comparePrice, selectWinner } from './award'
import { evaluateEligibility, eligibilityLabels } from './circuit'
import { computePolicyHash, isBytes32, verifyCommitment } from './crypto'
import type { Award, Bid, BidStatus, OnChainVerdict, Policy, Tender } from '../types'

type Bits = [boolean, boolean, boolean, boolean]

export interface ReceiptBid {
  id: string
  bidder: string
  commitment: string
  priceKobo: string
  documentHash: string
  salt: string
  committedAt: number
  eligible: boolean
  /** Reviewer-attested inputs A–D. Present from receipt version 3. */
  bits?: Bits
}

/** A commitment that never became a valid reveal. Listed so an auditor can see every bid that was sealed. */
export interface ExcludedBid {
  id: string
  bidder: string
  commitment: string
  committedAt: number
  status: Exclude<BidStatus, 'revealed'>
}

export interface ReceiptPayload {
  version: 2 | 3
  tenderId: string
  policy: Policy
  policyHash: string
  winningBidId: string
  priceKobo: string
  localReference: string
  approvedBy: string
  approvedAt: number
  complianceNote: string
  ranked: ReceiptBid[]
  /** Present from receipt version 3. */
  excluded?: ExcludedBid[]
  eligibilityProof?: OnChainVerdict
}

export interface RevealedFields {
  priceKobo: string
  documentHash: string
  salt: string
}

export interface VerificationCheck {
  label: string
  ok: boolean
  detail: string
}

export function buildReceipt(tender: Tender, award: Award, bids: Bid[]): ReceiptPayload {
  const winner = bids.find((bid) => bid.id === award.winningBidId)
  if (!winner) throw new Error('The winning bid is not available to build a receipt.')

  const tenderBids = bids.filter((bid) => bid.tenderId === tender.id)
  const ranked: ReceiptBid[] = tenderBids
    .filter((bid) => bid.status === 'revealed')
    .map((bid) => {
      if (!bid.priceKobo || !bid.documentHash || !bid.salt) {
        throw new Error(`Revealed bid ${bid.id} is missing its revealed fields.`)
      }
      return {
        id: bid.id,
        bidder: bid.wallet,
        commitment: bid.commitment,
        priceKobo: bid.priceKobo,
        documentHash: bid.documentHash,
        salt: bid.salt,
        committedAt: bid.committedAt,
        eligible: bid.eligibility?.result === true,
        bits: bid.eligibility?.bits ?? [false, false, false, false],
      }
    })
  const excluded: ExcludedBid[] = tenderBids
    .filter((bid): bid is Bid & { status: ExcludedBid['status'] } => bid.status !== 'revealed')
    .map((bid) => ({
      id: bid.id,
      bidder: bid.wallet,
      commitment: bid.commitment,
      committedAt: bid.committedAt,
      status: bid.status,
    }))

  return {
    version: 3,
    tenderId: tender.id,
    policy: tender.policy,
    policyHash: tender.policyHash,
    winningBidId: award.winningBidId,
    priceKobo: award.priceKobo,
    localReference: award.localReference,
    approvedBy: award.approvedBy,
    approvedAt: award.approvedAt,
    complianceNote: award.complianceNote,
    ranked,
    excluded,
    eligibilityProof: winner.eligibility?.onChain,
  }
}

export function parseReceipt(text: string): ReceiptPayload {
  const parsed = JSON.parse(text) as ReceiptPayload
  if (
    (parsed.version !== 2 && parsed.version !== 3) ||
    typeof parsed.tenderId !== 'string' ||
    !parsed.policy ||
    typeof parsed.policyHash !== 'string' ||
    typeof parsed.localReference !== 'string' ||
    typeof parsed.winningBidId !== 'string' ||
    !Array.isArray(parsed.ranked)
  ) {
    throw new Error('This file is not a Bidoraq version 2 or 3 receipt.')
  }
  return parsed
}

function rankedWinner(receipt: ReceiptPayload): ReceiptBid | null {
  const candidates = receipt.ranked.filter((bid) => bid.eligible)
  if (candidates.length === 0) return null
  return [...candidates].sort((a, b) => {
    const priceDelta = comparePrice(a.priceKobo, b.priceKobo)
    if (priceDelta !== 0) return priceDelta
    if (receipt.policy.tieRule === 'earliest-commit') return a.committedAt - b.committedAt
    return a.bidder.localeCompare(b.bidder)
  })[0]
}

function bitInputs(bits: Bits) {
  return (['A', 'B', 'C', 'D'] as const).map((key, index) => ({
    key,
    label: eligibilityLabels[key],
    value: bits[index],
    provenance: 'Receipt',
  }))
}

/**
 * Re-checks every revealed bid, not only the winner. Without this, a
 * publisher could mark a cheaper rival ineligible or edit a losing price
 * and the award rule would still appear to hold.
 */
function verifyRankedBids(receipt: ReceiptPayload): VerificationCheck {
  const label = 'All revealed bids'
  if (receipt.version < 3) {
    return { label, ok: false, detail: 'Version 2 receipts do not carry eligibility inputs. Re-export the receipt to check every bid.' }
  }
  const problems: string[] = []
  for (const bid of receipt.ranked) {
    const fieldsValid = /^\d+$/.test(bid.priceKobo) && isBytes32(bid.documentHash) && isBytes32(bid.salt)
    const commitmentOk = fieldsValid && verifyCommitment(bid.commitment, {
      tenderId: receipt.tenderId,
      bidder: bid.bidder,
      priceKobo: bid.priceKobo,
      documentHash: bid.documentHash,
      salt: bid.salt,
    })
    if (!commitmentOk) problems.push(`${bid.id}: revealed fields do not reproduce its commitment`)
    if (!bid.bits || bid.bits.length !== 4) {
      problems.push(`${bid.id}: eligibility inputs missing`)
    } else if (evaluateEligibility(bitInputs(bid.bits), 0).result !== bid.eligible) {
      problems.push(`${bid.id}: eligibility does not match the circuit output for its inputs`)
    }
    if (bid.committedAt > receipt.policy.commitDeadline) problems.push(`${bid.id}: committed after the deadline`)
  }
  for (const bid of receipt.excluded ?? []) {
    if (bid.committedAt > receipt.policy.commitDeadline) problems.push(`${bid.id}: committed after the deadline`)
  }
  const ids = [...receipt.ranked, ...(receipt.excluded ?? [])].map((bid) => bid.id)
  if (new Set(ids).size !== ids.length) problems.push('duplicate bid IDs in the receipt')

  if (problems.length > 0) return { label, ok: false, detail: `Failed: ${problems.join('; ')}.` }
  const excludedCount = receipt.excluded?.length ?? 0
  return {
    label,
    ok: true,
    detail: `${receipt.ranked.length} revealed bid(s) reproduce their commitments and circuit outputs${excludedCount ? `; ${excludedCount} unrevealed commitment(s) listed` : ''}.`,
  }
}

export function verifyReceipt(receipt: ReceiptPayload, revealed: RevealedFields): VerificationCheck[] {
  const policyOk = computePolicyHash(receipt.tenderId, receipt.policy).toLowerCase() === receipt.policyHash.toLowerCase()
  const winningBid = receipt.ranked.find((bid) => bid.id === receipt.winningBidId)
  const revealedComplete = Boolean(revealed.priceKobo && revealed.documentHash && revealed.salt)
  const commitmentOk = revealedComplete && winningBid
    ? verifyCommitment(winningBid.commitment, {
        tenderId: receipt.tenderId,
        bidder: winningBid.bidder,
        priceKobo: revealed.priceKobo,
        documentHash: revealed.documentHash,
        salt: revealed.salt,
      })
    : false
  const computed = rankedWinner(receipt)
  const ruleOk = computed?.id === receipt.winningBidId && computed.priceKobo === receipt.priceKobo

  return [
    {
      label: 'Policy hash',
      ok: policyOk,
      detail: policyOk
        ? 'The published deadlines and rule reproduce the locked policy hash.'
        : 'The published policy fields do not reproduce the locked policy hash.',
    },
    {
      label: 'Winning commitment',
      ok: commitmentOk,
      detail: revealedComplete
        ? commitmentOk
          ? 'The revealed price, document hash and salt reproduce the sealed commitment.'
          : 'The reveal inputs do not reproduce the winning commitment.'
        : 'Supply all three revealed fields before the commitment can be verified.',
    },
    {
      label: 'Award rule',
      ok: ruleOk,
      detail: ruleOk
        ? 'The published winner matches the lowest eligible quotation under the locked rule.'
        : 'The published winner violates the lowest-eligible award rule.',
    },
    verifyRankedBids(receipt),
  ]
}

export function receiptForTender(tender: Tender, bids: Bid[]) {
  return selectWinner(bids.filter((bid) => bid.tenderId === tender.id), tender.policy)
}

export function downloadJson(payload: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}
