import { test } from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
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
const volcengineSdk = createRequire(requireApi.resolve("@volcengine/openapi"));
const axiosModule = volcengineSdk("axios");
const axios = axiosModule.default ?? axiosModule;
const volcengineDebug = volcengineSdk("debug");
const service = new SmsDelivery();
let volcengineSdkLoaded = false;
function configure(t) {
  const deny = t.mock.method(https, "request", () => {
    throw Error("External traffic not allowed");
  });
  t.after(() => assert.equal(deny.mock.callCount(), 0));
  const originalFetch = globalThis.fetch;
  let externalFetchAttempts = 0;
  t.mock.method(globalThis, "fetch", (input, init) => {
    const target = new URL(
      input instanceof Request ? input.url : String(input),
    );
    if (!new Set(["localhost", "127.0.0.1", "::1"]).has(target.hostname)) {
      externalFetchAttempts++;
      throw Error("External traffic not allowed");
    }
    return originalFetch(input, init);
  });
  t.after(() => assert.equal(externalFetchAttempts, 0));
  const oldDebugSave = volcengineDebug.save;
  volcengineDebug.save = () => {};
  const oldDebugPatterns = volcengineDebug.disable();
  const oldDebugLog = volcengineDebug.log;
  const debugOutput = [];
  volcengineDebug.log = (...args) => debugOutput.push(args.join(" "));
  if (!volcengineSdkLoaded) {
    volcengineDebug.enable("@volcengine/openapi:*");
  }
  let configReadAttempts = 0;
  let configReadStack = "";
  const existsSync = fs.existsSync;
  const readFileSync = fs.readFileSync;
  const isVolcConfig = (path) =>
    /(?:^|[/\\])\.volc[/\\]config$/.test(String(path));
  t.mock.method(fs, "existsSync", (path) => {
    if (isVolcConfig(path)) return false;
    return existsSync(path);
  });
  t.mock.method(fs, "readFileSync", (path, ...args) => {
    if (isVolcConfig(path)) {
      configReadAttempts++;
      configReadStack =
        new Error().stack?.split("\n").slice(1, 6).join("\n") ?? "";
      throw Error("Volcengine credential files are not available to tests");
    }
    return readFileSync(path, ...args);
  });
  t.after(() => {
    volcengineDebug.disable();
    volcengineDebug.log = oldDebugLog;
    volcengineDebug.enable(oldDebugPatterns);
    volcengineDebug.save = oldDebugSave;
    assert.equal(debugOutput.length, 0);
    assert.equal(configReadAttempts, 0, configReadStack);
  });
  for (const key of Object.keys(process.env))
    if (key.startsWith("MOBILE_SMS_")) delete process.env[key];
  const originalAdapter = axios.defaults.adapter;
  const calls = [];
  let reply = () => ({
    ResponseMetadata: {
      RequestId: randomUUID(),
      Action: "SendSms",
      Version: "2020-01-01",
      Service: "volcSMS",
      Region: "cn-north-1",
    },
    Result: { MessageID: [randomUUID()] },
  });
  axios.defaults.adapter = async (config) => {
    const body =
      typeof config.data === "string" ? JSON.parse(config.data) : config.data;
    calls.push({ config, body });
    return {
      data: reply(body),
      status: 200,
      statusText: "OK",
      headers: {},
      config,
      request: {},
    };
  };
  t.after(() => {
    axios.defaults.adapter = originalAdapter;
  });
  const random = () => randomBytes(26).toString("hex");
  Object.assign(process.env, {
    MOBILE_SMS_PROVIDER: "volcengine",
    MOBILE_SMS_VOLCENGINE_ACCESS_KEY_ID: random(),
    MOBILE_SMS_VOLCENGINE_SECRET_ACCESS_KEY: random(),
    MOBILE_SMS_VOLCENGINE_SESSION_TOKEN: random(),
    MOBILE_SMS_VOLCENGINE_SMS_ACCOUNT: "A123456789",
    MOBILE_SMS_VOLCENGINE_TEMPLATE_CODE_KEY: "code",
    MOBILE_SMS_VOLCENGINE_CN_SIGN: "隔离测试",
    MOBILE_SMS_VOLCENGINE_INTL_SIGN: "Test",
    MOBILE_SMS_VOLCENGINE_CN_LOGIN_TEMPLATE_ID: "ST_CN_LOGIN",
    MOBILE_SMS_VOLCENGINE_CN_FIRST_LOGIN_TEMPLATE_ID: "ST_CN_FIRST_LOGIN",
    MOBILE_SMS_VOLCENGINE_CN_CHANGE_CURRENT_TEMPLATE_ID: "ST_CN_CHANGE_CURRENT",
    MOBILE_SMS_VOLCENGINE_CN_CHANGE_NEW_TEMPLATE_ID: "ST_CN_CHANGE_NEW",
    MOBILE_SMS_VOLCENGINE_CN_LINK_TEMPLATE_ID: "ST_CN_LINK",
    MOBILE_SMS_VOLCENGINE_CN_UNLINK_TEMPLATE_ID: "ST_CN_UNLINK",
    MOBILE_SMS_VOLCENGINE_CN_MERGE_TEMPLATE_ID: "ST_CN_MERGE",
    MOBILE_SMS_VOLCENGINE_INTL_LOGIN_TEMPLATE_ID: "ST_INTL_LOGIN",
    MOBILE_SMS_VOLCENGINE_INTL_FIRST_LOGIN_TEMPLATE_ID: "ST_INTL_FIRST_LOGIN",
    MOBILE_SMS_VOLCENGINE_INTL_CHANGE_CURRENT_TEMPLATE_ID:
      "ST_INTL_CHANGE_CURRENT",
    MOBILE_SMS_VOLCENGINE_INTL_CHANGE_NEW_TEMPLATE_ID: "ST_INTL_CHANGE_NEW",
    MOBILE_SMS_VOLCENGINE_INTL_LINK_TEMPLATE_ID: "ST_INTL_LINK",
    MOBILE_SMS_VOLCENGINE_INTL_UNLINK_TEMPLATE_ID: "ST_INTL_UNLINK",
    MOBILE_SMS_VOLCENGINE_INTL_MERGE_TEMPLATE_ID: "ST_INTL_MERGE",
  });
  return {
    calls,
    markSdkLoaded: () => {
      volcengineSdkLoaded = true;
    },
    respond: (fn) => {
      reply = fn;
    },
  };
}
function header(config, name) {
  const key = Object.keys(config.headers).find(
    (value) => value.toLowerCase() === name.toLowerCase(),
  );
  return config.headers[key];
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
  delete process.env.MOBILE_SMS_VOLCENGINE_TEMPLATE_CODE_KEY;
  await assert.rejects(service.send({ ...item, phone: "+8613900000000" }), {
    code: "PROVIDER_UNAVAILABLE",
  });
  process.env.MOBILE_SMS_VOLCENGINE_TEMPLATE_CODE_KEY = "code";
  delete process.env.MOBILE_SMS_VOLCENGINE_INTL_LOGIN_TEMPLATE_ID;
  await assert.rejects(service.send(item), { code: "PROVIDER_UNAVAILABLE" });
  delete process.env.MOBILE_SMS_VOLCENGINE_CN_SIGN;
  await assert.rejects(service.send({ ...item, phone: "+8613900000000" }), {
    code: "PROVIDER_UNAVAILABLE",
  });
  delete process.env.MOBILE_SMS_PROVIDER;
  await assert.rejects(service.send({ ...item, purpose: "unlink" }), {
    code: "PROVIDER_UNAVAILABLE",
  });
  assert.equal(calls.length, 0);
});
test("official Volcengine SendSms signs one OTP for every purpose and region", async (t) => {
  const { calls, markSdkLoaded } = configure(t);
  const cases = [
    ["login", "+8613900000000", "ST_CN_LOGIN", "隔离测试"],
    ["first_login", "+8613900000000", "ST_CN_FIRST_LOGIN", "隔离测试"],
    ["change_current", "+8613900000000", "ST_CN_CHANGE_CURRENT", "隔离测试"],
    ["change_new", "+8613900000000", "ST_CN_CHANGE_NEW", "隔离测试"],
    ["link", "+8613900000000", "ST_CN_LINK", "隔离测试"],
    ["unlink", "+8613900000000", "ST_CN_UNLINK", "隔离测试"],
    ["merge", "+8613900000000", "ST_CN_MERGE", "隔离测试"],
    ["login", "+85261234567", "ST_INTL_LOGIN", "Test"],
    ["first_login", "+85261234567", "ST_INTL_FIRST_LOGIN", "Test"],
    ["change_current", "+85361234567", "ST_INTL_CHANGE_CURRENT", "Test"],
    ["change_new", "+886912345678", "ST_INTL_CHANGE_NEW", "Test"],
    ["link", input("71").phone, "ST_INTL_LINK", "Test"],
    ["unlink", input("71").phone, "ST_INTL_UNLINK", "Test"],
    ["merge", input("72").phone, "ST_INTL_MERGE", "Test"],
  ];
  for (const [purpose, phone, template, sign] of cases) {
    const item = { ...sample(), phone, purpose };
    await service.send(item);
    markSdkLoaded();
    const { config, body } = calls.at(-1);
    const url = new URL(config.url);
    assert.equal(url.origin, "https://sms.volcengineapi.com");
    assert.equal(url.searchParams.get("Action"), "SendSms");
    assert.equal(url.searchParams.get("Version"), "2020-01-01");
    assert.equal(config.method, "post");
    assert.equal(config.timeout, 8000);
    assert.equal(
      header(config, "Content-Type"),
      "application/json; charset=utf-8",
    );
    assert.equal(
      header(config, "X-Security-Token"),
      process.env.MOBILE_SMS_VOLCENGINE_SESSION_TOKEN,
    );
    assert.match(
      header(config, "Authorization"),
      /^HMAC-SHA256 Credential=.*\/cn-north-1\/volcSMS\/request, SignedHeaders=.*Signature=[a-f0-9]{64}$/,
    );
    assert(
      header(config, "Authorization").includes(
        `Credential=${process.env.MOBILE_SMS_VOLCENGINE_ACCESS_KEY_ID}/`,
      ),
    );
    assert.equal(body.SmsAccount, "A123456789");
    assert.equal(body.Sign, sign);
    assert.equal(body.TemplateID, template);
    assert.deepEqual(JSON.parse(body.TemplateParam), { code: item.code });
    assert.equal(body.PhoneNumbers, phone);
    assert.equal(body.Tag, item.id);
    assert.equal(body.UserExtCode, undefined);
  }
  assert.equal(calls.length, cases.length);
});
test("Volcengine rejects API errors, missing or ambiguous message IDs and network failures without retry, keeping challenges unusable", async (t) => {
  const { calls, respond } = configure(t);
  let index = 0;
  const sensitive = randomBytes(32).toString("hex");
  const success = () => ({
    ResponseMetadata: { RequestId: randomUUID() },
    Result: { MessageID: [randomUUID()] },
  });
  for (const answer of [
    () => ({
      ...success(),
      ResponseMetadata: {
        ...success().ResponseMetadata,
        Error: { Code: "RE:0004", Message: sensitive },
      },
    }),
    () => ({ ResponseMetadata: { RequestId: randomUUID() }, Result: {} }),
    () => ({
      ResponseMetadata: { RequestId: randomUUID() },
      Result: { MessageID: [randomUUID(), randomUUID()] },
    }),
    () => {
      throw Error(sensitive);
    },
  ]) {
    respond(answer);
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
        challenge_id: body.Tag,
        otp: JSON.parse(body.TemplateParam).code,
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
  assert.equal(body.Tag, result.challenge_id);
  const proof = {
    ...data,
    challenge_id: result.challenge_id,
    otp: JSON.parse(body.TemplateParam).code,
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
    assert.equal(body.TemplateID, template);
    assert.equal(result.data.challenge_id, body.Tag);
    return { challenge_id: body.Tag, otp: JSON.parse(body.TemplateParam).code };
  }
  async function login(number) {
    const data = input(number);
    const proof = code(
      await api.sendPhoneCode(data, randomUUID()),
      "ST_INTL_LOGIN",
    );
    return (await verify({ ...data, ...proof })).data;
  }
  const first = await login("87");
  await login("88");
  const owner = asUser(first.access_token);
  await advance();
  const phone = input("88").phone;
  const current = code(
    await owner.startPhoneChange({ target: "current" }, randomUUID()),
    "ST_INTL_CHANGE_CURRENT",
  );
  const next = code(
    await owner.startPhoneChange({ target: "new", phone }, randomUUID()),
    "ST_INTL_CHANGE_NEW",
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
    "ST_INTL_MERGE",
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
  const unlink = code(
    await owner.startUnlink("qq", randomUUID()),
    "ST_INTL_UNLINK",
  );
  assert.equal(
    (await owner.unlink("qq", unlink, randomUUID())).data.provider,
    "qq",
  );
  assert.equal(calls.length, 6);
  assert.deepEqual(
    calls.map(({ body }) => body.TemplateID),
    [
      "ST_INTL_LOGIN",
      "ST_INTL_LOGIN",
      "ST_INTL_CHANGE_CURRENT",
      "ST_INTL_CHANGE_NEW",
      "ST_INTL_MERGE",
      "ST_INTL_UNLINK",
    ],
  );
  assert.equal(
    (await db.query("SELECT 1 FROM user_merge_records")).rowCount,
    0,
  );
});
test("Admin runtime SMS config overrides env, honors off-switch, and reports public status", async (t) => {
  const { calls } = configure(t);
  const prevUrl = process.env.ADMIN_SOCIAL_AUTH_INTERNAL_URL;
  const prevToken = process.env.SOCIAL_AUTH_INTERNAL_TOKEN;
  const internalToken = randomBytes(16).toString("hex");
  const runtimeAk = "AKLT" + randomBytes(10).toString("hex");
  const runtimeSk = randomBytes(16).toString("hex");
  const runtimeUrl = "http://127.0.0.1:59999";
  let runtimePayload = {
    source: "database",
    enabled: false,
    provider: null,
    regions: [],
    config: null,
  };
  const statusCallbacks = [];
  const origFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const href = url instanceof Request ? url.url : String(url);
    if (href === `${runtimeUrl}/api/v1/internal/sms/runtime`) {
      assert.equal(init?.headers?.["X-Internal-Token"], internalToken);
      return Response.json(runtimePayload);
    }
    if (href === `${runtimeUrl}/api/v1/internal/sms/status`) {
      statusCallbacks.push(JSON.parse(String(init?.body ?? "{}")));
      return Response.json({ ok: true });
    }
    return origFetch(url, init);
  });
  process.env.ADMIN_SOCIAL_AUTH_INTERNAL_URL = runtimeUrl;
  process.env.SOCIAL_AUTH_INTERNAL_TOKEN = internalToken;
  t.after(() => {
    if (prevUrl === undefined) delete process.env.ADMIN_SOCIAL_AUTH_INTERNAL_URL;
    else process.env.ADMIN_SOCIAL_AUTH_INTERNAL_URL = prevUrl;
    if (prevToken === undefined) delete process.env.SOCIAL_AUTH_INTERNAL_TOKEN;
    else process.env.SOCIAL_AUTH_INTERNAL_TOKEN = prevToken;
  });

  // When Admin disables SMS, even valid env vars must NOT be used.
  const disabledClient = new SmsDelivery();
  assert.deepEqual(await disabledClient.getPublicStatus(), {
    enabled: false,
    provider: null,
    regions: [],
  });
  await assert.rejects(
    disabledClient.send({ ...sample(), phone: "+8613900001234" }),
    { code: "PROVIDER_UNAVAILABLE" },
  );
  assert.equal(calls.length, 0);

  // When Admin enables domestic +86, client automatically enables and sends using Admin creds.
  runtimePayload = {
    source: "database",
    enabled: true,
    provider: "volcengine",
    regions: ["+86"],
    config: {
      accessKeyId: runtimeAk,
      secretKey: runtimeSk,
      sessionToken: null,
      account: "89741847",
      codeKey: "code",
      cn: {
        sign: "青杉文媛",
        templates: { login: "S1T_RUNTIME_CN" },
      },
      intl: { sign: null, templates: {} },
    },
  };
  const enabledClient = new SmsDelivery();
  assert.deepEqual(await enabledClient.getPublicStatus(), {
    enabled: true,
    provider: "volcengine",
    regions: ["+86"],
  });
  await enabledClient.send({ ...sample(), phone: "+8613900001234" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.SmsAccount, "89741847");
  assert.equal(calls[0].body.Sign, "青杉文媛");
  assert.equal(calls[0].body.TemplateID, "S1T_RUNTIME_CN");
  assert.equal(
    calls[0].config.headers.Authorization.includes(`Credential=${runtimeAk}/`),
    true,
  );
  await assert.rejects(
    enabledClient.send({ ...sample(), phone: "+85261234567" }),
    { code: "PROVIDER_UNAVAILABLE" },
  );
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(statusCallbacks[0]?.ok, true);
});
