type Period = { start_at: string; end_at: string };
type Day = {
  schedules: Period[];
  availabilities: Period[];
  vacations: Period[];
};

// Sweep clipped half-open intervals. Overlapping windows contribute at most once.
export function dayDurations(
  { schedules, availabilities, vacations }: Day,
  lo: Date,
  hi: Date,
) {
  const edges: { at: number; kind: number; step: number }[] = [];
  for (const [kind, periods] of [
    schedules,
    availabilities,
    vacations,
  ].entries()) {
    for (const interval of periods) {
      const a = Math.max(lo.getTime(), Date.parse(interval.start_at));
      const b = Math.min(hi.getTime(), Date.parse(interval.end_at));
      if (a < b)
        edges.push({ at: a, kind, step: 1 }, { at: b, kind, step: -1 });
    }
  }
  const active = [0, 0, 0];
  let work = 0,
    available = 0,
    last = lo.getTime();
  for (const edge of edges.sort((a, b) => a.at - b.at)) {
    if (active[0]) work += edge.at - last;
    else if (active[1] && !active[2]) available += edge.at - last;
    active[edge.kind] += edge.step;
    last = edge.at;
  }
  return { work_seconds: work / 1000, available_seconds: available / 1000 };
}
