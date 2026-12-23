import { type PoolClient } from "pg";
import {
  channelCode,
  randomCode,
  type Channel,
  type Provider,
  type subjectVault,
} from "@cundangqi/identity";
import { Failure } from "./http";

export class InactiveIdentity extends Failure {
  constructor(readonly ownerId: string) {
    super(403, "FORBIDDEN", "账户不可用");
  }
}

export function maskPhoneNumber(phone: string): string {
  return phone.startsWith("+86") && phone.length === 14
    ? "+86 " + phone.slice(3, 6) + "****" + phone.slice(-4)
    : "****" + phone.slice(-4);
}

type Vault = ReturnType<typeof subjectVault>;

// An adapter must verify the external assertion before entering this transaction.
export async function resolveVerifiedIdentity(
  tx: PoolClient,
  vault: Vault,
  provider: Provider,
  subject: string,
  channel: Channel,
  requestId: string,
) {
  const proof = vault.seal(provider, subject);
  await tx.query("SELECT pg_advisory_xact_lock($1::bigint)", [
    proof.hash.readBigInt64BE().toString(),
  ]);
  const owner = (
    await tx.query(
      `SELECT u.id,u.status FROM user_identity_credentials c
   JOIN users u ON u.id=c.user_id WHERE c.provider=$1 AND c.subject_hash=$2 AND c.revoked_at IS NULL FOR UPDATE OF u,c`,
      [provider, proof.hash],
    )
  ).rows[0];
  if (owner && owner.status !== "active") throw new InactiveIdentity(owner.id);
  const userId: string =
    owner?.id ??
    (await allocateCode(tx, async () => {
      const user = await tx.query(
        "INSERT INTO users(root_code) VALUES ($1) RETURNING id",
        [randomCode()],
      );
      return user.rows[0].id;
    }));
  if (!owner) {
    await tx.query(
      provider === "phone"
        ? `INSERT INTO user_identity_credentials(user_id,provider,subject_hash,encrypted_subject,verified_at,phone_masked)
     VALUES($1,$2,$3,$4,now(),$5)`
        : `INSERT INTO user_identity_credentials(user_id,provider,subject_hash,encrypted_subject,verified_at)
     VALUES($1,$2,$3,$4,now())`,
      provider === "phone"
        ? [userId, provider, proof.hash, proof.encrypted, maskPhoneNumber(subject)]
        : [userId, provider, proof.hash, proof.encrypted],
    );
    await tx.query("INSERT INTO user_profiles(user_id) VALUES ($1)", [userId]);
  } else if (provider === "phone") {
    await tx.query(
      "UPDATE user_identity_credentials SET phone_masked=$3 WHERE user_id=$1 AND provider='phone' AND subject_hash=$2 AND revoked_at IS NULL AND phone_masked IS NULL",
      [userId, proof.hash, maskPhoneNumber(subject)],
    );
  }
  if (await ensureChannelAccount(tx, userId, channel))
    await tx.query(
      `INSERT INTO user_identity_events(user_id,event_type,request_id) VALUES($1,$2,$3)`,
      [userId, owner ? "channel_created" : "identity_created", requestId],
    );
  return userId;
}

type Proof = ReturnType<Vault["seal"]>;
type IdentityOwner = { id: string; status: string; credential_id: string };

async function activeIdentity(
  tx: PoolClient,
  provider: Provider,
  hash: Buffer,
): Promise<IdentityOwner | undefined> {
  const result = await tx.query<IdentityOwner>(
    `SELECT u.id,u.status,c.id AS credential_id FROM user_identity_credentials c
     JOIN users u ON u.id=c.user_id
     WHERE c.provider=$1 AND c.subject_hash=$2 AND c.revoked_at IS NULL
     FOR UPDATE OF u,c`,
    [provider, hash],
  );
  return result.rows[0];
}

async function ensureChannelAccount(
  tx: PoolClient,
  userId: string,
  channel: Channel,
) {
  return Boolean(
    await allocateCode(tx, async () => {
      const added = await tx.query(
        `INSERT INTO user_channel_accounts(user_id,channel,channel_account_code)
         VALUES ($1,$2,$3) ON CONFLICT(user_id,channel) DO NOTHING RETURNING channel_account_code`,
        [userId, channel, channelCode(channel)],
      );
      return added.rows[0]?.channel_account_code;
    }),
  );
}

