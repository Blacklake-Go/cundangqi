import { Injectable } from "@nestjs/common";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { GoogleCallback } from "@cundangqi/contracts";
import { Failure } from "./http";

const clientPattern = /^[0-9]+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/;
const invalid = () => new Failure(400, "OAUTH_INVALID", "Google 授权失败");

@Injectable()
export class GoogleProvider {
  readonly name = "google";
  readonly channel = "android";
  private readonly keys = createRemoteJWKSet(
    new URL("https://www.googleapis.com/oauth2/v3/certs"),
    { timeoutDuration: 5000 },
  );
  clientId() {
    const audience = process.env.MOBILE_GOOGLE_WEB_CLIENT_ID;
    const android = process.env.MOBILE_GOOGLE_ANDROID_CLIENT_ID;
    if (
      process.env.MOBILE_GOOGLE_ENABLED !== "true" ||
      !audience ||
      !android ||
      !clientPattern.test(audience) ||
      !clientPattern.test(android) ||
      audience === android
    )
      throw new Failure(503, "PROVIDER_UNAVAILABLE", "Google 登录暂不可用");
    return audience;
  }
  async verify(input: GoogleCallback, clientId: string) {
    if (this.clientId() !== clientId) throw invalid();
    try {
      const { payload } = await jwtVerify(input.identity_token, this.keys, {
        algorithms: ["RS256"],
        issuer: ["https://accounts.google.com", "accounts.google.com"],
        audience: clientId,
        requiredClaims: ["exp", "iat", "sub", "nonce", "azp"],
        maxTokenAge: 300,
      });
      if (
        payload.aud !== clientId ||
        payload.azp !== process.env.MOBILE_GOOGLE_ANDROID_CLIENT_ID ||
        payload.nonce !== input.nonce ||
        typeof payload.sub !== "string" ||
        !/^\S{1,255}$/.test(payload.sub)
      )
        throw invalid();
      return payload.sub;
    } catch {
      throw invalid();
    }
  }
}
