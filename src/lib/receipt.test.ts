import { describe, expect, it } from 'vitest'
import { evaluateEligibility } from './circuit'
import { computeCommitment, computePolicyHash, hashText } from './crypto'
import { buildReceipt, verifyReceipt, type ReceiptPayload } from './receipt'
import { buildRevealKey, parseRevealKey } from './revealKey'
import type { Award, Bid, Tender } from '../types'

const TENDER = 'RFQ-RCPT'
const A = '0x2222222222222222222222222222222222222222'
const B = '0x3333333333333333333333333333333333333333'
const C = '0x4444444444444444444444444444444444444444'
const salt = (byte: string) => `0x${byte.repeat(32)}`
const docHash = hashText('doc')

const policy: Tender['policy'] = {
  currency: 'NGN',
  commitDeadline: 1_000,
  revealDeadline: 2_000,
  requiredDocuments: [],
  ruleVersion: 'lowest-eligible-v1',
  tieRule: 'earliest-commit',
}

const tender: Tender = {
  id: TENDER,
  reference: TENDER,
  title: '',
  description: '',
  organization: '',
  status: 'awarded',
  createdAt: 0,
  policy,
  policyHash: computePolicyHash(TENDER, policy),
  bidders: [A, B, C],
  itemName: '',
  quantity: 1,
  budgetKobo: '1',
  location: '',
}

function attested(value: boolean) {
  return evaluateEligibility(
    (['A', 'B', 'C', 'D'] as const).map((key) => ({ key, label: key, value, provenance: 'test' })),
    0,
  )
}

function revealed(id: string, wallet: string, price: string, saltByte: string, eligible: boolean, committedAt: number): Bid {
  const fields = { tenderId: TENDER, bidder: wallet, priceKobo: price, documentHash: docHash, salt: salt(saltByte) }
  return {
    id,
    tenderId: TENDER,
    supplierId: wallet,
    supplierName: id,
    wallet,
    priceKobo: price,
    documentHash: docHash,
    salt: salt(saltByte),
    commitment: computeCommitment(fields),
    committedAt,
    revealedAt: 1_500,
    status: 'revealed',
    localReference: hashText(id),
    eligibility: attested(eligible),
  }
}

const bids: Bid[] = [
  revealed('BID-A', A, '1100000', 'aa', true, 100),
  revealed('BID-B', B, '1000000', 'bb', false, 200),
  {
    id: 'BID-C',
    tenderId: TENDER,
    supplierId: C,
    supplierName: 'C',
    wallet: C,
    commitment: hashText('sealed-c'),
    committedAt: 300,
    status: 'committed',
    localReference: hashText('c'),
  },
]

const award: Award = {
  tenderId: TENDER,
  winningBidId: 'BID-A',
  priceKobo: '1100000',
  approvedBy: A,
  approvedAt: 2_500,
  localReference: hashText('award'),
  policyHash: tender.policyHash,
  commitment: bids[0].commitment,
  complianceNote: 'Lowest eligible',
}

const winnerReveal = { priceKobo: '1100000', documentHash: docHash, salt: salt('aa') }
const bidsCheck = (receipt: ReceiptPayload) => verifyReceipt(receipt, winnerReveal).find((check) => check.label === 'All revealed bids')!

describe('receipt v3', () => {
  const receipt = buildReceipt(tender, award, bids)

  it('lists unrevealed commitments without any sealed fields', () => {
    expect(receipt.version).toBe(3)
    expect(receipt.ranked.map((bid) => bid.id)).toEqual(['BID-A', 'BID-B'])
    expect(receipt.excluded).toEqual([
      { id: 'BID-C', bidder: C, commitment: bids[2].commitment, committedAt: 300, status: 'committed' },
    ])
  })

  it('passes every check for an honest receipt', () => {
    expect(verifyReceipt(receipt, winnerReveal).every((check) => check.ok)).toBe(true)
  })

  it('catches a cheaper rival marked ineligible against its own inputs', () => {
    const tampered: ReceiptPayload = {
      ...receipt,
      ranked: receipt.ranked.map((bid) => (bid.id === 'BID-B' ? { ...bid, bits: [true, true, true, true] as [boolean, boolean, boolean, boolean] } : bid)),
    }
    expect(bidsCheck(tampered).ok).toBe(false)
  })

  it('catches an edited losing price', () => {
    const tampered: ReceiptPayload = {
      ...receipt,
      ranked: receipt.ranked.map((bid) => (bid.id === 'BID-B' ? { ...bid, priceKobo: '2000000' } : bid)),
    }
    expect(bidsCheck(tampered).ok).toBe(false)
  })

  it('catches a commitment written after the deadline', () => {
    const tampered: ReceiptPayload = {
      ...receipt,
      excluded: [{ ...receipt.excluded![0], committedAt: 1_001 }],
    }
    expect(bidsCheck(tampered).ok).toBe(false)
  })

  it('reports that a version 2 receipt cannot be fully checked', () => {
    expect(bidsCheck({ ...receipt, version: 2 }).ok).toBe(false)
  })
})

describe('reveal key', () => {
  it('round-trips and rejects files that are not reveal keys', () => {
    const key = buildRevealKey({
      tenderId: TENDER,
      bidId: 'BID-A',
      bidder: A,
      commitment: bids[0].commitment,
      priceKobo: '1100000',
      documentHash: docHash,
      documentName: 'quote.pdf',
      salt: salt('aa'),
    })
    expect(parseRevealKey(JSON.stringify(key))).toEqual(key)
    expect(() => parseRevealKey('not json')).toThrow()
    expect(() => parseRevealKey(JSON.stringify({ ...key, salt: '0x12' }))).toThrow()
    expect(() => parseRevealKey(JSON.stringify({ ...key, kind: 'receipt' }))).toThrow()
  })
})
