import { describe, expect, it } from "vitest";
import { detectConflicts } from "./conflict.js";

describe("detectConflicts", () => {
  it("separates overlaps from nearby and never invents a threshold", () => {
    const result = detectConflicts({
      candidate: {
        startAt: new Date("2026-12-12T10:00:00Z"),
        endAt: new Date("2026-12-12T12:00:00Z"),
      },
      existing: [
        {
          id: "a",
          title: "重叠档期",
          status: "confirmed",
          startAt: new Date("2026-12-12T11:00:00Z"),
          endAt: new Date("2026-12-12T13:00:00Z"),
          locationName: null,
        },
        {
          id: "b",
          title: "紧邻档期",
          status: "confirmed",
          startAt: new Date("2026-12-12T12:30:00Z"),
          endAt: new Date("2026-12-12T14:00:00Z"),
          locationName: null,
        },
      ],
      nearbyThresholdMinutes: null,
    });
    expect(result.overlaps).toHaveLength(1);
    expect(result.nearby).toHaveLength(0);
    expect(result.nearbyThresholdMinutes).toBeNull();
  });

  it("reports gap minutes when a confirmed threshold is provided", () => {
    const result = detectConflicts({
      candidate: {
        startAt: new Date("2026-12-12T10:00:00Z"),
        endAt: new Date("2026-12-12T12:00:00Z"),
      },
      existing: [
        {
          id: "b",
          title: "紧邻档期",
          status: "confirmed",
          startAt: new Date("2026-12-12T12:30:00Z"),
          endAt: new Date("2026-12-12T14:00:00Z"),
          locationName: null,
        },
      ],
      nearbyThresholdMinutes: 30,
    });
    expect(result.nearby).toHaveLength(1);
    expect(result.nearby[0]?.gapMinutes).toBe(30);
  });
});
