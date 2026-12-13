import { SmsDelivery } from "./sms-delivery";
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import {
  conflictStart,
  conflictVerify,
  identityConflictResult,
  mergeRequest,
  mergeImpact,
} from "@cundangqi/contracts";
import { isDeepStrictEqual } from "node:util";
import type { PoolClient } from "pg";
import { Database } from "./db";
import { type ApiRequest, Failure } from "./http";
import {
  beginAuthCommand,
  digest,
  getVault,
  requireSession,
  validated,
} from "./auth-common";
import { reserveCode, deliverCode, checkCode } from "./mobile-login";

const missing = () =>
  new Failure(404, "RESOURCE_NOT_FOUND", "核验记录不存在或已失效");
const previewRequired = () =>
  new Failure(409, "PREVIEW_REQUIRED", "请重新核验并确认合并影响");

async function loadCase(tx: PoolClient, req: ApiRequest, raw: string) {
  const { user_id, channel, session_id } = await requireSession(tx, req);
  if (channel !== "ios" && channel !== "android")
    throw new Failure(403, "FORBIDDEN", "请使用 App 登录");
  const id = validated(
    conflictStart.shape.conflict_request_id,
    raw,
  ).toLowerCase();
  const {
    rows: [record],
  } = await tx.query<{
    source: string;
    subject_hash: Buffer;
    encrypted_subject: Buffer;
    challenge_id: string | null;
    preview_id: string | null;
    preview: unknown;
    merge_id: string | null;
    conflicting_credential_id: string | null;
  }>(
    `SELECT other.user_id AS source,other.subject_hash,other.encrypted_subject,c.challenge_id,c.preview_id,c.preview,c.merge_id,c.conflicting_credential_id
 FROM mobile_identity_conflicts c
 JOIN user_identity_credentials mine ON mine.id=c.current_phone_id
 JOIN user_identity_credentials other ON other.id=c.other_phone_id
 JOIN users u ON u.id=other.user_id
 WHERE c.id=$1 AND c.session_id=$2 AND mine.user_id=$3 AND other.user_id<>$3
 AND mine.provider='phone' AND mine.revoked_at IS NULL
 AND other.provider='phone' AND other.revoked_at IS NULL AND u.status='active'
 AND c.expires_at>clock_timestamp()
 AND (c.verified_at IS NULL OR c.verified_at>clock_timestamp()-interval '5 minutes' OR c.merge_id IS NOT NULL)
 FOR UPDATE OF c FOR SHARE OF mine,other,u`,
    [id, session_id, user_id],
  );
  if (!record) throw missing();
  if (record.conflicting_credential_id) {
    const active = await tx.query(
      "SELECT 1 FROM user_identity_credentials WHERE id=$1 AND user_id=$2 AND provider IN ('apple_subject','google_subject') AND revoked_at IS NULL FOR SHARE",
      [record.conflicting_credential_id, record.source],
    );
    if (!active.rowCount) throw missing();
  }
  // Re-read after the case lock: a concurrent submission may have committed while we waited.
  if (record.merge_id) {
    const pending = await tx.query(
      "SELECT 1 FROM user_merge_records WHERE id=$1 AND user_id=$2 AND target_user_id=$3 AND status='pending' FOR SHARE",
      [record.merge_id, record.source, user_id],
    );
    if (!pending.rowCount) throw missing();
  }
  return {
    ...record,
    id,
    channel,
    target: user_id,
    binding: digest("merge:" + session_id + ":" + id),
  };
}
type Case = Awaited<ReturnType<typeof loadCase>>;
function response(req: ApiRequest, c: Case) {
  const data = c.merge_id
    ? { state: "pending" }
    : c.preview_id
      ? { state: "verified", preview_id: c.preview_id, preview: c.preview }
      : { state: "unverified" };
  return identityConflictResult.parse({ request_id: req.request_id, data });
}
async function impact(tx: PoolClient, c: Case) {
  const {
    rows: [counts],
  } = await tx.query(
    `SELECT
 (SELECT count(*)::int FROM schedules WHERE user_id=ANY($1::uuid[]) AND deleted_at IS NULL) schedules,
 (SELECT count(*)::int FROM ledger_entries WHERE user_id=ANY($1::uuid[])) ledger_entries,
 (SELECT count(*)::int FROM clients WHERE user_id=ANY($1::uuid[]) AND deleted_at IS NULL) clients`,
    [[c.source, c.target]],
  );
  return mergeImpact.parse(counts);
}
async function audit(tx: PoolClient, c: Case, event: string, req: ApiRequest) {
  await tx.query(
    `INSERT INTO user_identity_events(user_id,event_type,request_id)
 VALUES ($1,$3,$4),($2,$3,$4)`,
    [c.source, c.target, event, req.request_id],
  );
}
async function submit(tx: PoolClient, c: Case, req: ApiRequest) {
  // Serialize opposite-direction and overlapping applications without locking business tables.
  const users = [c.source, c.target].sort();
  for (const user of users) {
    const {
      rows: [lock],
    } = await tx.query(
      "SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS ok",
      [user],
    );
    if (!lock.ok) throw new Failure(409, "CONCURRENT_UPDATE", "请稍后重试");
  }
  const pending = await tx.query(
    "SELECT 1 FROM user_merge_records WHERE status='pending' AND (user_id=ANY($1::uuid[]) OR target_user_id=ANY($1::uuid[])) LIMIT 1",
    [users],
  );
  if (pending.rowCount)
    throw new Failure(409, "MERGE_PENDING", "已有待审核申请");
  if (!isDeepStrictEqual(c.preview, await impact(tx, c))) {
    await tx.query(
      "UPDATE mobile_identity_conflicts SET preview_id=NULL,preview=NULL,verified_at=NULL,challenge_id=NULL WHERE id=$1",
      [c.id],
    );
    return new Failure(409, "PREVIEW_CHANGED", "合并影响已变化，请重新核验");
  }
  const {
    rows: [record],
  } = await tx.query(
    "INSERT INTO user_merge_records(user_id,target_user_id,status) VALUES($1,$2,'pending') RETURNING id",
    [c.source, c.target],
  );
  const linked = await tx.query(
    `UPDATE mobile_identity_conflicts SET merge_id=$2 WHERE id=$1 AND merge_id IS NULL
 AND expires_at>clock_timestamp() AND verified_at>clock_timestamp()-interval '5 minutes'`,
    [c.id, record.id],
  );
  if (!linked.rowCount) throw missing();
  await audit(tx, c, "merge_requested", req);
  return response(req, { ...c, merge_id: record.id });
}

