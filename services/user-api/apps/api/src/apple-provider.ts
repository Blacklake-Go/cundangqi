import { Injectable } from "@nestjs/common";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { AppleCallback } from "@cundangqi/contracts";
import { digest } from "./auth-common";
import { Failure } from "./http";

const issuer = "https://appleid.apple.com";
const unavailable = () =>
  new Failure(503, "PROVIDER_UNAVAILABLE", "Apple 登录暂不可用");
const rejected = () => new Failure(400, "OAUTH_INVALID", "Apple 授权失败");

@Injectable()
export class AppleProvider {
  readonly name = "apple";
  readonly channel = "ios";
  private readonly keyset = createRemoteJWKSet(new URL("/auth/keys", issuer), {
    timeoutDuration: 5000,
  });
  clientId() {
    const id = process.env.MOBILE_APPLE_CLIENT_ID;
    if (
      process.env.MOBILE_APPLE_ENABLED !== "true" ||
      !id ||
      !/^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/.test(id) ||
      !process.env.MOBILE_APPLE_CLIENT_SECRET
    )
      throw unavailable();
    return id;
  }
  async verify(input: AppleCallback, clientId: string) {
    if (this.clientId() !== clientId) throw rejected();
    const verifyId = async (jwt: string) => {
      const { payload } = await jwtVerify(jwt, this.keyset, {
        algorithms: ["RS256"],
        issuer,
        audience: clientId,
        requiredClaims: ["iat", "exp", "sub", "nonce"],
        maxTokenAge: 300,
      });
      if (
        payload.aud !== clientId ||
        payload.nonce !== input.nonce ||
        typeof payload.sub !== "string" ||
        !/^\S{1,512}$/.test(payload.sub)
      )
        throw rejected();
      return { sub: payload.sub, c_hash: payload.c_hash };
    };
    try {
      const identity = await verifyId(input.identity_token);
      if (
        identity.c_hash !== undefined &&
        identity.c_hash !==
          digest(input.authorization_code).subarray(0, 16).toString("base64url")
      )
        throw rejected();
      const response = await fetch(issuer + "/auth/token", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(8000),
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: process.env.MOBILE_APPLE_CLIENT_SECRET!,
          code: input.authorization_code,
          grant_type: "authorization_code",
        }),
      });
      if (!response.ok) throw rejected();
      const data = await response.json();
      if (typeof data?.id_token !== "string" || data.error) throw rejected();
      const exchanged = await verifyId(data.id_token);
      if (exchanged.sub !== identity.sub) throw rejected();
      // App sessions use only the server-verified subject, never email or Apple profile fields.
      return identity.sub;
    } catch {
      throw rejected();
    }
  }
}
