import type { PoolClient } from "pg";
import { digest, idempotencyKey } from "./auth-common";
import { type ApiRequest, Failure } from "./http";

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, canonical(item)]),
    );
  }
  return value;
}

export async function executeCommand<T>(
  tx: PoolClient,
  req: ApiRequest,
  userId: string,
  body: unknown,
  run: () => Promise<T>,
): Promise<T> {
  const key = idempotencyKey(req);
  const fingerprint = digest(
    JSON.stringify([req.method, req.path, canonical(body)]),
  );
  const inserted = await tx.query(
    "INSERT INTO client_commands(user_id,idempotency_key,fingerprint) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
    [userId, key, fingerprint],
  );
  if (!inserted.rowCount) {
    const { rows } = await tx.query(
      "SELECT fingerprint,response FROM client_commands WHERE user_id=$1 AND idempotency_key=$2",
      [userId, key],
    );
    if (!rows[0]?.fingerprint.equals(fingerprint) || rows[0].response === null)
      throw new Failure(409, "IDEMPOTENCY_REPLAY", "此请求标识已使用");
    return rows[0].response;
  }
  const data = await run();
  await tx.query(
    "UPDATE client_commands SET response=$3 WHERE user_id=$1 AND idempotency_key=$2",
    [userId, key, JSON.stringify(data)],
  );
  return data;
}
