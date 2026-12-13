import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { z } from "zod";
import { Failure } from "./http";

type ContactKind = "client" | "followup" | "draft" | "schedule";
const contactData = z.strictObject({
  contact: z.string().default(""),
  phone: z.string().default(""),
  wechat: z.string().default(""),
  email: z.string().default(""),
});
export type Contact = z.infer<typeof contactData>;
function key() {
  const value = process.env.CONTACT_ENCRYPTION_KEY;
  if (
    !value ||
    !/^[a-fA-F0-9]{64}$/.test(value) ||
    [process.env.IDENTITY_ENCRYPTION_KEY, process.env.IDENTITY_LOOKUP_KEY].some(
      (k) => k?.toLowerCase() === value.toLowerCase(),
    )
  ) {
    throw new Failure(503, "CONTACT_UNAVAILABLE", "联系信息服务未配置");
  }
  return Buffer.from(value, "hex");
}

function aad(userId: string, id: string, kind: ContactKind) {
  return Buffer.from([kind, userId.toLowerCase(), id.toLowerCase()].join("\0"));
}

export function sealContact(
  userId: string,
  id: string,
  kind: ContactKind,
  contact: Partial<Contact>,
): Buffer {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), nonce);
  cipher.setAAD(aad(userId, id, kind));
  const data = Buffer.concat([
    cipher.update(JSON.stringify(contactData.parse(contact)), "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([nonce, cipher.getAuthTag(), data]);
}

export function openContact(
  userId: string,
  id: string,
  kind: ContactKind,
  encrypted: Buffer | null,
): Contact {
  if (encrypted === null) return contactData.parse({});
  const encryptionKey = key();
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      encryptionKey,
      encrypted.subarray(0, 12),
    );
    decipher.setAAD(aad(userId, id, kind));
    decipher.setAuthTag(encrypted.subarray(12, 28));
    const bytes = Buffer.concat([
      decipher.update(encrypted.subarray(28)),
      decipher.final(),
    ]);
    return contactData.parse(JSON.parse(bytes.toString("utf8")));
  } catch {
    throw new Failure(503, "CONTACT_UNAVAILABLE", "联系信息读取失败");
  }
}
