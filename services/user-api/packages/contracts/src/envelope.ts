import { z } from "zod";
export const success = <T extends z.ZodType>(data: T) =>
  z.strictObject({ request_id: z.uuid(), data });
