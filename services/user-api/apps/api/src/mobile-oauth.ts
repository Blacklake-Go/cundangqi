import { Injectable, Inject } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import {
  oauthChallenge,
  oauthResult,
  type AppleStart,
  type GoogleStart,
  type GoogleCallback,
  type OAuthSend,
  type OAuthConfirm,
} from "@cundangqi/contracts";
import { Database } from "./db";
import { type ApiRequest, Failure } from "./http";
import { beginAuthCommand, digest, getVault } from "./auth-common";
import { resolveVerifiedIdentity } from "./identity";
import { currentConsent } from "./client-auth";
import { maskPhoneNumber } from "./identity";
import {
  checkCode,
  reserveCode,
  deliverCode,
  finishMobileLogin,
} from "./mobile-login";
import { SmsDelivery } from "./sms-delivery";

type Provider = {
  name: "google" | "apple";
  channel: "android" | "ios";
  clientId(): string;
};
const invalid = () => new Failure(400, "OAUTH_INVALID", "请重新发起授权");
const conflict = () =>
  new Failure(
    409,
    "IDENTITY_CONFLICT",
    "请勿重复创建，可先用原手机号登录后再绑定当前平台",
  );
const opaque = () => randomBytes(32).toString("base64url");
type Attempt = {
  state: string;
  installation_hash: Buffer;
  terms: string;
  privacy: string;
};
type Verified = Attempt & {
  existing_id: string | null;
  subject_hash: Buffer;
  encrypted_subject: Buffer;
};

function consent(row: Attempt): AppleStart["consent"] {
  return { terms: row.terms, privacy: row.privacy, agreed: true };
}
function guest(req: ApiRequest) {
  if (req.headers.authorization)
    throw new Failure(409, "ALREADY_SIGNED_IN", "请在登录后绑定当前平台");
}
async function existing(tx: PoolClient, provider: Provider, hash: Buffer) {
  const found = await tx.query<{ id: string }>(
    "SELECT id FROM user_identity_credentials WHERE provider=$2 AND subject_hash=$1 AND revoked_at IS NULL FOR SHARE",
    [hash, provider.name + "_subject"],
  );
  return found.rows[0]?.id ?? null;
}
async function lockSubjects(tx: PoolClient, hashes: Buffer[]) {
  for (const key of hashes.map((h) => h.readBigInt64BE().toString()).sort())
    await tx.query("SELECT pg_advisory_xact_lock($1::bigint)", [key]);
}
async function ticket(
  tx: PoolClient,
  provider: Provider,
  input: { ticket: string; installation_id: string },
) {
  const {
    rows: [row],
  } = await tx.query<Verified>(
    `SELECT state,installation_hash,terms,privacy,existing_id,subject_hash,encrypted_subject FROM mobile_oauth_attempts
 WHERE client_id=$1 AND installation_hash=$2 AND ticket_hash=$3 AND provider=$4 AND channel=$5 AND expires_at>clock_timestamp() FOR UPDATE`,
    [
      provider.clientId(),
      digest(input.installation_id.toLowerCase()),
      digest(input.ticket),
      provider.name,
      provider.channel,
    ],
  );
  if (!row) throw invalid();
  await currentConsent(tx, consent(row));
  return row;
}
async function consume(tx: PoolClient, row: Attempt) {
  const removed = await tx.query(
    "DELETE FROM mobile_oauth_attempts WHERE state=$1 AND expires_at>clock_timestamp()",
    [row.state],
  );
  if (!removed.rowCount) throw invalid();
}
async function signIn(
  tx: PoolClient,
  req: ApiRequest,
  row: Attempt,
  provider: Provider,
  subject: string,
) {
  const owner = await resolveVerifiedIdentity(
    tx,
    getVault(),
    `${provider.name}_subject`,
    subject,
    provider.channel,
    req.request_id,
  );
  return finishMobileLogin(
    tx,
    req,
    owner,
    provider.channel,
    row.installation_hash,
    consent(row),
    `mobile_${provider.name}_login`,
  );
}
const phoneBinding = (row: Attempt, provider: Provider) =>
  digest(provider.name + "-confirm:" + row.state);

export async function reserveOAuth(
  tx: PoolClient,
  req: ApiRequest,
  provider: Provider,
  clientId: string,
  device: Buffer,
  agreed: AppleStart["consent"],
) {
  await tx.query("SELECT pg_advisory_xact_lock($1::bigint)", [
    device.readBigInt64BE().toString(),
  ]);
  const limited = await tx.query(
    "SELECT 1 FROM mobile_oauth_attempts WHERE installation_hash=$1 AND created_at>clock_timestamp()-interval '1 minute' OFFSET 5 LIMIT 1",
    [device],
  );
  if (limited.rowCount) throw new Failure(429, "RATE_LIMITED", "请求过于频繁");
  await tx.query(
    "DELETE FROM mobile_oauth_attempts WHERE expires_at<=clock_timestamp()",
  );
  const nonce = opaque();
  const {
    rows: [attempt],
  } = await tx.query(
    "INSERT INTO mobile_oauth_attempts(nonce_hash,installation_hash,client_id,terms,privacy,provider,channel) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING state",
    [
      digest(nonce),
      device,
      clientId,
      agreed.terms,
      agreed.privacy,
      provider.name,
      provider.channel,
    ],
  );
  return oauthChallenge.parse({
    request_id: req.request_id,
    data: { state: attempt.state, nonce },
  });
}
export async function claimOAuth(
  tx: PoolClient,
  provider: Provider,
  clientId: string,
  device: Buffer,
  input: GoogleCallback,
) {
  const {
    rows: [attempt],
  } = await tx.query<Attempt>(
    `UPDATE mobile_oauth_attempts SET claimed_at=clock_timestamp()
    WHERE state=$1 AND client_id=$2 AND nonce_hash=$3 AND installation_hash=$4 AND provider=$5 AND channel=$6 AND expires_at>clock_timestamp() AND claimed_at IS NULL
    RETURNING state,installation_hash,terms,privacy`,
    [
      input.state,
      clientId,
      digest(input.nonce),
      device,
      provider.name,
      provider.channel,
    ],
  );
  if (!attempt) throw invalid();
  await currentConsent(tx, consent(attempt));
  return attempt;
}

