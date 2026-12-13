const SUPPORTED_CURRENCIES = new Set(["CNY", "USD", "HKD"]);

export function isCurrencyCode(value: unknown): value is string {
  return typeof value === "string" && SUPPORTED_CURRENCIES.has(value);
}

export function assertCurrency(value: unknown): asserts value is string {
  if (!isCurrencyCode(value)) {
    throw new Error(`UNSUPPORTED_CURRENCY: ${String(value)}`);
  }
}
