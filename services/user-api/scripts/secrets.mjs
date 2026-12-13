import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
const files = execFileSync(
  "git",
  ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
  { encoding: "utf8" },
).split("\0");
const sensitive =
  /(?:-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|postgres(?:ql)?:\/\/[^\s:$]+:[^\s$]+@|\b(?:sk-[a-zA-Z0-9_-]{30,}|gh[pousr]_[a-zA-Z0-9]{30,})|(?:api_key|password|secret|access_token)\s*[:=]\s*["'][^"'\s]{12,}["'])/i;
assert(sensitive.test(["postgres:", "//test:", "example", "@test"].join("")));
assert(!sensitive.test("process.env.DATABASE_URL"));
let n = 0;
for (const path of files) {
  if (
    !path ||
    !existsSync(path) ||
    /^(docs\/master|design-source)\/|\.(png|jpg|zip)$/.test(path)
  )
    continue;
  if (sensitive.test(readFileSync(path, "utf8")))
    throw Error("Potential secret: " + path);
  n++;
}
console.log("PASS text secret scan:", n, "files, original archives excluded");
