import { it, expect } from "vitest";
import { dayDurations } from "./calendar";
it("clips periods, unions duplicate windows and subtracts work and vacation from available time", () => {
  const lo = new Date("2026-12-12T00:00:00+08:00");
  const at = (hour: number) => new Date(lo.getTime() + hour * 3600000);
  const period = (a: number, b: number) => ({
    start_at: at(a).toISOString(),
    end_at: at(b).toISOString(),
  });
  expect(
    dayDurations(
      {
        schedules: [period(-2, 1), period(12, 13), period(12, 14)],
        availabilities: [period(-2, 12), period(5, 26)],
        vacations: [period(16, 18), period(17, 19)],
      },
      lo,
      at(24),
    ),
  ).toEqual({ work_seconds: 10800, available_seconds: 64800 });
});
