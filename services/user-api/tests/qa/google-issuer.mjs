import assert from "node:assert/strict";
import { randomUUID, generateKeyPairSync, sign } from "node:crypto";
const audience = "1100-web.apps.googleusercontent.com";
const android = "1100-android.apps.googleusercontent.com";
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const kid = randomUUID();
function signed(sub, nonce, override = {}, key = privateKey) {
  const now = Math.floor(Date.now() / 1000);
  const data = [
    { alg: "RS256", kid },
    {
      iss: "https://accounts.google.com",
      aud: audience,
      azp: android,
      nonce,
      sub,
      iat: now,
      exp: now + 120,
      email: "shared@example.invalid",
      ...override,
    },
  ]
    .map((x) => Buffer.from(JSON.stringify(x)).toString("base64url"))
    .join(".");
  return (
    data + "." + sign("sha256", Buffer.from(data), key).toString("base64url")
  );
}
function isolated(t) {
  Object.assign(process.env, {
    MOBILE_GOOGLE_ENABLED: "true",
    MOBILE_GOOGLE_WEB_CLIENT_ID: audience,
    MOBILE_GOOGLE_ANDROID_CLIENT_ID: android,
    MOBILE_APPLE_ENABLED: "true",
    MOBILE_APPLE_CLIENT_ID: "com.example.qa",
    MOBILE_APPLE_CLIENT_SECRET: randomUUID(),
  });
  const local = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const endpoint = new URL(url);
    if (endpoint.hostname === "127.0.0.1") return local(url, options);
    assert.equal(endpoint.href, "https://www.googleapis.com/oauth2/v3/certs");
    return Response.json({
      keys: [
        {
          ...publicKey.export({ format: "jwk" }),
          kid,
          use: "sig",
          alg: "RS256",
        },
      ],
    });
  });
}

export { audience, android, privateKey, signed, isolated };
