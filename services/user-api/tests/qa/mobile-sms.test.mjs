import { test } from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import https from "node:https";
import { SmsDelivery } from "../../apps/api/dist/sms-delivery.js";
import {
  setupMobile,
  asUser,
  api,
  input,
  db,
  verify,
  advance,
} from "./mobile-harness.mjs";

setupMobile();
const requireApi = createRequire(
  new URL("../../apps/api/package.json", import.meta.url),
);
const sdk = createRequire(requireApi.resolve("tencentcloud-sdk-nodejs-sms"));
const transport = createRequire(sdk.resolve("tencentcloud-sdk-nodejs-common"))(
  "./common/http/fetch.js",
);
const service = new SmsDelivery();
function configure(t) {
  // Intercept after the official SDK signs. Reject HTTPS entirely if the SDK transport changes.
  const deny = t.mock.method(https, "request", () => {
    throw Error("External traffic not allowed");
  });
  t.after(() => assert.equal(deny.mock.callCount(), 0));
  for (const key of Object.keys(process.env))
    if (key.startsWith("MOBILE_SMS_")) delete process.env[key];
  const calls = [];
  let reply = (status) => ({
    RequestId: randomUUID(),
    SendStatusSet: [status],
  });
  t.mock.method(transport, "default", async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, options, body });
    const result = reply({
      Code: "Ok",
      PhoneNumber: body.PhoneNumberSet[0],
      SerialNo: randomUUID(),
      SessionContext: body.SessionContext,
    });
    return Response.json({ Response: result });
  });
  const random = () => randomBytes(26).toString("hex");
  Object.assign(process.env, {
    MOBILE_SMS_PROVIDER: "tencentcloud",
    MOBILE_SMS_SECRET_ID: random(),
    MOBILE_SMS_SECRET_KEY: random(),
    MOBILE_SMS_SESSION_TOKEN: random(),
    MOBILE_SMS_REGION: "ap-guangzhou",
    MOBILE_SMS_APP_ID: "1400000001",
    MOBILE_SMS_CN_SIGN: "隔离测试",
    MOBILE_SMS_CN_LOGIN_TEMPLATE_ID: "101",
    MOBILE_SMS_CN_FIRST_LOGIN_TEMPLATE_ID: "102",
    MOBILE_SMS_INTL_LOGIN_TEMPLATE_ID: "201",
    MOBILE_SMS_INTL_CHANGE_CURRENT_TEMPLATE_ID: "202",
    MOBILE_SMS_INTL_CHANGE_NEW_TEMPLATE_ID: "203",
    MOBILE_SMS_INTL_LINK_TEMPLATE_ID: "206",
    MOBILE_SMS_INTL_UNLINK_TEMPLATE_ID: "204",
    MOBILE_SMS_INTL_MERGE_TEMPLATE_ID: "205",
  });
  return {
    calls,
    respond: (fn) => {
      reply = fn;
    },
  };
}
const sample = () => ({
  id: randomUUID(),
  phone: input("70").phone,
  code: "000000",
  purpose: "login",
});
test("no provider, unknown purpose, invalid phone, missing domestic signature or missing regional template cannot reach transport", async (t) => {
  const { calls } = configure(t);
  const item = sample();
  for (const change of [
    { purpose: "other" },
    { phone: "+9990" },
    { code: "1" },
    { id: "bad" },
  ])
    await assert.rejects(service.send({ ...item, ...change }), {
      code: "PROVIDER_UNAVAILABLE",
    });
  delete process.env.MOBILE_SMS_INTL_LOGIN_TEMPLATE_ID;
  await assert.rejects(service.send(item), { code: "PROVIDER_UNAVAILABLE" });
  delete process.env.MOBILE_SMS_CN_SIGN;
  await assert.rejects(service.send({ ...item, phone: "+8613900000000" }), {
    code: "PROVIDER_UNAVAILABLE",
  });
  delete process.env.MOBILE_SMS_PROVIDER;
  await assert.rejects(service.send({ ...item, purpose: "unlink" }), {
    code: "PROVIDER_UNAVAILABLE",
  });
  assert.equal(calls.length, 0);
});
test("official TC3 request uses one recipient, isolated region templates and an opaque receipt context for every purpose", async (t) => {
  const { calls } = configure(t);
  const cases = [
    ["login", "+8613900000000", "101"],
    ["first_login", "+8613900000000", "102"],
    ["login", "+85261234567", "201"],
    ["change_current", "+85361234567", "202"],
    ["change_new", "+886912345678", "203"],
    ["link", input("71").phone, "206"],
    ["unlink", input("71").phone, "204"],
    ["merge", input("72").phone, "205"],
  ];
  for (const [purpose, phone, template] of cases) {
    const item = { ...sample(), phone, purpose };
    await service.send(item);
    const { url, options, body } = calls.at(-1);
    assert.equal(url, "https://sms.tencentcloudapi.com/");
    assert.equal(options.method, "POST");
    assert.equal(options.timeout, 8000);
    assert.equal(options.headers["X-TC-Action"], "SendSms");
    assert.equal(options.headers["X-TC-Version"], "2021-01-11");
    assert.equal(options.headers["X-TC-Region"], "ap-guangzhou");
    assert(
      options.headers["X-TC-Token"] === process.env.MOBILE_SMS_SESSION_TOKEN,
    );
    assert(
      /^TC3-HMAC-SHA256 Credential=.*\/sms\/tc3_request, SignedHeaders=.*Signature=[0-9a-f]{64}$/.test(
        options.headers.Authorization,
      ),
    );
    assert.equal(body.TemplateId, template);
    assert.equal(
      body.SignName,
      phone.startsWith("+86") ? "隔离测试" : undefined,
    );
    assert.equal(body.PhoneNumberSet.length, 1);
    assert(body.PhoneNumberSet[0] === phone);
    assert.equal(body.SessionContext, item.id);
    assert(
      body.TemplateParamSet.length === 1 &&
        body.TemplateParamSet[0] === item.code,
    );
  }
  assert.equal(calls.length, cases.length);
});
test("misdirected, failed, ambiguous or timed-out receipts remain unusable in PostgreSQL, never retried or echoed", async (t) => {
  const { calls, respond } = configure(t);
  let index = 0;
  const sensitive = randomBytes(32).toString("hex");
  for (const answer of [
    (s) => [
      {
        ...s,
        Code: "FailedOperation.TemplateIncorrectOrUnapproved",
        Message: sensitive,
      },
    ],
    (s) => [{ ...s, PhoneNumber: input("99").phone }],
    (s) => [{ ...s, SessionContext: randomUUID() }],
    (s) => [{ ...s, SerialNo: "" }],
    (s) => [s, s],
    () => [],
    () => {
      throw Error(sensitive);
    },
  ]) {
    respond((status) => ({
      RequestId: randomUUID(),
      SendStatusSet: answer(status),
    }));
    const data = input(String(73 + index));
    const key = randomUUID();
    await assert.rejects(
      api.sendPhoneCode(data, key),
      (error) =>
        error.code === "PROVIDER_UNAVAILABLE" &&
        error.status === 503 &&
        !error.stack.includes(sensitive) &&
        !error.message.includes(data.phone),
    );
    await assert.rejects(api.sendPhoneCode(data, key), {
      code: "IDEMPOTENCY_REPLAY",
    });
    const { body } = calls[index++];
    await assert.rejects(
      verify({
        ...data,
        challenge_id: body.SessionContext,
        otp: body.TemplateParamSet[0],
      }),
      { code: "OTP_EXPIRED" },
    );
    assert.equal(calls.length, index);
  }
  assert.equal(
    (
      await db.query(
        "SELECT 1 FROM mobile_login_challenges WHERE delivered_at IS NOT NULL",
      )
    ).rowCount,
    0,
  );
  assert.equal((await db.query("SELECT 1 FROM users")).rowCount, 0);
});
test("only a matching acceptance enables the actual phone login once; the SDK response exposes no OTP", async (t) => {
  const { calls } = configure(t);
  const data = input("86");
  const { data: result } = await api.sendPhoneCode(data, randomUUID());
  assert.deepEqual(Object.keys(result).sort(), ["challenge_id", "retry_after"]);
  const { body } = calls[0];
  assert.equal(body.SessionContext, result.challenge_id);
  const proof = {
    ...data,
    challenge_id: result.challenge_id,
    otp: body.TemplateParamSet[0],
  };
  const { data: auth } = await verify(proof);
  assert.equal(auth.user.channel, "ios");
  await assert.rejects(verify(proof), { code: "OTP_EXPIRED" });
  await advance();
  assert.equal(calls.length, 1);
});

