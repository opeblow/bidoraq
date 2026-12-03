import { isBytes32 } from './crypto'

/**
 * The supplier's private copy of the sealed fields. It is handed to the
 * supplier at commit time and is never written to the shared workspace.
 */
export interface RevealKey {
  kind: 'bidoraq-reveal-key'
  version: 1
  tenderId: string
  bidId: string
  bidder: string
  commitment: string
  priceKobo: string
  documentHash: string
  documentName: string
  salt: string
}

export function buildRevealKey(input: Omit<RevealKey, 'kind' | 'version'>): RevealKey {
  return { kind: 'bidoraq-reveal-key', version: 1, ...input }
}

export function parseRevealKey(text: string): RevealKey {
  let parsed: Partial<RevealKey>
  try {
    parsed = JSON.parse(text) as Partial<RevealKey>
  } catch {
    throw new Error('This file is not valid JSON.')
  }
  if (
    parsed.kind !== 'bidoraq-reveal-key' ||
    parsed.version !== 1 ||
    typeof parsed.tenderId !== 'string' ||
    typeof parsed.bidId !== 'string' ||
    typeof parsed.priceKobo !== 'string' ||
    !/^\d+$/.test(parsed.priceKobo) ||
    typeof parsed.documentHash !== 'string' ||
    !isBytes32(parsed.documentHash) ||
    typeof parsed.salt !== 'string' ||
    !isBytes32(parsed.salt)
  ) {
    throw new Error('This file is not a Bidoraq reveal key.')
  }
  return parsed as RevealKey
}
