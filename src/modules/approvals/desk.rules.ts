/** `2026-12` → the first instant of that month and of the next (UTC), for a date filter. */
export function monthRange(month: string): { from: Date; to: Date } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return { from: new Date(Date.UTC(y, m - 1, 1)), to: new Date(Date.UTC(y, m, 1)) };
}

/** A decision is late when it came after the step's deadline (no deadline = never late). */
export function decidedLate(step: { due_at: Date | null; decided_at: Date | null }): boolean {
  return Boolean(step.due_at && step.decided_at && step.decided_at > step.due_at);
}

/** Who a reminder goes to: the people who can decide the open step, never the submitter. */
export function remindTargets(deciders: readonly bigint[], submittedBy: bigint | null): bigint[] {
  return [...new Set(deciders)].filter((id) => id !== submittedBy);
}
