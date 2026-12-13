import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const files = execFileSync(
  "git",
  ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
  { encoding: "utf8" },
).split("\0");

const sensitive =
  /(?:-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|postgres(?:ql)?:\/\/[^\s:$]+:[^\s$]+@|\b(?:sk-[a-zA-Z0-9_-]{30,}|gh[pousr]_[a-zA-Z0-9]{30,})|(?:api_key|password|secret|access_token)\s*[:=]\s*["'][^"'\s]{12,}["'])/i;

assert(sensitive.test(["postgres:", "//test:", "example", "@test"].join("")));
assert(!sensitive.test("process.env.DATABASE_URL"));

let scanned = 0;
for (const filePath of files) {
  if (
    !filePath ||
    !existsSync(filePath) ||
    /\.(png|jpg|jpeg|webp|gif|ico|zip|woff2?|ttf|pdf|mp4)$/i.test(filePath)
  ) {
    continue;
  }
  const content = readFileSync(filePath, "utf8");
  if (sensitive.test(content)) {
    throw new Error("Potential secret detected in: " + filePath);
  }
  scanned++;
}
console.log("PASS repository secret scan:", scanned, "files clean");
