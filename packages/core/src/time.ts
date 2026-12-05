export type DateInput = string | number | Date;

export interface PausableSession {
  startedAt: DateInput;
  pausedAt?: DateInput | null;
  pausedMs?: number;
  endedAt?: DateInput | null;
}

export function toDate(value: DateInput): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Invalid date: ${String(value)}`);
  }
  return date;
}

/**
 * Active milliseconds exclude paused time. While paused, pausedAt is the
 * effective end; when resumed, the pause duration is accumulated in pausedMs.
 */
export function activeMilliseconds(session: PausableSession, now: DateInput = new Date()): number {
  const start = toDate(session.startedAt).getTime();
  const end = session.endedAt
    ? toDate(session.endedAt).getTime()
    : session.pausedAt
      ? toDate(session.pausedAt).getTime()
      : toDate(now).getTime();
  const pausedMs = Math.max(0, Math.round(session.pausedMs ?? 0));
  return Math.max(0, end - start - pausedMs);
}

export function activeMinutes(session: PausableSession, now: DateInput = new Date()): number {
  return activeMilliseconds(session, now) / 60_000;
}

/** "1س 24د" — Arabic UI, Latin digits. */
export function formatDuration(totalMinutes: number): string {
  if (!Number.isFinite(totalMinutes) || totalMinutes < 0) {
    throw new RangeError('totalMinutes must be a non-negative finite number');
  }
  const minutes = Math.floor(totalMinutes);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}د`;
  if (rest === 0) return `${hours}س`;
  return `${hours}س ${rest}د`;
}
