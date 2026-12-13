import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  setupMobile,
  db,
  api,
  asUser,
  input,
  ticket,
  verify,
  advance,
} from "./mobile-harness.mjs";

setupMobile({ sms: true });

test("mobile phone login preserves session_family across refresh, enforces family revocation, and shares data across channels via verified phone", async () => {
  // 1. iOS phone login creates a user and session with family_id
  const iosLogin = await verify(await ticket(input("88", "ios")));
  const iosClient1 = asUser(iosLogin.data.access_token);
  const meIos = await iosClient1.me();
  const userId = meIos.data.id;
  assert.equal(meIos.data.channel, "ios");

  // Verify family_id is assigned and preserved across refresh
  const beforeRefresh = await db.query(
    "SELECT id, family_id, revoked_at FROM user_sessions WHERE user_id=$1 ORDER BY created_at ASC",
    [userId],
  );
  assert.equal(beforeRefresh.rows.length, 1);
  const familyId = beforeRefresh.rows[0].family_id;
  assert.ok(familyId);

  const refreshed = await api.refresh(
    iosLogin.data.refresh_token,
    randomUUID(),
  );
  const iosClient2 = asUser(refreshed.data.access_token);
  const afterRefresh = await db.query(
    "SELECT id, family_id, revoked_at FROM user_sessions WHERE user_id=$1 ORDER BY created_at ASC",
    [userId],
  );
  assert.equal(afterRefresh.rows.length, 2);
  assert.equal(afterRefresh.rows[1].family_id, familyId);
  assert.ok(afterRefresh.rows[0].revoked_at);

  // 2. Write a schedule and a todo via iOS session
  const sched = await iosClient2.createSchedule(
    {
      title: "跨端合流档期测试",
      category: "shoot",
      status: "confirmed",
      start_at: "2026-12-20T02:00:00.000Z",
      end_at: "2026-12-20T04:00:00.000Z",
    },
    randomUUID(),
  );
  const todo = await iosClient2.createTodo(
    {
      title: "跨端合流待办测试",
      priority: "high",
    },
    randomUUID(),
  );

  // 3. Android phone login with the SAME verified phone lands on the SAME users.id and reads the same schedule & todo
  await advance();
  const androidLogin = await verify(await ticket(input("88", "android")));
  const androidClient = asUser(androidLogin.data.access_token);
  const meAndroid = await androidClient.me();
  assert.equal(meAndroid.data.id, userId);
  assert.equal(meAndroid.data.channel, "android");

  const schedulesAndroid = await androidClient.schedules({
    from: "2026-12-01T00:00:00.000Z",
    to: "2026-12-31T23:59:59.000Z",
  });
  assert.ok(
    schedulesAndroid.data.items.some((item) => item.id === sched.data.id),
  );

  const todosAndroid = await androidClient.todos({});
  assert.ok(todosAndroid.data.items.some((item) => item.id === todo.data.id));

  // 4. Revoking the iOS session family blocks iOS access + refresh while keeping Android family intact
  await db.query(
    "UPDATE user_sessions SET revoked_at=now() WHERE family_id=$1 AND revoked_at IS NULL",
    [familyId],
  );
  await assert.rejects(iosClient2.me(), { code: "AUTH_REQUIRED" });
  await assert.rejects(
    api.refresh(refreshed.data.refresh_token, randomUUID()),
    { code: "AUTH_REQUIRED" },
  );

  // Android session in a separate family remains valid
  const stillValid = await androidClient.me();
  assert.equal(stillValid.data.id, userId);
});
