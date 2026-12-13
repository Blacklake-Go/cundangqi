import { describe, expect, it } from "vitest";
import { Money } from "@cundangqi/money";
import {
  assertCanConfirmStatement,
  assertStatementBalanced,
  statementTotals,
} from "./statement.js";

describe("reconciliation statement", () => {
  it("totals lines and keeps adjustment separate from cash", () => {
    const totals = statementTotals({
      lines: [
        {
          receivable: Money.fromString("1000.00", "CNY"),
          received: Money.fromString("800.00", "CNY"),
        },
        {
          receivable: Money.fromString("500.00", "CNY"),
          received: Money.zero("CNY"),
        },
      ],
      approvedDeduction: Money.fromString("100.00", "CNY"),
      approvedAddition: Money.zero("CNY"),
    });
    expect(totals.receivableTotal.toString()).toBe("1500.00");
    expect(totals.receivedTotal.toString()).toBe("800.00");
    expect(totals.outstandingTotal.toString()).toBe("600.00");
    expect(() => assertStatementBalanced(totals)).not.toThrow();
  });

  it("detects an unbalanced stored snapshot", () => {
    const totals = statementTotals({
      lines: [
        {
          receivable: Money.fromString("100.00", "CNY"),
          received: Money.zero("CNY"),
        },
      ],
      approvedDeduction: Money.zero("CNY"),
      approvedAddition: Money.zero("CNY"),
    });
    expect(() =>
      assertStatementBalanced({
        ...totals,
        outstandingTotal: Money.fromString("99.00", "CNY"),
      }),
    ).toThrow("STATEMENT_UNBALANCED");
  });

  it("refuses to confirm with pending adjustments", () => {
    expect(() =>
      assertCanConfirmStatement({ status: "draft", pendingAdjustmentCount: 1 }),
    ).toThrow("ADJUSTMENT_NOT_APPROVED");
  });

  it("refuses to confirm a settled statement", () => {
    expect(() =>
      assertCanConfirmStatement({
        status: "settled",
        pendingAdjustmentCount: 0,
      }),
    ).toThrow("RECONCILIATION_NOT_EDITABLE");
  });
});