@Controller("client/account/identity-conflicts")
export class MobileConflictController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SmsDelivery) private readonly sms: SmsDelivery,
  ) {}
  @Get(":id")
  async read(@Req() req: ApiRequest, @Param("id") id: string) {
    return this.db.transaction(async (tx) =>
      response(req, await loadCase(tx, req, id)),
    );
  }
  @Post()
  @HttpCode(200)
  async start(@Req() req: ApiRequest, @Body() body: unknown) {
    const { conflict_request_id } = validated(conflictStart, body);
    const ticket = await this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, "conflict_start");
      const c = await loadCase(tx, req, conflict_request_id);
      if (c.merge_id) throw new Failure(409, "MERGE_PENDING", "已有待审核申请");
      const phone = getVault().open(c.subject_hash, c.encrypted_subject);
      const ticket = await reserveCode(tx, phone, c.binding, c.channel);
      await tx.query(
        "UPDATE mobile_identity_conflicts SET challenge_id=$2,verified_at=NULL,preview_id=NULL,preview=NULL WHERE id=$1",
        [c.id, ticket.id],
      );
      return ticket;
    });
    return deliverCode(this.db, this.sms, req, ticket, "merge");
  }
  @Post(":id/verify")
  @HttpCode(200)
  async verify(
    @Req() req: ApiRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const proof = validated(conflictVerify, body);
    const outcome = await this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, "conflict_verify");
      const c = await loadCase(tx, req, id);
      if (
        c.merge_id ||
        c.preview_id ||
        c.challenge_id !== proof.challenge_id.toLowerCase()
      )
        throw missing();
      const error = await checkCode(
        tx,
        proof,
        c.subject_hash,
        c.binding,
        c.channel,
      );
      if (error) return error;
      await tx.query(
        "UPDATE mobile_login_challenges SET consumed_at=clock_timestamp() WHERE id=$1",
        [c.challenge_id],
      );
      const preview = await impact(tx, c);
      const {
        rows: [verified],
      } = await tx.query(
        `UPDATE mobile_identity_conflicts SET verified_at=statement_timestamp(),
      preview_id=gen_random_uuid(),preview=$2 WHERE id=$1 AND expires_at>clock_timestamp() RETURNING preview_id`,
        [id, preview],
      );
      if (!verified) throw missing();
      await audit(tx, c, "merge_identity_verified", req);
      return response(req, { ...c, preview_id: verified.preview_id, preview });
    });
    if (outcome instanceof Failure) throw outcome;
    return outcome;
  }
  @Post(":id/merge")
  @HttpCode(200)
  async merge(
    @Req() req: ApiRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const input = validated(mergeRequest, body);
    const outcome = await this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, "merge_request");
      const c = await loadCase(tx, req, id);
      if (c.preview_id !== input.preview_id.toLowerCase())
        throw previewRequired();
      if (c.merge_id) return response(req, c);
      return submit(tx, c, req);
    });
    if (outcome instanceof Failure) throw outcome;
    return outcome;
  }
}
