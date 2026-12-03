import type { Bid, Role, Tender } from '../types'

/**
 * Pure lifecycle guards. The store calls these before every write so the
 * rules hold no matter which page (or script) triggers the action.
 * Every guard takes `now` explicitly so it can be tested deterministically.
 */
export type GuardResult = { ok: true } | { ok: false; reason: string }

const pass: GuardResult = { ok: true }
const fail = (reason: string): GuardResult => ({ ok: false, reason })

const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

const roleNames: Record<Role, string> = {
  buyer: 'Buyer',
  supplier: 'Supplier',
  reviewer: 'Reviewer',
  approver: 'Approver',
  auditor: 'Auditor',
}

export function requireRole(current: Role, expected: Role): GuardResult {
  return current === expected
    ? pass
    : fail(`${roleNames[expected]} role required. You are acting as ${current}.`)
}

/** An empty invite list means the tender is open to any wallet. */
export function isInvited(tender: Tender, address: string) {
  return tender.bidders.length === 0 || tender.bidders.some((bidder) => sameAddress(bidder, address))
}

function tenderBids(tender: Tender, bids: Bid[]) {
  return bids.filter((bid) => bid.tenderId === tender.id)
}

export function canCommit(tender: Tender, bids: Bid[], address: string, now: number): GuardResult {
  if (tender.status !== 'open') return fail('This tender is not open for commitments.')
  if (now > tender.policy.commitDeadline) return fail('The commitment deadline has passed.')
  if (!isInvited(tender, address)) return fail('This wallet is not on the invited supplier list for the tender.')
  if (tenderBids(tender, bids).some((bid) => sameAddress(bid.wallet, address))) {
    return fail('This wallet already has a commitment on this tender.')
  }
  return pass
}

/**
 * Commitments may close early only when every invited supplier has already
 * committed. Otherwise the buyer must wait for the locked deadline, so no
 * invited supplier is cut out of the window the policy hash promised.
 */
export function canCloseCommitments(tender: Tender, bids: Bid[], now: number): GuardResult {
  if (tender.status !== 'open') return fail('Only an open tender can close commitments.')
  if (now > tender.policy.commitDeadline) return pass
  const committed = tenderBids(tender, bids)
  const everyoneCommitted =
    tender.bidders.length > 0 &&
    tender.bidders.every((bidder) => committed.some((bid) => sameAddress(bid.wallet, bidder)))
  return everyoneCommitted
    ? pass
    : fail('The commitment window is still open and not every invited supplier has committed.')
}

/** True once no new commitment can be written, by status or by clock. */
export function commitmentsClosed(tender: Tender, now: number) {
  return tender.status === 'closed' || (tender.status === 'open' && now > tender.policy.commitDeadline)
}

/**
 * Reveals are only accepted after commitments are closed. Revealing while
 * the tender is open would let later bidders see a competitor's price.
 */
export function canReveal(tender: Tender, bid: Bid, address: string, now: number): GuardResult {
  if (!sameAddress(bid.wallet, address)) return fail('Only the original bidder wallet can reveal this commitment.')
  if (bid.status === 'revealed') return fail('This commitment has already been revealed.')
  if (!commitmentsClosed(tender, now)) {
    return fail('Reveals open after commitments close, so no bidder can see a price before the window ends.')
  }
  if (now > tender.policy.revealDeadline) return fail('The reveal window has closed.')
  return pass
}

/**
 * Evaluation may start once the reveal window is over, or earlier if every
 * commitment has already been revealed. Starting sooner would let an award
 * leave out suppliers who are still inside their reveal window.
 */
export function canStartEvaluation(tender: Tender, bids: Bid[], now: number): GuardResult {
  if (tender.status !== 'closed') return fail('Close commitments before opening evaluation.')
  if (now > tender.policy.revealDeadline) return pass
  const pending = tenderBids(tender, bids).filter((bid) => bid.status !== 'revealed')
  return pending.length === 0
    ? pass
    : fail(`${pending.length} commitment(s) can still be revealed until the reveal deadline.`)
}

export function canAttest(tender: Tender, bid: Bid): GuardResult {
  if (bid.tenderId !== tender.id) return fail('This bid does not belong to the tender.')
  if (tender.status !== 'evaluation') return fail('Eligibility can only be attested while the tender is in evaluation.')
  if (bid.status !== 'revealed') return fail('Only a revealed bid can be attested.')
  return pass
}

/** Every revealed bid must carry an attestation, so a cheaper bid cannot be skipped by leaving it unreviewed. */
export function canFinalize(tender: Tender, bids: Bid[]): GuardResult {
  if (tender.status !== 'evaluation') return fail('Only a tender in evaluation can be awarded.')
  const unattested = tenderBids(tender, bids).filter((bid) => bid.status === 'revealed' && !bid.eligibility)
  return unattested.length === 0
    ? pass
    : fail(`${unattested.length} revealed bid(s) still need an eligibility attestation.`)
}
