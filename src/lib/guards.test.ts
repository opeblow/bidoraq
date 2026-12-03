import { describe, expect, it } from 'vitest'
import {
  canAttest,
  canCloseCommitments,
  canCommit,
  canFinalize,
  canReveal,
  canStartEvaluation,
  requireRole,
} from './guards'
import { evaluateEligibility } from './circuit'
import type { Bid, Tender } from '../types'

const SUPPLIER_A = '0x2222222222222222222222222222222222222222'
const SUPPLIER_B = '0x3333333333333333333333333333333333333333'
const OUTSIDER = '0x9999999999999999999999999999999999999999'

function tender(overrides: Partial<Tender> = {}): Tender {
  return {
    id: 'RFQ-1',
    reference: 'RFQ-1',
    title: 'Laptops',
    description: '',
    organization: 'Org',
    status: 'open',
    createdAt: 0,
    policy: {
      currency: 'NGN',
      commitDeadline: 1_000,
      revealDeadline: 2_000,
      requiredDocuments: [],
      ruleVersion: 'lowest-eligible-v1',
      tieRule: 'earliest-commit',
    },
    policyHash: '0x0',
    bidders: [SUPPLIER_A, SUPPLIER_B],
    itemName: 'Laptop',
    quantity: 1,
    budgetKobo: '100',
    location: 'Abuja',
    ...overrides,
  }
}

function sealed(wallet: string, overrides: Partial<Bid> = {}): Bid {
  return {
    id: `BID-${wallet.slice(2, 6)}`,
    tenderId: 'RFQ-1',
    supplierId: wallet,
    supplierName: 'Supplier',
    wallet,
    commitment: '0x0',
    committedAt: 500,
    status: 'committed',
    localReference: '0x0',
    ...overrides,
  }
}

const allTrue = evaluateEligibility(
  (['A', 'B', 'C', 'D'] as const).map((key) => ({ key, label: key, value: true, provenance: 'test' })),
  0,
)

describe('commit guard', () => {
  it('refuses uninvited wallets, late commits and duplicates', () => {
    expect(canCommit(tender(), [], SUPPLIER_A, 900).ok).toBe(true)
    expect(canCommit(tender(), [], OUTSIDER, 900).ok).toBe(false)
    expect(canCommit(tender(), [], SUPPLIER_A, 1_001).ok).toBe(false)
    expect(canCommit(tender(), [sealed(SUPPLIER_A)], SUPPLIER_A, 900).ok).toBe(false)
    expect(canCommit(tender({ status: 'closed' }), [], SUPPLIER_A, 900).ok).toBe(false)
  })

  it('treats an empty invite list as open to any wallet', () => {
    expect(canCommit(tender({ bidders: [] }), [], OUTSIDER, 900).ok).toBe(true)
  })
})

describe('close guard', () => {
  it('keeps the window open until the deadline unless every invitee committed', () => {
    expect(canCloseCommitments(tender(), [sealed(SUPPLIER_A)], 900).ok).toBe(false)
    expect(canCloseCommitments(tender(), [sealed(SUPPLIER_A), sealed(SUPPLIER_B)], 900).ok).toBe(true)
    expect(canCloseCommitments(tender(), [], 1_001).ok).toBe(true)
    expect(canCloseCommitments(tender({ bidders: [] }), [sealed(SUPPLIER_A)], 900).ok).toBe(false)
  })
})

describe('reveal guard', () => {
  const bid = sealed(SUPPLIER_A)

  it('refuses a reveal while commitments are still open', () => {
    expect(canReveal(tender(), bid, SUPPLIER_A, 900).ok).toBe(false)
  })

  it('allows a reveal once commitments close by status or by clock', () => {
    expect(canReveal(tender({ status: 'closed' }), bid, SUPPLIER_A, 900).ok).toBe(true)
    expect(canReveal(tender(), bid, SUPPLIER_A, 1_500).ok).toBe(true)
  })

  it('refuses other wallets, repeat reveals and late reveals', () => {
    const closed = tender({ status: 'closed' })
    expect(canReveal(closed, bid, SUPPLIER_B, 1_500).ok).toBe(false)
    expect(canReveal(closed, { ...bid, status: 'revealed' }, SUPPLIER_A, 1_500).ok).toBe(false)
    expect(canReveal(closed, bid, SUPPLIER_A, 2_001).ok).toBe(false)
    expect(canReveal(tender({ status: 'awarded' }), bid, SUPPLIER_A, 1_500).ok).toBe(false)
  })
})

describe('evaluation guard', () => {
  const closed = tender({ status: 'closed' })

  it('waits for every reveal or the reveal deadline', () => {
    const pending = [sealed(SUPPLIER_A, { status: 'revealed' }), sealed(SUPPLIER_B)]
    expect(canStartEvaluation(closed, pending, 1_500).ok).toBe(false)
    expect(canStartEvaluation(closed, pending, 2_001).ok).toBe(true)
    const done = pending.map((bid) => ({ ...bid, status: 'revealed' as const }))
    expect(canStartEvaluation(closed, done, 1_500).ok).toBe(true)
    expect(canStartEvaluation(tender(), done, 2_001).ok).toBe(false)
  })
})

describe('attestation and award guards', () => {
  const revealed = sealed(SUPPLIER_A, { status: 'revealed' })

  it('only attests revealed bids during evaluation', () => {
    expect(canAttest(tender({ status: 'evaluation' }), revealed).ok).toBe(true)
    expect(canAttest(tender({ status: 'closed' }), revealed).ok).toBe(false)
    expect(canAttest(tender({ status: 'awarded' }), revealed).ok).toBe(false)
    expect(canAttest(tender({ status: 'evaluation' }), sealed(SUPPLIER_A)).ok).toBe(false)
  })

  it('blocks the award while any revealed bid is unattested', () => {
    const evaluation = tender({ status: 'evaluation' })
    const other = sealed(SUPPLIER_B, { status: 'revealed' })
    expect(canFinalize(evaluation, [{ ...revealed, eligibility: allTrue }, other]).ok).toBe(false)
    expect(canFinalize(evaluation, [{ ...revealed, eligibility: allTrue }, { ...other, eligibility: allTrue }]).ok).toBe(true)
    expect(canFinalize(tender({ status: 'closed' }), []).ok).toBe(false)
  })

  it('checks the acting role', () => {
    expect(requireRole('buyer', 'buyer').ok).toBe(true)
    expect(requireRole('supplier', 'buyer').ok).toBe(false)
  })
})
