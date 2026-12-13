import { z } from "zod";

// Do not let PostgreSQL round fractional seconds past midnight while JS truncates them.
export const instant = z.iso.datetime({ offset: true }).refine((value) => {
  const year = new Date(value).getUTCFullYear();
  return (
    year >= 1 &&
    year <= 9999 &&
    !value.startsWith("0000") &&
    !/\.\d{4}/.test(value) &&
    /(?:Z|[+-](?:0\d|1[0-3]):[0-5]\d|[+-]14:00)$/.test(value)
  );
});
export const civilDate = z.iso
  .date()
  .refine((value) => !value.startsWith("0000"));
