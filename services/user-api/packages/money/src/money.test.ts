import { describe, expect, it } from "vitest";
import { Money, moneyFromMinor, previewSplit } from "./money.js";

describe("Money", () => {
  it("keeps exact decimal arithmetic", () => {
    const total = Money.fromString("0.10", "CNY").add(
      Money.fromString("0.20", "CNY"),
    );
    expect(total.toString()).toBe("0.30");
  });

  it("rejects invalid money strings", () => {
    expect(() => Money.fromString("1.005", "CNY")).toThrow(
      "INVALID_MONEY_STRING",
    );
    expect(() => Money.fromString("abc", "CNY")).toThrow(
      "INVALID_MONEY_STRING",
    );
    expect(() => Money.fromString("1,000.00", "CNY")).toThrow(
      "INVALID_MONEY_STRING",
    );
  });

  it("refuses mixed currency arithmetic", () => {
    const cny = Money.fromString("10.00", "CNY");
    const usd = Money.fromString("10.00", "USD");
    expect(() => cny.add(usd)).toThrow("CURRENCY_MISMATCH");
  });

  it("does not float drift on multiply", () => {
    const quote = Money.fromString("199.99", "CNY").times(3);
    expect(quote.toString()).toBe("599.97");
  });

  it("converts minor units exactly", () => {
    expect(moneyFromMinor(123456n, "CNY").toString()).toBe("1234.56");
    expect(moneyFromMinor(-5n, "CNY").toString()).toBe("-0.05");
  });

  it("treats zero as neither positive nor negative", () => {
    const zero = Money.zero("CNY");
    expect(zero.isZero()).toBe(true);
    expect(zero.isPositive()).toBe(false);
    expect(zero.isNegative()).toBe(false);
    expect(Money.fromString("0.01", "CNY").isPositive()).toBe(true);
    expect(Money.fromString("-0.01", "CNY").isNegative()).toBe(true);
  });
});

describe("read-only split preview", () => {
  it("preserves the last cent at the storage boundary", () => {
    expect(
      previewSplit({
        total: "9999999999999999.99",
        deposit: "9999999999999999.98",
      }),
    ).toEqual({
      total: "9999999999999999.99",
      deposit: "9999999999999999.98",
      balance: "0.01",
      percent: null,
    });
  });
  it("adds before applying a preset and refuses implicit sub-cent rounding", () => {
    expect(
      previewSplit({ total: "0.10", increment: 1000, percent: 30 }),
    ).toEqual({
      total: "1000.10",
      deposit: "300.03",
      balance: "700.07",
      percent: "30",
    });
    expect(() => previewSplit({ total: "0.01", percent: 50 })).toThrow(
      "SUBCENT_DEPOSIT",
    );
  });
});
