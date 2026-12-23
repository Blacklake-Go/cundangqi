import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  randomInt,
} from "node:crypto";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const prefixes = {
  wechat: "wx",
  ios: "apple",
  android: "android",
  web: "web",
} as const;
export type Channel = keyof typeof prefixes;
export type Provider =
  | "phone"
  | "wechat_openid"
  | "wechat_unionid"
  | "apple_subject"
  | "google_subject"
  | "qq_subject"
  | "qq_unionid"
  | "douyin_subject"
  | "bilibili_subject"
  | "x_subject"
  | "tiktok_subject"
  | "instagram_subject";
export function randomCode() {
  return Array.from(
    { length: 8 },
    () => alphabet[randomInt(alphabet.length)],
  ).join("");
}
export function channelCode(channel: Channel) {
  return prefixes[channel] + "_" + randomCode();
}
export function subjectVault(lookupKey: Buffer, encryptionKey: Buffer) {
  if (
    lookupKey.length !== 32 ||
    encryptionKey.length !== 32 ||
    lookupKey.equals(encryptionKey)
  )
    throw Error("Separate identity keys required");
  function canonical(provider: Provider, subject: string) {
    if (
      !subject ||
      subject !== subject.trim() ||
      subject.length > 512 ||
      (provider === "phone" && !/^\+[1-9]\d{1,14}$/.test(subject))
    )
      throw Error("Invalid subject");
    return createHmac("sha256", lookupKey)
      .update(provider + "\0" + subject)
      .digest();
  }
  return {
    hash: canonical,
    seal(provider: Provider, subject: string) {
      const hash = canonical(provider, subject);
      const nonce = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", encryptionKey, nonce);
      cipher.setAAD(hash);
      const data = Buffer.concat([
        cipher.update(subject, "utf8"),
        cipher.final(),
      ]);
      return {
        hash,
        encrypted: Buffer.concat([nonce, cipher.getAuthTag(), data]),
      };
    },
    open(hash: Buffer, encrypted: Buffer) {
      const decipher = createDecipheriv(
        "aes-256-gcm",
        encryptionKey,
        encrypted.subarray(0, 12),
      );
      decipher.setAAD(hash);
      decipher.setAuthTag(encrypted.subarray(12, 28));
      return Buffer.concat([
        decipher.update(encrypted.subarray(28)),
        decipher.final(),
      ]).toString("utf8");
    },
  };
}
