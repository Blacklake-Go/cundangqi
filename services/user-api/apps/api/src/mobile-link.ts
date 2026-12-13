import {
  Body,
  Controller,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import {
  appleCallback,
  googleCallback,
  linkComplete,
  linkProvider,
  linkStart,
  identityLinked,
  type AppleStart,
} from "@cundangqi/contracts";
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
import { claimOAuth, reserveOAuth } from "./mobile-oauth";
import { AppleProvider } from "./apple-provider";
import { GoogleProvider } from "./google-provider";
import { SmsDelivery } from "./sms-delivery";
import { checkCode, deliverCode, reserveCode } from "./mobile-login";
import { currentConsent } from "./client-auth";

type Provider = AppleProvider | GoogleProvider;
const invalid = () => new Failure(409, "LINK_EXPIRED", "请重新发起授权");
const unavailable = () =>
  new Failure(503, "PROVIDER_UNAVAILABLE", "授权平台暂不可用");
const bound = () => new Failure(409, "ALREADY_LINKED", "该渠道已绑定");

async function context(
  tx: PoolClient,
  req: ApiRequest,
  provider: Provider,
  installation: string,
) {
  const session = await requireSession(tx, req);
  if (session.channel !== provider.channel)
    throw new Failure(403, "FORBIDDEN", "请使用对应平台");
  if (process.env.MOBILE_OAUTH_LINK_ENABLED !== "true") throw unavailable();
  const clientId = provider.clientId();
  const {
    rows: [device],
  } = await tx.query(
    `SELECT 1 FROM user_sessions s JOIN user_installations i ON s.installation_id=i.id
 WHERE s.id=$1 AND i.device_hash=$2 AND s.expires_at>clock_timestamp()`,
    [session.session_id, digest(installation.toLowerCase())],
  );
  if (!device) throw invalid();
  const {
    rows: [phone],
  } = await tx.query<{
    id: string;
    subject_hash: Buffer;
    encrypted_subject: Buffer;
  }>(
    "SELECT id,subject_hash,encrypted_subject FROM user_identity_credentials WHERE user_id=$1 AND provider='phone' AND revoked_at IS NULL FOR SHARE",
    [session.user_id],
  );
  if (!phone) throw new Failure(409, "PHONE_NOT_BOUND", "请先绑定并验证手机号");
  const type = `${provider.name}_subject` as const;
  const existing = await tx.query(
    "SELECT 1 FROM user_identity_credentials WHERE user_id=$1 AND provider=$2 AND revoked_at IS NULL",
    [session.user_id, type],
  );
  if (existing.rowCount) throw bound();
  // Guest attempts hash only an installation UUID. Neither flow can redeem the other's proof.
  const scope = digest(
    [
      "link",
      session.session_id,
      phone.id,
      provider.name,
      installation.toLowerCase(),
    ].join(":"),
  );
  return { session, phone, type, scope, clientId };
}
type Link = Awaited<ReturnType<typeof context>>;
const otpBinding = (scope: Buffer, state: string) =>
  digest("link-otp:" + scope.toString("hex") + ":" + state);

async function acceptedConsent(
  tx: PoolClient,
  uid: string,
): Promise<AppleStart["consent"]> {
  const { rows } = await tx.query(
    `SELECT DISTINCT ON (d.kind) d.kind,d.id FROM legal_documents d
 JOIN user_legal_consents c ON c.document_id=d.id WHERE c.user_id=$1 AND d.effective_at<=now() ORDER BY d.kind,d.effective_at DESC`,
    [uid],
  );
  if (rows.length !== 2)
    throw new Failure(409, "CONSENT_OUTDATED", "请阅读并同意当前版本协议");
  const { terms, privacy } = Object.fromEntries(
    rows.map((r) => [r.kind, r.id]),
  );
  const result = { terms, privacy, agreed: true as const };
  await currentConsent(tx, result);
  return result;
}
async function attach(
  tx: PoolClient,
  req: ApiRequest,
  link: Link,
  proof: {
    subject_hash: Buffer;
    encrypted_subject: Buffer;
    existing_id: string | null;
  },
) {
  const { session, phone, type } = link;
  const {
    rows: [owner],
  } = await tx.query<{ id: string; user_id: string }>(
    "SELECT id,user_id FROM user_identity_credentials WHERE provider=$1 AND subject_hash=$2 AND revoked_at IS NULL FOR SHARE",
    [type, proof.subject_hash],
  );
  if (proof.existing_id && proof.existing_id !== owner?.id) return invalid();
  if (owner) {
    if (owner.user_id === session.user_id) return bound();
    const recorded = await tx.query(
      `INSERT INTO mobile_identity_conflicts(id,session_id,current_phone_id,other_phone_id,conflicting_credential_id)
    SELECT $1,$2,$3,c.id,$4 FROM user_identity_credentials c JOIN users u ON u.id=c.user_id
    WHERE c.user_id=$5 AND c.provider='phone' AND c.revoked_at IS NULL AND u.status='active'`,
      [req.request_id, session.session_id, phone.id, owner.id, owner.user_id],
    );
    await tx.query(
      "INSERT INTO user_identity_events(user_id,event_type,request_id) VALUES($1,'provider_link_conflict',$2)",
      [session.user_id, req.request_id],
    );
    return recorded.rowCount
      ? new Failure(
          409,
          "IDENTITY_CONFLICT",
          "该第三方账号已关联其他存档期账户",
        )
      : new Failure(
          409,
          "RECOVERY_REQUIRED",
          "该第三方账号已关联其他存档期账户",
        );
  }
  const {
    rows: [added],
  } = await tx.query(
    `INSERT INTO user_identity_credentials(user_id,provider,subject_hash,encrypted_subject,verified_at)
 VALUES($1,$2,$3,$4,clock_timestamp()) ON CONFLICT DO NOTHING RETURNING verified_at`,
    [session.user_id, type, proof.subject_hash, proof.encrypted_subject],
  );
  if (!added) return invalid();
  const name = type === "apple_subject" ? "apple" : "google";
  await tx.query(
    "INSERT INTO user_identity_events(user_id,event_type,request_id) VALUES($1,$2,$3)",
    [session.user_id, name + "_linked", req.request_id],
  );
  return identityLinked.parse({
    request_id: req.request_id,
    data: { provider: name, verified_at: added.verified_at.toISOString() },
  });
}

@Controller("client/account/identities")
export class MobileLinkController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SmsDelivery) private readonly sms: SmsDelivery,
    @Inject(AppleProvider) private readonly apple: AppleProvider,
    @Inject(GoogleProvider) private readonly google: GoogleProvider,
  ) {}
  private provider(raw: string) {
    return validated(linkProvider, raw) === "apple" ? this.apple : this.google;
  }
  @Post(":provider/link/start")
  @HttpCode(200)
  async start(
    @Req() req: ApiRequest,
    @Param("provider") name: string,
    @Body() body: unknown,
  ) {
    const provider = this.provider(name);
    const input = validated(linkStart, body);
    return this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, "link_start");
      const { scope, clientId, session } = await context(
        tx,
        req,
        provider,
        input.installation_id,
      );
      const agreed = await acceptedConsent(tx, session.user_id);
      return reserveOAuth(tx, req, provider, clientId, scope, agreed);
    });
  }
  @Post(":provider/link/verify")
  @HttpCode(200)
  async verify(
    @Req() req: ApiRequest,
    @Param("provider") name: string,
    @Body() body: unknown,
  ) {
    const provider = this.provider(name);
    const credentials =
      provider.name === "apple"
        ? { name: "apple" as const, input: validated(appleCallback, body) }
        : { name: "google" as const, input: validated(googleCallback, body) };
    const input = credentials.input;
    const first = await this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, "link_verify");
      const { scope, clientId } = await context(
        tx,
        req,
        provider,
        input.installation_id,
      );
      const row = await claimOAuth(tx, provider, clientId, scope, input);
      return { scope, clientId, row };
    });
    const subject =
      credentials.name === "apple"
        ? await this.apple.verify(credentials.input, first.clientId)
        : await this.google.verify(input, first.clientId);
    const ticket = await this.db.transaction(async (tx) => {
      const { scope, clientId, phone, type } = await context(
        tx,
        req,
        provider,
        input.installation_id,
      );
      if (!scope.equals(first.scope) || clientId !== first.clientId)
        throw invalid();
      await currentConsent(tx, {
        terms: first.row.terms,
        privacy: first.row.privacy,
        agreed: true,
      });
      const vault = getVault();
      const value = vault.seal(type, subject);
      const number = vault.open(phone.subject_hash, phone.encrypted_subject);
      const ticket = await reserveCode(
        tx,
        number,
        otpBinding(scope, first.row.state),
        provider.channel,
      );
      const change = await tx.query(
        `UPDATE mobile_oauth_attempts SET ticket_hash=$1,subject_hash=$2,encrypted_subject=$3,
    existing_id=(SELECT id FROM user_identity_credentials WHERE provider=$4 AND subject_hash=$2 AND revoked_at IS NULL),
    expires_at=clock_timestamp()+interval '5 minutes'
    WHERE state=$5 AND expires_at>clock_timestamp() AND ticket_hash IS NULL`,
        [digest(ticket.id), value.hash, value.encrypted, type, first.row.state],
      );
      if (!change.rowCount) throw invalid();
      return ticket;
    });
    return deliverCode(this.db, this.sms, req, ticket, "link");
  }
  @Post(":provider/link/complete")
  @HttpCode(200)
  async complete(
    @Req() req: ApiRequest,
    @Param("provider") name: string,
    @Body() body: unknown,
  ) {
    const provider = this.provider(name);
    const input = validated(linkComplete, body);
    const result = await this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, "link_complete");
      const link = await context(tx, req, provider, input.installation_id);
      const {
        rows: [row],
      } = await tx.query(
        `SELECT * FROM mobile_oauth_attempts WHERE client_id=$1 AND installation_hash=$2 AND ticket_hash=$3 AND provider=$4 AND channel=$5 AND expires_at>clock_timestamp() FOR UPDATE`,
        [
          link.clientId,
          link.scope,
          digest(input.challenge_id.toLowerCase()),
          provider.name,
          provider.channel,
        ],
      );
      if (!row) throw invalid();
      await currentConsent(tx, {
        terms: row.terms,
        privacy: row.privacy,
        agreed: true,
      });
      const denied = await checkCode(
        tx,
        input,
        link.phone.subject_hash,
        otpBinding(link.scope, row.state),
        provider.channel,
      );
      if (denied) return denied;
      const {
        rows: [lock],
      } = await tx.query("SELECT pg_try_advisory_xact_lock($1::bigint) ok", [
        row.subject_hash.readBigInt64BE().toString(),
      ]);
      if (!lock.ok) throw new Failure(409, "CONCURRENT_UPDATE", "请稍后重试");
      await tx.query(
        "UPDATE mobile_login_challenges SET consumed_at=clock_timestamp() WHERE id=$1",
        [input.challenge_id],
      );
      await tx.query("DELETE FROM mobile_oauth_attempts WHERE state=$1", [
        row.state,
      ]);
      return attach(tx, req, link, row);
    });
    if (result instanceof Failure) throw result;
    return result;
  }
}