test("real Nest commands select their own template and never send the requester's choice of purpose", async (t) => {
  const { calls } = configure(t);
  function code(result, template) {
    const { body } = calls.at(-1);
    assert.equal(body.TemplateId, template);
    assert.equal(result.data.challenge_id, body.SessionContext);
    return { challenge_id: body.SessionContext, otp: body.TemplateParamSet[0] };
  }
  async function login(number) {
    const data = input(number);
    const proof = code(await api.sendPhoneCode(data, randomUUID()), "201");
    return (await verify({ ...data, ...proof })).data;
  }
  const first = await login("87");
  await login("88");
  const owner = asUser(first.access_token);
  await advance();
  const phone = input("88").phone;
  const current = code(
    await owner.startPhoneChange({ target: "current" }, randomUUID()),
    "202",
  );
  const next = code(
    await owner.startPhoneChange({ target: "new", phone }, randomUUID()),
    "203",
  );
  let conflictId;
  await assert.rejects(
    owner.completePhoneChange({ current, next, phone }, randomUUID()),
    (e) => {
      conflictId = e.requestId;
      return e.code === "IDENTITY_CONFLICT";
    },
  );
  await advance();
  const proof = code(
    await owner.startConflict(conflictId, randomUUID()),
    "205",
  );
  assert.equal(
    (await owner.verifyConflict(conflictId, proof, randomUUID())).data.state,
    "verified",
  );
  const { getVault } = await import("../../apps/api/dist/auth-common.js");
  const cred = getVault().seal("qq_subject", randomUUID());
  await db.query(
    "INSERT INTO user_identity_credentials(user_id,provider,subject_hash,encrypted_subject,verified_at) VALUES($1,'qq_subject',$2,$3,now())",
    [first.user.id, cred.hash, cred.encrypted],
  );
  const unlink = code(await owner.startUnlink("qq", randomUUID()), "204");
  assert.equal(
    (await owner.unlink("qq", unlink, randomUUID())).data.provider,
    "qq",
  );
  assert.equal(calls.length, 6);
  assert.deepEqual(
    calls.map(({ body }) => body.TemplateId),
    ["201", "201", "202", "203", "205", "204"],
  );
  assert.equal(
    (await db.query("SELECT 1 FROM user_merge_records")).rowCount,
    0,
  );
});
