import { Money } from "@cundangqi/money";

export interface PaymentContext {
  receivable: Money;
  received: Money;
  approvedAdjustment: Money;
}

export function assertPaymentAllowed(
  context: PaymentContext,
  amount: Money,
): void {
  if (!amount.isPositive()) {
    throw new Error("INVALID_AMOUNT: 收款金额必须大于 0");
  }
  if (amount.currency !== context.receivable.currency) {
    throw new Error(
      `CURRENCY_MISMATCH: 收款币种 ${amount.currency} 与应收币种 ${context.receivable.currency} 不一致`,
    );
  }
  const outstanding = outstandingFor(context);
  if (amount.gt(outstanding)) {
    throw new Error(
      `PAYMENT_EXCEEDS_RECEIVABLE: 本次收款 ${amount.toString()} 超过待结算余额 ${outstanding.toString()}`,
    );
  }
}

export function applyPayment(
  context: PaymentContext,
  amount: Money,
): PaymentContext {
  assertPaymentAllowed(context, amount);
  return { ...context, received: context.received.add(amount) };
}

export function outstandingFor(context: PaymentContext): Money {
  return context.receivable
    .sub(context.received)
    .sub(context.approvedAdjustment);
}

export function settleStatusOf(
  context: PaymentContext,
  dueAt: Date | null,
  now = new Date(),
): "unpaid" | "partial" | "paid" | "overdue" {
  const outstanding = outstandingFor(context);
  if (outstanding.isNegative()) throw Error("PAYMENT_EXCEEDS_RECEIVABLE");
  if (outstanding.isZero()) return "paid";
  if (context.received.isPositive()) return "partial";
  if (dueAt && dueAt.getTime() < now.getTime()) return "overdue";
  return "unpaid";
}
