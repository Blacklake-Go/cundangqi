import BaseDecimal from "decimal.js";
import { assertCurrency } from "./currency.js";

const Decimal = BaseDecimal.clone({
  precision: 40,
  rounding: BaseDecimal.ROUND_HALF_UP,
});
type Decimal = BaseDecimal;

export type DecimalString = string;

export class Money {
  private constructor(
    private readonly value: Decimal,
    readonly currency: string,
  ) {
    assertCurrency(currency);
  }

  static zero(currency: string): Money {
    return new Money(new Decimal(0), currency);
  }

  static fromString(value: string, currency: string): Money {
    if (typeof value !== "string" || !/^-?\d{1,16}(\.\d{1,2})?$/.test(value)) {
      throw new Error(`INVALID_MONEY_STRING: ${value}`);
    }
    return new Money(new Decimal(value), currency);
  }

  add(other: Money): Money {
    this.assertSameCurrency(other);
    return new Money(this.value.plus(other.value), this.currency);
  }

  sub(other: Money): Money {
    this.assertSameCurrency(other);
    return new Money(this.value.minus(other.value), this.currency);
  }

  times(multiplier: string | number | Decimal): Money {
    return new Money(this.value.times(multiplier), this.currency);
  }

  div(divisor: number | Decimal): Money {
    if (new Decimal(divisor).isZero()) throw new Error("DIVISION_BY_ZERO");
    return new Money(this.value.div(divisor), this.currency);
  }

  neg(): Money {
    return new Money(this.value.neg(), this.currency);
  }

  compare(other: Money): number {
    this.assertSameCurrency(other);
    return this.value.comparedTo(other.value);
  }

  isZero(): boolean {
    return this.value.isZero();
  }

  isNegative(): boolean {
    return this.value.isNegative() && !this.value.isZero();
  }

  isPositive(): boolean {
    // decimal.js 的 isPositive() 对 0 也返回 true（表示非负），这里收紧为严格大于 0。
    return this.value.isPositive() && !this.value.isZero();
  }

  lt(other: Money): boolean {
    return this.compare(other) < 0;
  }

  lte(other: Money): boolean {
    return this.compare(other) <= 0;
  }

  gt(other: Money): boolean {
    return this.compare(other) > 0;
  }

  gte(other: Money): boolean {
    return this.compare(other) >= 0;
  }

  round(places = 2): Money {
    return new Money(
      this.value.toDecimalPlaces(places, Decimal.ROUND_HALF_UP),
      this.currency,
    );
  }

  toString(): string {
    return this.value.toFixed(2);
  }

  toFixed(places: number): string {
    return this.value.toFixed(places);
  }

  private assertSameCurrency(other: Money): void {
    if (this.currency !== other.currency) {
      throw new Error(
        `CURRENCY_MISMATCH: ${this.currency} vs ${other.currency}`,
      );
    }
  }
}

export function money(value: string | Money, currency: string): Money {
  if (value instanceof Money) {
    if (currency !== value.currency) throw Error("CURRENCY_MISMATCH");
    return value;
  }
  return Money.fromString(value, currency);
}

export function moneyFromString(value: string, currency: string): Money {
  return Money.fromString(value, currency);
}

export function moneyFromMinor(units: bigint, currency: string): Money {
  const negative = units < 0n;
  const absolute = negative ? -units : units;
  const whole = absolute / 100n;
  const fraction = absolute % 100n;
  return Money.fromString(
    `${negative ? "-" : ""}${whole.toString()}.${fraction.toString().padStart(2, "0")}`,
    currency,
  );
}

// A single-unit calculator only. No currency conversion or ledger posting.
export function previewSplit(input: {
  total: string;
  deposit?: string;
  percent?: 30 | 50;
  increment?: 1000 | 5000 | 10000;
}) {
  const total = new Decimal(input.total).plus(input.increment ?? 0);
  const deposit =
    input.percent === undefined
      ? new Decimal(input.deposit ?? "0")
      : total.times(input.percent).div(100);
  if (
    !total.isFinite() ||
    total.isNegative() ||
    total.gte("1e16") ||
    total.decimalPlaces() > 2
  )
    throw new RangeError("INVALID_TOTAL");
  if (!deposit.isFinite() || deposit.isNegative() || deposit.gt(total))
    throw new RangeError("INVALID_DEPOSIT");
  if (deposit.decimalPlaces() > 2) throw new RangeError("SUBCENT_DEPOSIT");
  const ratio = total.isZero() ? null : deposit.times(100).div(total);
  return {
    total: total.toFixed(2),
    deposit: deposit.toFixed(2),
    balance: total.minus(deposit).toFixed(2),
    percent: ratio?.isInteger() ? ratio.toFixed(0) : null,
  };
}