@Injectable()
export class MobileOAuth {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SmsDelivery) private readonly sms: SmsDelivery,
  ) {}
  async start(
    req: ApiRequest,
    provider: Provider,
    input: AppleStart | GoogleStart,
  ) {
    guest(req);
    const clientId = provider.clientId();
    if (input.channel !== provider.channel) throw invalid();
    const device = digest(input.installation_id.toLowerCase());
    return this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, provider.name + "_start");
      await currentConsent(tx, input.consent);
      return reserveOAuth(tx, req, provider, clientId, device, input.consent);
    });
  }
  async callback<T extends GoogleCallback>(
    req: ApiRequest,
    provider: Provider & {
      verify: (input: T, clientId: string) => Promise<string>;
    },
    input: T,
  ) {
    guest(req);
    const clientId = provider.clientId();
    // Claim once before leaving the database. Never retry an uncertain code exchange.
    const row = await this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, provider.name + "_callback");
      return claimOAuth(
        tx,
        provider,
        clientId,
        digest(input.installation_id.toLowerCase()),
        input,
      );
    });
    const subject = await provider.verify(input, clientId);
    const proof = getVault().seal(`${provider.name}_subject`, subject);
    return this.db.transaction(async (tx) => {
      await currentConsent(tx, consent(row));
      await lockSubjects(tx, [proof.hash]);
      const previous = await existing(tx, provider, proof.hash);
      const secret = opaque();
      const change = await tx.query(
        `UPDATE mobile_oauth_attempts SET ticket_hash=$1,subject_hash=$2,encrypted_subject=$3,existing_id=$5,expires_at=clock_timestamp()+interval '10 minutes'
    WHERE state=$4 AND expires_at>clock_timestamp() AND ticket_hash IS NULL`,
        [digest(secret), proof.hash, proof.encrypted, row.state, previous],
      );
      if (!change.rowCount) throw invalid();
      return oauthResult.parse({
        request_id: req.request_id,
        data: { state: previous ? "existing" : "confirm", ticket: secret },
      });
    });
  }
  async send(req: ApiRequest, provider: Provider, input: OAuthSend) {
    guest(req);
    const challenge = await this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, provider.name + "_phone");
      const row = await ticket(tx, provider, input);
      if (row.existing_id) throw invalid();
      return reserveCode(
        tx,
        input.phone,
        phoneBinding(row, provider),
        provider.channel,
      );
    });
    return deliverCode(this.db, this.sms, req, challenge, "first_login");
  }
  async confirm(req: ApiRequest, provider: Provider, input: OAuthConfirm) {
    guest(req);
    const decision = input.decision;
    const result = await this.db.transaction(async (tx) => {
      await beginAuthCommand(tx, req, provider.name + "_confirm");
      const row = await ticket(tx, provider, input);
      const vault = getVault();
      const phone =
        decision.mode === "phone" ? vault.seal("phone", decision.phone) : null;
      await lockSubjects(
        tx,
        phone ? [row.subject_hash, phone.hash] : [row.subject_hash],
      );
      const previous = await existing(tx, provider, row.subject_hash);
      if (
        row.existing_id !== previous ||
        (decision.mode === "existing") !== !!previous
      )
        throw invalid();
      if (phone && decision.mode === "phone") {
        const error = await checkCode(
          tx,
          decision,
          phone.hash,
          phoneBinding(row, provider),
          provider.channel,
        );
        if (error) return error;
        await tx.query(
          "UPDATE mobile_login_challenges SET consumed_at=clock_timestamp() WHERE id=$1",
          [decision.challenge_id],
        );
        const owner = await tx.query(
          "SELECT 1 FROM user_identity_credentials WHERE provider='phone' AND subject_hash=$1 AND revoked_at IS NULL",
          [phone.hash],
        );
        if (owner.rowCount) {
          await consume(tx, row);
          return conflict();
        }
      }
      await consume(tx, row);
      const subject = vault.open(row.subject_hash, row.encrypted_subject);
      const session = await signIn(tx, req, row, provider, subject);
      if (phone && decision.mode === "phone") {
        const added = await tx.query(
          `INSERT INTO user_identity_credentials(user_id,provider,subject_hash,encrypted_subject,verified_at,phone_masked)
       VALUES($1,'phone',$2,$3,clock_timestamp(),$4) ON CONFLICT DO NOTHING`,
          [
            session.data.user.id,
            phone.hash,
            phone.encrypted,
            maskPhoneNumber(decision.phone),
          ],
        );
        if (!added.rowCount) throw conflict();
        await tx.query(
          "INSERT INTO user_identity_events(user_id,event_type,request_id) VALUES($1,'phone_bound',$2)",
          [session.data.user.id, req.request_id],
        );
      }
      return session;
    });
    if (result instanceof Failure) throw result;
    return result;
  }
}