async function attachIdentityCredential(
  tx: PoolClient,
  userId: string,
  provider: Provider,
  label: string,
  proof: Proof,
  existingUser: boolean,
  requestId: string,
  keepExisting = false,
) {
  const owned = await tx.query<{ subject_hash: Buffer }>(
    `SELECT subject_hash FROM user_identity_credentials
     WHERE user_id=$1 AND provider=$2 AND revoked_at IS NULL FOR UPDATE`,
    [userId, provider],
  );
  if (owned.rows[0]) {
    if (!owned.rows[0].subject_hash.equals(proof.hash)) {
      if (keepExisting) return false;
      throw new Failure(409, "IDENTITY_CONFLICT", `该存档期账户已绑定其他 ${label} 身份`);
    }
    return false;
  }
  const claimed = await tx.query(
    `SELECT 1 FROM user_identity_credentials
     WHERE provider=$1 AND subject_hash=$2 AND revoked_at IS NULL`,
    [provider, proof.hash],
  );
  if (claimed.rowCount) {
    throw new Failure(409, "IDENTITY_CONFLICT", `该 ${label} 账号已关联其他存档期账户`);
  }
  await tx.query(
    `INSERT INTO user_identity_credentials(user_id,provider,subject_hash,encrypted_subject,verified_at)
     VALUES($1,$2,$3,$4,now())`,
    [userId, provider, proof.hash, proof.encrypted],
  );
  if (existingUser) {
    await tx.query(
      `INSERT INTO user_identity_events(user_id,event_type,request_id) VALUES($1,$2,$3)`,
      [userId, `identity_linked:${provider}`, requestId],
    );
  }
  return true;
}

export async function resolveQqIdentity(
  tx: PoolClient,
  vault: Vault,
  openid: string,
  unionid: string | null | undefined,
  channel: Channel,
  requestId: string,
  allowCreate = true,
) {
  const openidProof = vault.seal("qq_subject", openid);
  const unionidProof = unionid ? vault.seal("qq_unionid", unionid) : null;
  const legacyUnionProof = unionid ? vault.seal("qq_subject", unionid) : null;
  const locks = [
    openidProof.hash,
    ...(unionidProof ? [unionidProof.hash] : []),
    ...(legacyUnionProof ? [legacyUnionProof.hash] : []),
  ]
    .map((hash) => hash.readBigInt64BE().toString())
    .sort();
  for (const key of new Set(locks)) {
    await tx.query("SELECT pg_advisory_xact_lock($1::bigint)", [key]);
  }

  const unionOwner = unionidProof
    ? await activeIdentity(tx, "qq_unionid", unionidProof.hash)
    : undefined;
  const openidOwner = await activeIdentity(tx, "qq_subject", openidProof.hash);
  const legacyOwner = legacyUnionProof
    ? await activeIdentity(tx, "qq_subject", legacyUnionProof.hash)
    : undefined;
  const owners = new Map(
    [unionOwner, openidOwner, legacyOwner]
      .filter((item): item is IdentityOwner => Boolean(item))
      .map((item) => [item.id, item]),
  );
  if (owners.size > 1) {
    throw new Failure(
      409,
      "IDENTITY_CONFLICT",
      "该 QQ 账号已关联多个存档期账户，请联系管理员合并",
    );
  }
  const owner = owners.values().next().value as IdentityOwner | undefined;
  if (owner && owner.status !== "active") {
    throw new InactiveIdentity(owner.id);
  }
  if (!owner && !allowCreate) {
    throw new Failure(
      403,
      "REGISTRATION_DISABLED",
      "当前暂未开放新用户自动注册，请先联系管理员",
    );
  }

  const userId =
    owner?.id ??
    (await allocateCode(tx, async () => {
      const user = await tx.query(
        "INSERT INTO users(root_code) VALUES ($1) RETURNING id",
        [randomCode()],
      );
      return user.rows[0].id;
    }));
  if (!owner) {
    await tx.query("INSERT INTO user_profiles(user_id) VALUES ($1)", [userId]);
  }

  const existingUser = Boolean(owner);
  const keepExistingOpenid = Boolean(unionidProof);
  if (legacyOwner && unionidProof && !unionOwner) {
    await attachIdentityCredential(
      tx,
      userId,
      "qq_unionid",
      "QQ",
      unionidProof,
      existingUser,
      requestId,
    );
    await tx.query(
      "UPDATE user_identity_credentials SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL",
      [legacyOwner.credential_id],
    );
    await attachIdentityCredential(
      tx,
      userId,
      "qq_subject",
      "QQ",
      openidProof,
      existingUser,
      requestId,
      keepExistingOpenid,
    );
    await tx.query(
      "INSERT INTO user_identity_events(user_id,event_type,request_id) VALUES($1,$2,$3)",
      [userId, "qq_identity_upgraded", requestId],
    );
  } else {
    await attachIdentityCredential(
      tx,
      userId,
      "qq_subject",
      "QQ",
      openidProof,
      existingUser,
      requestId,
      keepExistingOpenid,
    );
    if (unionidProof) {
      await attachIdentityCredential(
        tx,
        userId,
        "qq_unionid",
        "QQ",
        unionidProof,
        existingUser,
        requestId,
      );
    }
  }

  const channelAdded = await ensureChannelAccount(tx, userId, channel);
  if (channelAdded) {
    await tx.query(
      "INSERT INTO user_identity_events(user_id,event_type,request_id) VALUES($1,$2,$3)",
      [userId, existingUser ? "channel_created" : "identity_created", requestId],
    );
  }
  return userId;
}

