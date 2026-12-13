import { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import pg from "pg";
import { cluster } from "../../scripts/database.mjs";
import { client } from "../../packages/api-client/dist/client.js";
import { createApp } from "../../apps/api/dist/main.js";
import { SmsDelivery } from "../../apps/api/dist/sms-delivery.js";

let db, app, server, api, asUser;
const deliveries = new Map();
const consent = { terms: randomUUID(), privacy: randomUUID(), agreed: true };
const input = (suffix, channel = "ios") => ({
  consent,
  phone: "+120255501" + suffix,
  channel,
  installation_id: randomUUID(),
});
const key = () => randomBytes(32).toString("hex");
export function setupMobile({ sms = false } = {}) {
  before(async () => {
    delete process.env.MOBILE_SMS_PROVIDER;
    server = await cluster();
    Object.assign(process.env, {
      DATABASE_URL: server.url,
      IDENTITY_LOOKUP_KEY: key(),
      IDENTITY_ENCRYPTION_KEY: key(),
      MOBILE_OTP_KEY: key(),
    });
    db = new pg.Client({ connectionString: server.url });
    await db.connect();
    await db.query(
      `INSERT INTO legal_documents(id,kind,version,content,effective_at) VALUES
 ($1,'terms','1','test terms',now()),($2,'privacy','1','test privacy',now())`,
      [consent.terms, consent.privacy],
    );
    app = await createApp();
    await app.listen(0, "127.0.0.1");
    const url = await app.getUrl();
    asUser = (token) =>
      client(
        async ({ path, method, headers, body }) => {
          const res = await fetch(url + path, {
            method,
            headers: { ...headers, "content-type": "application/json" },
            body: JSON.stringify(body),
          });
          return { status: res.status, body: await res.json() };
        },
        () => token,
      );
    api = asUser(null);
    if (sms) interceptSMS();
  });
  after(async () => {
    try {
      await db?.end();
      await app?.close();
    } finally {
      await server?.stop();
    }
  });
}
async function ticket(data) {
  const {
    data: { challenge_id },
  } = await api.sendPhoneCode(data, randomUUID());
  const otp = deliveries.get(challenge_id);
  assert.match(otp, /^\d{6}$/);
  return { ...data, challenge_id, otp };
}
const verify = (body) => api.verifyPhone(body, randomUUID());
async function challenge(owner, phone) {
  const {
    data: { challenge_id },
  } = await owner.startPhoneChange(
    phone ? { target: "new", phone } : { target: "current" },
    randomUUID(),
  );
  return { challenge_id, otp: deliveries.get(challenge_id) };
}
async function advance() {
  await db.query(
    "UPDATE mobile_login_challenges SET issued_at=issued_at-interval '61 seconds'",
  );
}
export function interceptSMS() {
  app.get(SmsDelivery).send = async ({ id, code }) => {
    deliveries.set(id, code);
  };
}
export {
  app,
  api,
  asUser,
  consent,
  db,
  deliveries,
  input,
  ticket,
  verify,
  challenge,
  advance,
};
