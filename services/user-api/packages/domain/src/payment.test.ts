import { describe, expect, it } from "vitest";
import { Money } from "@cundangqi/money";
import {
  applyPayment,
  assertPaymentAllowed,
  outstandingFor,
  settleStatusOf,
} from "./payment.js";

const context = {
  receivable: Money.fromString("1000.00", "CNY"),
  received: Money.fromString("300.00", "CNY"),
  approvedAdjustment: Money.fromString("100.00", "CNY"),
};

describe("payment", () => {
  it("keeps received separate from approved adjustment", () => {
    expect(outstandingFor(context).toString()).toBe("600.00");
    expect(context.received.toString()).toBe("300.00");
  });

  it("rejects a payment above the outstanding balance", () => {
    expect(() =>
      assertPaymentAllowed(context, Money.fromString("600.01", "CNY")),
    ).toThrow("PAYMENT_EXCEEDS_RECEIVABLE");
    expect(() =>
      assertPaymentAllowed(context, Money.fromString("600.00", "CNY")),
    ).not.toThrow();
  });

  it("rejects zero, negative and mismatched-currency payments", () => {
    expect(() => assertPaymentAllowed(context, Money.zero("CNY"))).toThrow(
      "INVALID_AMOUNT",
    );
    expect(() =>
      assertPaymentAllowed(context, Money.fromString("-1.00", "CNY")),
    ).toThrow("INVALID_AMOUNT");
    expect(() =>
      assertPaymentAllowed(context, Money.fromString("1.00", "USD")),
    ).toThrow("CURRENCY_MISMATCH");
  });

  it("applies payment to received only", () => {
    const next = applyPayment(context, Money.fromString("200.00", "CNY"));
    expect(next.received.toString()).toBe("500.00");
    expect(outstandingFor(next).toString()).toBe("400.00");
  });

  it("derives settlement status from money", () => {
    expect(settleStatusOf(context, null)).toBe("partial");
    expect(
      settleStatusOf(
        {
          ...context,
          received: Money.zero("CNY"),
          approvedAdjustment: Money.zero("CNY"),
        },
        new Date("2026-01-01T00:00:00Z"),
        new Date("2026-02-01T00:00:00Z"),
      ),
    ).toBe("overdue");
  });
});
