import { Money } from "@cundangqi/money";

export interface StatementLine {
  receivable: Money;
  received: Money;
}

export interface StatementTotalsInput {
  lines: StatementLine[];
  approvedDeduction: Money;
  approvedAddition: Money;
}

export function statementTotals(input: StatementTotalsInput): {
  receivableTotal: Money;
  receivedTotal: Money;
  approvedAdjustmentTotal: Money;
  outstandingTotal: Money;
} {
  const currency = input.approvedDeduction.currency;
  let receivableTotal = Money.zero(currency);
  let receivedTotal = Money.zero(currency);
  for (const line of input.lines) {
    receivableTotal = receivableTotal.add(line.receivable);
    receivedTotal = receivedTotal.add(line.received);
  }
  const approvedAdjustmentTotal = input.approvedDeduction.sub(
    input.approvedAddition,
  );
  return {
    receivableTotal,
    receivedTotal,
    approvedAdjustmentTotal,
    outstandingTotal: receivableTotal
      .sub(receivedTotal)
      .sub(approvedAdjustmentTotal),
  };
}

export function assertStatementBalanced(
  totals: ReturnType<typeof statementTotals>,
): void {
  const recomputed = totals.receivableTotal
    .sub(totals.receivedTotal)
    .sub(totals.approvedAdjustmentTotal);
  if (recomputed.compare(totals.outstandingTotal) !== 0) {
    throw new Error("STATEMENT_UNBALANCED: 对账单金额不平");
  }
}

export function assertCanConfirmStatement(input: {
  status:
    | "draft"
    | "sent"
    | "reviewing"
    | "discrepancy"
    | "confirmed"
    | "settled"
    | "cancelled";
  pendingAdjustmentCount: number;
}): void {
  if (
    input.status !== "draft" &&
    input.status !== "sent" &&
    input.status !== "reviewing"
  ) {
    throw new Error(
      `RECONCILIATION_NOT_EDITABLE: 状态 ${input.status} 不可确认`,
    );
  }
  if (input.pendingAdjustmentCount > 0) {
    throw new Error(
      `ADJUSTMENT_NOT_APPROVED: 仍有 ${input.pendingAdjustmentCount} 笔调整待审批`,
    );
  }
}