export async function resolveWechatIdentity(
  tx: PoolClient,
  vault: Vault,
  openid: string,
  unionid: string | null | undefined,
  channel: Channel,
  requestId: string,
  allowCreate = true,
) {
  const openidProof = vault.seal("wechat_openid", openid);
  const unionidProof = unionid ? vault.seal("wechat_unionid", unionid) : null;
  const locks = [openidProof.hash, ...(unionidProof ? [unionidProof.hash] : [])]
    .map((hash) => hash.readBigInt64BE().toString())
    .sort();
  for (const key of new Set(locks)) {
    await tx.query("SELECT pg_advisory_xact_lock($1::bigint)", [key]);
  }

  const unionOwner = unionidProof
    ? await activeIdentity(tx, "wechat_unionid", unionidProof.hash)
    : undefined;
  const openidOwner = await activeIdentity(tx, "wechat_openid", openidProof.hash);
  const owners = new Map(
    [unionOwner, openidOwner]
      .filter((item): item is IdentityOwner => Boolean(item))
      .map((item) => [item.id, item]),
  );
  if (owners.size > 1) {
    throw new Failure(
      409,
      "IDENTITY_CONFLICT",
      "该微信账号已关联多个存档期账户，请联系管理员合并",
    );
  }
  const owner = owners.values().next().value as IdentityOwner | undefined;
  if (owner && owner.status !== "active") {
    throw new InactiveIdentity(owner.id);
  }
  if (!owner && !allowCreate) {
    throw new Failure(
      403,
      "REGISTRATION_DISABLED",
      "当前暂未开放新用户自动注册，请先联系管理员",
    );
  }

  const userId =
    owner?.id ??
    (await allocateCode(tx, async () => {
      const user = await tx.query(
        "INSERT INTO users(root_code) VALUES ($1) RETURNING id",
        [randomCode()],
      );
      return user.rows[0].id;
    }));
  if (!owner) {
    await tx.query("INSERT INTO user_profiles(user_id) VALUES ($1)", [userId]);
  }

  const existingUser = Boolean(owner);
  await attachIdentityCredential(
    tx,
    userId,
    "wechat_openid",
    "微信",
    openidProof,
    existingUser,
    requestId,
    Boolean(unionidProof),
  );
  if (unionidProof) {
    await attachIdentityCredential(
      tx,
      userId,
      "wechat_unionid",
      "微信",
      unionidProof,
      existingUser,
      requestId,
    );
  }

  const channelAdded = await ensureChannelAccount(tx, userId, channel);
  if (channelAdded) {
    await tx.query(
      "INSERT INTO user_identity_events(user_id,event_type,request_id) VALUES($1,$2,$3)",
      [userId, existingUser ? "channel_created" : "identity_created", requestId],
    );
  }
  return userId;
}

async function allocateCode<T>(
  tx: PoolClient,
  insert: () => Promise<T>,
): Promise<T> {
  for (let attempt = 0; attempt < 5; attempt++) {
    await tx.query("SAVEPOINT code_attempt");
    try {
      const value = await insert();
      await tx.query("RELEASE SAVEPOINT code_attempt");
      return value;
    } catch (e) {
      const failure = e as { code: string; constraint: string };
      if (
        failure.constraint !== "channel_root_distinct" &&
        (failure.code !== "23505" ||
          ![
            "users_root_code_key",
            "user_channel_accounts_channel_account_code_key",
            "reserved_codes_pkey",
          ].includes(failure.constraint))
      )
        throw e;
      await tx.query("ROLLBACK TO SAVEPOINT code_attempt");
    }
  }
  throw new Failure(503, "IDENTITY_CODE_UNAVAILABLE", "暂时无法生成账号");
}
