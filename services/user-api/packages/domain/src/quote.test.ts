import { expect, it } from "vitest";
import { exactQuote } from "./quote";
it("prices explicit units only and refuses undocumented rounding", () => {
  for (const mode of ["hourly", "daily", "per_event"] as const) {
    expect(
      exactQuote({ mode, unit_price: "130.66", quantity: "1.5" }, "CNY"),
    ).toBe("195.99");
    expect(() =>
      exactQuote({ mode, unit_price: "0.01", quantity: "0.5" }, "CNY"),
    ).toThrow("INVALID_AMOUNT");
    expect(() =>
      exactQuote(
        { mode, unit_price: "9999999999999999.99", quantity: "2" },
        "CNY",
      ),
    ).toThrow("INVALID_AMOUNT");
  }
});
