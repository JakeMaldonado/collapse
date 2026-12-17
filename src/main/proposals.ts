import type { Proposal, ProposalChange } from '../shared/blocks/types'

export interface ProposalBook {
  /** Records something the assistant suggests. Nothing changes until the person accepts it. */
  create(kind: Proposal['kind'], summary: string, changes: readonly ProposalChange[], whole?: { payload: unknown; planId?: string }): Proposal
  /**
   * Accepts or rejects a proposal. On accept, only the changes the person left ticked are applied.
   * A proposal can be resolved once.
   */
  resolve(id: unknown, accept: unknown, chosen?: unknown): Promise<Proposal>
}

export type ApplyChanges = (kind: Proposal['kind'], payloads: readonly unknown[], proposedAt?: number) => Promise<void>

/** Holds the assistant's suggestions until the person decides. This is the only path by which the assistant changes anything. */
export function createProposalBook(apply: ApplyChanges, version?: () => number): ProposalBook {
  const pending = new Map<string, Proposal>()
  /** For all-or-nothing suggestions: the one thing that is applied on accept. */
  const wholes = new Map<string, unknown>()
  const proposedAt = new WeakMap<Proposal, number>()
  let counter = 0
  return {
    create(kind, summary, changes, whole) {
      const proposal: Proposal = { id: `proposal-${Date.now().toString(36)}-${counter++}`, kind, summary, changes, status: 'pending', ...(whole ? { atomic: true, ...(whole.planId ? { planId: whole.planId } : {}) } : {}) }
      if (version) proposedAt.set(proposal, version())
      pending.set(proposal.id, proposal)
      if (whole) wholes.set(proposal.id, whole.payload)
      return proposal
    },
    async resolve(id, accept, chosen) {
      const proposal = typeof id === 'string' ? pending.get(id) : undefined
      if (!proposal) throw new Error('That suggestion is no longer waiting. It may already have been decided, or the app was restarted since.')
      const indexes = Array.isArray(chosen) ? chosen.filter((index): index is number => Number.isInteger(index) && index >= 0 && index < proposal.changes.length) : proposal.changes.map((_, index) => index)
      if (accept === true) await apply(proposal.kind, proposal.atomic ? [wholes.get(proposal.id)] : [...new Set(indexes)].map((index) => proposal.changes[index]!.payload), proposedAt.get(proposal))
      pending.delete(proposal.id)
      wholes.delete(proposal.id)
      return { ...proposal, status: accept === true ? 'accepted' : 'rejected' }
    },
  }
}
