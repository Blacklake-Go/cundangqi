import { randomUUID } from "node:crypto";
import {
  Inject,
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import type { PoolClient } from "pg";
import { Database } from "./db";

export interface AnonymizedDeletionResult {
  requestId: string;
  userId: string;
  rootCode: string;
  auditRequestId: string;
}

const MAX_BATCH_PER_TICK = 50;
const DEFAULT_INTERVAL_MS = 60_000;
const ZERO_CIPHERTEXT_HEX =
  "0000000000000000000000000000000000000000000000000000000000";

export async function anonymizeNextDueDeletion(
  tx: PoolClient,
): Promise<AnonymizedDeletionResult | null> {
  const candidate = (
    await tx.query<{
      id: string;
      user_id: string;
      root_code: string;
    }>(
      `SELECT r.id, r.user_id, u.root_code
       FROM public.privacy_requests r
       JOIN public.users u ON u.id = r.user_id
       WHERE r.kind = 'deletion'
         AND r.status = 'approved'
         AND r.cooling_until IS NOT NULL
         AND r.cooling_until <= clock_timestamp()
         AND u.status IN ('deleting', 'active')
         AND EXISTS (
           SELECT 1
           FROM public.admin_approval_requests a
           JOIN public.admin_approval_decisions d
             ON d.approval_id = a.id
            AND d.requester_id = a.requester_id
            AND d.reviewer_id <> a.requester_id
            AND d.decision = 'approved'
           WHERE a.module = 'privacy'
             AND a.action = 'deletion'
             AND a.resource_id = r.id::text
             AND a.status = 'approved'
             AND r.cooling_until >= d.created_at + interval '360 hours'
         )
       ORDER BY r.cooling_until ASC, r.id ASC
       FOR UPDATE OF r SKIP LOCKED
       LIMIT 1`,
    )
  ).rows[0];

  if (!candidate) return null;

  const userId = candidate.user_id;
  const requestId = candidate.id;
  const auditRequestId = randomUUID();

  await tx.query(
    "SELECT pg_advisory_xact_lock(hashtextextended($1::text, 52))",
    [userId],
  );

  const lockedUser = (
    await tx.query<{ status: string; root_code: string }>(
      "SELECT status, root_code FROM public.users WHERE id = $1 FOR UPDATE",
      [userId],
    )
  ).rows[0];

  if (!lockedUser || lockedUser.status === "deleted") return null;

  await tx.query(
    `UPDATE public.users
     SET status = 'deleted',
         credential_version = credential_version + 1
     WHERE id = $1`,
    [userId],
  );

  await tx.query("SELECT set_config('cdq.anonymizing_user', $1::text, true)", [
    userId,
  ]);

  await tx.query(
    `UPDATE public.user_profiles
     SET nickname = NULL,
         full_name = NULL,
         stage_name = NULL,
         profession = NULL,
         avatar_url = NULL,
         avatar_source = NULL,
         avatar_updated_at = NULL,
         qq_profile = NULL,
         qq_profile_updated_at = NULL,
         wechat_profile = NULL,
         wechat_profile_updated_at = NULL,
         onboarding_completed_at = NULL,
         timezone = 'Asia/Shanghai',
         currency = 'CNY',
         updated_at = clock_timestamp()
     WHERE user_id = $1`,
    [userId],
  );

  await tx.query(
    "DELETE FROM public.user_professional_profiles WHERE user_id = $1",
    [userId],
  );
  await tx.query("DELETE FROM public.user_body_profiles WHERE user_id = $1", [
    userId,
  ]);
  await tx.query(
    "DELETE FROM public.user_privacy_preferences WHERE user_id = $1",
    [userId],
  );
  await tx.query(
    "DELETE FROM public.notification_preferences WHERE user_id = $1",
    [userId],
  );
  await tx.query("DELETE FROM public.reminders WHERE user_id = $1", [userId]);

  await tx.query("DELETE FROM public.weapp_fetch_tokens WHERE user_id = $1", [
    userId,
  ]);
  await tx.query(
    "DELETE FROM public.wechat_qr_login_sessions WHERE user_id = $1",
    [userId],
  );
  await tx.query("DELETE FROM public.social_oauth_tickets WHERE user_id = $1", [
    userId,
  ]);
  await tx.query(
    "DELETE FROM public.user_phone_verifications WHERE user_id = $1",
    [userId],
  );
  await tx.query(
    "DELETE FROM public.personal_export_grants WHERE user_id = $1",
    [userId],
  );
  await tx.query(
    `UPDATE public.export_jobs
     SET content = NULL,
         status = CASE WHEN status IN ('pending', 'ready') THEN 'expired' ELSE status END
     WHERE user_id = $1`,
    [userId],
  );

  await tx.query(
    `DELETE FROM public.mobile_identity_conflicts c
     WHERE c.merge_id IS NULL
       AND (
         EXISTS (SELECT 1 FROM public.user_sessions s WHERE s.id = c.session_id AND s.user_id = $1)
         OR EXISTS (
           SELECT 1 FROM public.user_identity_credentials ic
           WHERE ic.user_id = $1
             AND ic.id IN (c.current_phone_id, c.other_phone_id, c.conflicting_credential_id)
         )
       )`,
    [userId],
  );
  await tx.query(
    `DELETE FROM public.mobile_oauth_attempts a
     WHERE EXISTS (
       SELECT 1 FROM public.user_identity_credentials ic
       WHERE ic.user_id = $1 AND ic.id = a.existing_id
     )`,
    [userId],
  );

  await tx.query(
    `DELETE FROM public.user_sessions s
     WHERE s.user_id = $1
       AND NOT EXISTS (SELECT 1 FROM public.mobile_identity_conflicts c WHERE c.session_id = s.id)`,
    [userId],
  );
  await tx.query(
    `UPDATE public.user_sessions s
     SET revoked_at = COALESCE(s.revoked_at, clock_timestamp()),
         token_hash = sha256(convert_to('erased:session:' || s.id::text, 'UTF8')),
         refresh_hash = NULL,
         refresh_expires_at = NULL
     WHERE s.user_id = $1`,
    [userId],
  );
  await tx.query(
    `DELETE FROM public.user_installations i
     WHERE i.user_id = $1
       AND NOT EXISTS (SELECT 1 FROM public.user_sessions s WHERE s.installation_id = i.id)`,
    [userId],
  );

  await tx.query(
    `DELETE FROM public.user_identity_credentials ic
     WHERE ic.user_id = $1
       AND NOT EXISTS (
         SELECT 1 FROM public.mobile_identity_conflicts c
         WHERE c.current_phone_id = ic.id
            OR c.other_phone_id = ic.id
            OR c.conflicting_credential_id = ic.id
       )`,
    [userId],
  );
  await tx.query(
    `UPDATE public.user_identity_credentials ic
     SET revoked_at = GREATEST(ic.verified_at, COALESCE(ic.revoked_at, clock_timestamp())),
         subject_hash = sha256(convert_to('erased:credential:' || ic.id::text, 'UTF8')),
         encrypted_subject = decode($2, 'hex'),
         phone_masked = NULL
     WHERE ic.user_id = $1`,
    [userId, ZERO_CIPHERTEXT_HEX],
  );

  await tx.query(
    `UPDATE public.privacy_requests
     SET status = 'completed',
         cooling_until = NULL,
         updated_at = clock_timestamp()
     WHERE id = $1 AND user_id = $2`,
    [requestId, userId],
  );

  await tx.query(
    `INSERT INTO public.user_identity_events(user_id, event_type, request_id)
     VALUES ($1, 'account_anonymized', $2)`,
    [userId, auditRequestId],
  );
  await tx.query(
    `INSERT INTO public.profile_audit_events(user_id, request_id, action)
     VALUES ($1, $2, 'privacy.deletion.anonymized')`,
    [userId, auditRequestId],
  );

  return {
    requestId,
    userId,
    rootCode: lockedUser.root_code,
    auditRequestId,
  };
}

@Injectable()
export class DeletionAnonymizationWorker
  implements OnModuleInit, OnModuleDestroy
{
  private timer?: NodeJS.Timeout;
  private work?: Promise<void>;
  constructor(@Inject(Database) private readonly db: Database) {}

  onModuleInit() {
    const raw = Number(
      process.env.DELETION_ANONYMIZATION_INTERVAL_MS ?? DEFAULT_INTERVAL_MS,
    );
    const intervalMs =
      Number.isFinite(raw) && raw >= 500 ? Math.trunc(raw) : DEFAULT_INTERVAL_MS;
    this.timer = setInterval(() => {
      if (!this.work) {
        this.work = this.processDueDeletions()
          .then(() => undefined)
          .catch((error: unknown) => {
            const code =
              error && typeof error === "object" && "code" in error
                ? String(error.code)
                : "";
            console.error(
              "Deletion anonymization worker unavailable",
              /^[0-9A-Z]{5}$/.test(code) ? code : "UNCLASSIFIED",
            );
          })
          .finally(() => {
            this.work = undefined;
          });
      }
    }, intervalMs);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.work;
  }

  async processDueDeletions(
    maxBatch = MAX_BATCH_PER_TICK,
  ): Promise<AnonymizedDeletionResult[]> {
    const processed: AnonymizedDeletionResult[] = [];
    for (let index = 0; index < maxBatch; index++) {
      const result = await this.db.transaction((tx) =>
        anonymizeNextDueDeletion(tx),
      );
      if (!result) break;
      processed.push(result);
    }
    return processed;
  }
}
