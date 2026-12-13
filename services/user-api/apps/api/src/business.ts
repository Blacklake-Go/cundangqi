import type { PoolClient } from "pg";
import { requireSession } from "./auth-common";
import { executeCommand } from "./commands";
import type { Database } from "./db";
import { type ApiRequest, Failure } from "./http";

export const missing = () =>
  new Failure(404, "RESOURCE_NOT_FOUND", "记录不存在");
export function validateRange(start?: string, end?: string) {
  if (start && end && !(Date.parse(start) < Date.parse(end)))
    throw new Failure(400, "INVALID_TIME_RANGE", "结束时间应晚于开始时间");
}
export type Work<T> = (tx: PoolClient, userId: string) => Promise<T>;
export async function owned<T>(db: Database, req: ApiRequest, run: Work<T>) {
  return db.transaction(async (tx) => {
    const { user_id } = await requireSession(tx, req);
    return { request_id: req.request_id, data: await run(tx, user_id) };
  });
}
export async function writeCalendar<T>(
  tx: PoolClient,
  req: ApiRequest,
  user: string,
  body: unknown,
  run: () => Promise<T>,
) {
  return executeCommand(tx, req, user, body, async () => {
    // All schedule and vacation writers serialize before reading this user's time windows.
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,23))", [
      user,
    ]);
    return run();
  });
}
export async function event(
  tx: PoolClient,
  user: string,
  id: string,
  action: string,
  req: ApiRequest,
) {
  await tx.query(
    "INSERT INTO business_events(user_id,entity_id,action,request_id) VALUES($1,$2,$3,$4)",
    [user, id, action, req.request_id],
  );
}
