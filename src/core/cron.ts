/**
 * Cron expressions for the jobs a session schedules with Claude Code's CronCreate / ScheduleWakeup / /loop (they reach
 * the app as the Stop hook's session_crons): when one fires next, in local time, and a plain reading of it.
 * Five fields (minute hour day-of-month month day-of-week) with *, lists, ranges and steps; that is all Claude writes.
 */
function field(spec: string, lo: number, hi: number): Set<number> | undefined {
  if (spec === '*' || spec === '?') return undefined;
  const out = new Set<number>();
  for (const part of spec.split(',')) {
    const [range, stepS] = part.split('/');
    const step = stepS ? Math.max(1, Number(stepS)) : 1;
    let a = lo;
    let b = hi;
    if (range !== '*') {
      const [x, y] = range.split('-').map(Number);
      a = x;
      b = y ?? (stepS ? hi : x);
    }
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    for (let v = a; v <= b; v += step) out.add(v === 7 && hi === 6 ? 0 : v);
  }
  return out;
}

/** The next time (ms) the expression matches after `from`, within a year; undefined when it can't be read. */
export function nextFire(expr: string, from = Date.now()): number | undefined {
  const f = expr.trim().split(/\s+/);
  if (f.length !== 5) return undefined;
  const [mi, ho, dm, mo, dw] = [field(f[0], 0, 59), field(f[1], 0, 23), field(f[2], 1, 31), field(f[3], 1, 12), field(f[4], 0, 6)];
  const t = new Date(from);
  t.setSeconds(0, 0);
  t.setMinutes(t.getMinutes() + 1);
  for (let i = 0; i < 366 * 24 * 60; i++) {
    const ok =
      (!mo || mo.has(t.getMonth() + 1)) &&
      (!dm || !dw ? (!dm || dm.has(t.getDate())) && (!dw || dw.has(t.getDay())) : dm.has(t.getDate()) || dw.has(t.getDay())) &&
      (!ho || ho.has(t.getHours())) &&
      (!mi || mi.has(t.getMinutes()));
    if (ok) return t.getTime();
    if (ho && !ho.has(t.getHours())) t.setMinutes(60);
    else t.setMinutes(t.getMinutes() + 1);
  }
  return undefined;
}

/** 'today 13:06', 'tomorrow 02:00', 'Dec 12 02:00'. */
export function whenText(t: number, now = Date.now()): string {
  const d = new Date(t);
  const hm = d.toTimeString().slice(0, 5);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(new Date(now))) / 86_400_000);
  return diff === 0 ? `today ${hm}` : diff === 1 ? `tomorrow ${hm}` : `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${hm}`;
}
