import type { NewSchedule } from "@cundangqi/contracts";
import { Money } from "@cundangqi/money";
export function exactQuote(
  input: NonNullable<NewSchedule["pricing"]>,
  currency: string,
) {
  const value = Money.fromString(input.unit_price, currency).times(
    input.quantity,
  );
  if (
    value.compare(value.round(2)) !== 0 ||
    value.gt(Money.fromString("9999999999999999.99", currency))
  )
    throw Error("INVALID_AMOUNT");
  return value.toString();
}
