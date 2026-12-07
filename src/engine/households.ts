import type { GroupState, HouseholdId, Member, MemberId, ResponsibilityId } from './types';

/**
 * Household lookups (docs/adr/0010-households.md).
 *
 * A Job whose turns go to Households has one Rotation place per Household (and one per Member
 * on their own). The engine keeps every seat, queue place and swap keyed by a Member id, so a
 * Household's are held under its **lead**: its first active Member in the Group's order. Every
 * Member of the Household shares what the lead holds: it is their turn, they may say "Can't make
 * it" for it, and Dates off and double booking count all of them. `turnHolder` maps a Member to
 * the id their turns of a Job are held under, and `sharers` maps a holder back to its people.
 *
 * In a Group with no Households (or for a Job whose turns go to each person) both are the
 * identity, so nothing changes.
 */

/** Whether a Job's turns go to Households: a take-turns Job set to "Each household". */
export function turnsByHousehold(state: GroupState, responsibilityId: ResponsibilityId): boolean {
  const job = state.responsibilities.find((r) => r.id === responsibilityId);
  return job !== undefined && job.kind === 'turns' && job.turnsGoTo === 'household';
}

/** The Household of an active Member, or `null` when they are on their own (or left). */
export function householdOf(state: GroupState, memberId: MemberId | null): HouseholdId | null {
  if (memberId === null) return null;
  const member = state.members.find((m) => m.id === memberId);
  if (!member || member.leftAt !== null || member.householdId === null) return null;
  return state.households.some((h) => h.id === member.householdId) ? member.householdId : null;
}

/** The active Members of a Household, in the Group's order. */
export function householdMembers(state: GroupState, householdId: HouseholdId): Member[] {
  return state.members.filter((m) => m.leftAt === null && m.householdId === householdId);
}

/** The Member a Household's turns are held under: its first active Member in the Group's order. */
export function householdLead(state: GroupState, householdId: HouseholdId): MemberId | null {
  return householdMembers(state, householdId)[0]?.id ?? null;
}

/**
 * The Member id that `memberId`'s turns of this Job are held under: their Household's lead when
 * the Job's turns go to Households, else themselves.
 */
export function turnHolder(state: GroupState, memberId: MemberId, responsibilityId: ResponsibilityId): MemberId {
  if (!turnsByHousehold(state, responsibilityId)) return memberId;
  const household = householdOf(state, memberId);
  return household === null ? memberId : (householdLead(state, household) ?? memberId);
}

/**
 * Everyone who shares a seat of this Job held by `memberId`: the Household's active Members when
 * the Job's turns go to Households and they are in one, else just `memberId`.
 */
export function sharers(state: GroupState, memberId: MemberId, responsibilityId: ResponsibilityId): MemberId[] {
  if (!turnsByHousehold(state, responsibilityId)) return [memberId];
  const household = householdOf(state, memberId);
  return household === null ? [memberId] : householdMembers(state, household).map((m) => m.id);
}
