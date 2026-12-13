import { it, expect } from "vitest";
import { money, Money } from "@cundangqi/money";
import {
  assertTaskStatusTransition,
  detectConflicts,
  settleStatusOf,
} from "./index";
it("excludes adjacent and cancelled schedules, without exempting overlaps", () => {
  const startAt = new Date("2026-12-12T13:00Z"),
    endAt = new Date("2026-12-12T14:00Z");
  const first = {
    startAt,
    endAt,
    id: "a",
    status: "confirmed" as const,
    title: "排练",
    locationName: null,
  };
  const result = detectConflicts({
    candidate: { startAt, endAt },
    nearbyThresholdMinutes: null,
    existing: [
      first,
      { ...first, id: "b", status: "cancelled" },
      {
        ...first,
        id: "c",
        startAt: endAt,
        endAt: new Date("2026-12-12T15:00Z"),
      },
    ],
  });
  expect(result.overlaps.map((i) => i.id)).toEqual(["a"]);
  expect(() =>
    detectConflicts({
      candidate: { startAt, endAt: startAt },
      nearbyThresholdMinutes: null,
      existing: [],
    }),
  ).toThrow();
});
it("does not close an overpaid balance or recast currency", () => {
  const zero = Money.zero("CNY");
  expect(() =>
    settleStatusOf(
      {
        received: money("1", "CNY"),
        receivable: zero,
        approvedAdjustment: zero,
      },
      null,
    ),
  ).toThrow("PAYMENT_EXCEEDS_RECEIVABLE");
  expect(() => money(zero, "USD")).toThrow("CURRENCY_MISMATCH");
  expect(() => money("10000000000000000", "CNY")).toThrow(
    "INVALID_MONEY_STRING",
  );
});
it("completes idempotently and rejects direct cancelled → done", () => {
  assertTaskStatusTransition("todo", "done");
  assertTaskStatusTransition("done", "done");
  expect(() => assertTaskStatusTransition("cancelled", "done")).toThrow();
});
