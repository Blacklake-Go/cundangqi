import { createHash } from "node:crypto";
import { subjectVault } from "@cundangqi/identity";
import { z } from "zod";
import type { PoolClient } from "pg";
import { Failure, type ApiRequest } from "./http";

export const digest = (value: string) =>
  createHash("sha256").update(value).digest();
export function getVault() {
  const keys = [
    process.env.IDENTITY_LOOKUP_KEY,
    process.env.IDENTITY_ENCRYPTION_KEY,
  ];
  if (
    keys.some((key) => !key || !/^[0-9a-f]{64}$/i.test(key)) ||
    keys[0]?.toLowerCase() === keys[1]?.toLowerCase()
  )
    throw new Failure(503, "IDENTITY_UNAVAILABLE", "身份服务未配置");
  return subjectVault(
    Buffer.from(keys[0]!, "hex"),
    Buffer.from(keys[1]!, "hex"),
  );
}
export function idempotencyKey(req: ApiRequest) {
  const result = z.uuid().safeParse(req.headers["idempotency-key"]);
  if (!result.success)
    throw new Failure(400, "VALIDATION_ERROR", "需要有效的请求标识");
  return result.data;
}
export async function beginAuthCommand(
  tx: PoolClient,
  req: ApiRequest,
  operation: string,
) {
  const result = await tx.query(
    "INSERT INTO auth_commands(idempotency_key,operation) VALUES($1,$2) ON CONFLICT DO NOTHING",
    [idempotencyKey(req), operation],
  );
  if (!result.rowCount)
    throw new Failure(409, "IDEMPOTENCY_REPLAY", "请勿重复提交");
}
export function unauthenticated(): never {
  throw new Failure(401, "AUTH_REQUIRED", "请重新登录");
}
export async function requireSession(
  tx: PoolClient,
  req: ApiRequest,
  revoking = false,
) {
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(
    req.headers.authorization ?? "",
  )?.[1];
  if (!token) unauthenticated();
  const { rows } = await tx.query<{
    user_id: string;
    session_id: string;
    channel: string;
    channel_account_code: string;
    onboarding_completed: boolean;
  }>(
    `SELECT u.id user_id,s.id session_id,c.channel,c.channel_account_code,p.onboarding_completed_at IS NOT NULL AS onboarding_completed
   FROM user_sessions s JOIN users u ON u.id=s.user_id
   JOIN user_installations i ON i.id=s.installation_id AND i.user_id=u.id
   JOIN user_channel_accounts c ON c.user_id=u.id AND c.channel=i.channel
   LEFT JOIN user_profiles p ON p.user_id=u.id
   WHERE s.token_hash=$1 AND s.expires_at>now() AND s.revoked_at IS NULL AND u.status='active' FOR SHARE OF u ${revoking ? "FOR UPDATE" : "FOR SHARE"} OF s`,
    [digest(token)],
  );
  if (!rows.length) unauthenticated();
  return rows[0];
}
export function validated<T>(schema: z.ZodType<T>, body: unknown) {
  const result = schema.safeParse(body);
  if (!result.success) throw new Failure(400, "VALIDATION_ERROR", "请检查输入");
  return result.data;
}
