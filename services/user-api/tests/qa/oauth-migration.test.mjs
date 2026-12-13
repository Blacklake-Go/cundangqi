import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { setupMobile, db, consent } from "./mobile-harness.mjs";
setupMobile();
const up = readFileSync("database/migrations/024-mobile-oauth.up.sql", "utf8");
const down = readFileSync(
  "database/migrations/024-mobile-oauth.down.sql",
  "utf8",
);
test("024 preserves old Apple attempts and rejects rollback during a live Google authorization", async () => {
  await db.query("BEGIN");
  try {
    const args = [
      randomBytes(32),
      randomBytes(32),
      consent.terms,
      consent.privacy,
    ];
    const legacy =
      "INSERT INTO mobile_apple_attempts(nonce_hash,installation_hash,client_id,terms,privacy) VALUES($1,$2,'test',$3,$4) RETURNING state";
    await db.query(down);
    const {
      rows: [pre],
    } = await db.query(legacy, args);
    await db.query(up);
    const {
      rows: [post],
    } = await db.query(legacy, args);
    const newAttempt = await db.query(
      "INSERT INTO mobile_oauth_attempts(nonce_hash,installation_hash,client_id,terms,privacy,provider,channel) VALUES($1,$2,'test',$3,$4,'google','android') RETURNING state",
      args,
    );
    assert.equal(
      (
        await db.query("SELECT 1 FROM mobile_apple_attempts WHERE state=$1", [
          newAttempt.rows[0].state,
        ])
      ).rowCount,
      0,
    );
    assert.equal(
      (
        await db.query(
          "SELECT 1 FROM mobile_oauth_attempts WHERE provider='apple' AND channel='ios' AND state=ANY($1::uuid[])",
          [[pre.state, post.state]],
        )
      ).rowCount,
      2,
    );
    await db.query("SAVEPOINT rollback_test");
    await assert.rejects(db.query(down), /Wait for active non-Apple/);
    await db.query("ROLLBACK TO SAVEPOINT rollback_test");
    await db.query(
      "UPDATE mobile_oauth_attempts SET expires_at=now()-interval '1 minute' WHERE provider='google'",
    );
    await db.query(down);
    assert.equal(
      (await db.query("SELECT 1 FROM mobile_apple_attempts")).rowCount,
      2,
    );
  } finally {
    await db.query("ROLLBACK");
  }
});
