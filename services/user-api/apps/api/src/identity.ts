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
      `INSERT INTO user_identity_credentials(user_id,provider,subject_hash,encrypted_subject,verified_at)
     VALUES($1,$2,$3,$4,now())`,
      [userId, provider, proof.hash, proof.encrypted],
    );
    await tx.query("INSERT INTO user_profiles(user_id) VALUES ($1)", [userId]);
  }
  const account = await allocateCode(tx, async () => {
    const added = await tx.query(
      `INSERT INTO user_channel_accounts(user_id,channel,channel_account_code)
     VALUES ($1,$2,$3) ON CONFLICT(user_id,channel) DO NOTHING RETURNING channel_account_code`,
      [userId, channel, channelCode(channel)],
    );
    return added.rows[0]?.channel_account_code;
  });
  if (account)
    await tx.query(
      `INSERT INTO user_identity_events(user_id,event_type,request_id) VALUES($1,$2,$3)`,
      [userId, owner ? "channel_created" : "identity_created", requestId],
    );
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
