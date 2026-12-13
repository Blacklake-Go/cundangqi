import { randomBytes } from "node:crypto";
import { it, expect } from "vitest";
import { randomCode, channelCode, subjectVault } from "./index";
it("keeps channel and credential namespaces separate", () => {
  expect(randomCode()).toMatch(/^[A-Z0-9]{8}$/);
  expect(channelCode("wechat")).toMatch(/^wx_[A-Z0-9]{8}$/);
  expect(channelCode("ios")).toMatch(/^apple_[A-Z0-9]{8}$/);
  expect(channelCode("android")).toMatch(/^android_[A-Z0-9]{8}$/);
  expect(channelCode("web")).toMatch(/^web_[A-Z0-9]{8}$/);
});
it("uses independent keys, deterministic lookup and authenticated randomized encryption", () => {
  const key = randomBytes(32);
  expect(() => subjectVault(key, key)).toThrow();
  const vault = subjectVault(key, randomBytes(32));
  expect(() => vault.hash("phone", "123abc")).toThrow();
  const number = "+12025550123";
  const one = vault.seal("phone", number),
    two = vault.seal("phone", number);
  expect(one.hash.equals(two.hash)).toBe(true);
  expect(one.encrypted.equals(two.encrypted)).toBe(false);
  expect(vault.open(one.hash, one.encrypted)).toBe(number);
  expect(() =>
    vault.open(vault.hash("wechat_openid", number), one.encrypted),
  ).toThrow();
  one.encrypted[28] ^= 1;
  expect(() => vault.open(one.hash, one.encrypted)).toThrow();
});
