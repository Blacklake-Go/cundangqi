import type {
  ConflictCheckResult,
  ConflictCandidate,
  ScheduleStatus,
} from "@cundangqi/contracts";

export interface ConflictInput {
  candidate: { startAt: Date; endAt: Date };
  existing: Array<{
    id: string;
    title: string;
    status: ScheduleStatus;
    startAt: Date;
    endAt: Date;
    locationName: string | null;
  }>;
  excludeId?: string;
  nearbyThresholdMinutes: number | null;
}

export function detectConflicts(input: ConflictInput): ConflictCheckResult {
  const candidate = normalizeInterval(input.candidate);
  const others = input.existing.filter(
    (item) => item.id !== input.excludeId && item.status !== "cancelled",
  );
  const overlaps: ConflictCandidate[] = [];
  const nearby: ConflictCandidate[] = [];

  for (const item of others) {
    const interval = normalizeInterval(item);
    const overlap =
      candidate.start < interval.end && interval.start < candidate.end;
    if (overlap) {
      overlaps.push(
        toCandidate(
          item,
          minutesBetween(
            candidate.start > interval.start ? candidate.start : interval.start,
            candidate.end < interval.end ? candidate.end : interval.end,
          ),
          0,
        ),
      );
      continue;
    }
    const gapMinutes =
      candidate.end <= interval.start
        ? minutesBetween(candidate.end, interval.start)
        : minutesBetween(interval.end, candidate.start);
    if (
      input.nearbyThresholdMinutes !== null &&
      gapMinutes > 0 &&
      gapMinutes <= input.nearbyThresholdMinutes
    ) {
      nearby.push(toCandidate(item, 0, gapMinutes));
    }
  }

  const related = [...overlaps, ...nearby].sort((a, b) =>
    a.startAt.localeCompare(b.startAt),
  );
  const candidateStart = candidate.start.toISOString();
  const candidateEnd = candidate.end.toISOString();
  return {
    overlaps,
    nearby,
    context: {
      before: related.filter((item) => item.endAt <= candidateStart),
      conflicts: overlaps,
      after: related.filter((item) => item.startAt >= candidateEnd),
    },
    nearbyThresholdMinutes: input.nearbyThresholdMinutes,
  };
}

function normalizeInterval(value: { startAt: Date; endAt: Date }) {
  if (!(value.startAt.getTime() < value.endAt.getTime())) {
    throw new Error("INVALID_INTERVAL: start 必须早于 end");
  }
  return { start: value.startAt, end: value.endAt };
}

function minutesBetween(start: Date, end: Date): number {
  return (end.getTime() - start.getTime()) / 60000;
}

function toCandidate(
  item: ConflictInput["existing"][number],
  overlapMinutes: number,
  gapMinutes: number,
): ConflictCandidate {
  return {
    id: item.id,
    title: item.title,
    status: item.status,
    startAt: item.startAt.toISOString(),
    endAt: item.endAt.toISOString(),
    locationName: item.locationName,
    overlapMinutes,
    gapMinutes,
  };
}
