import { Body, Controller, HttpCode, Inject, Post, Req } from "@nestjs/common";
import {
  oauthSend,
  oauthConfirm,
  googleStart,
  googleCallback,
} from "@cundangqi/contracts";
import { type ApiRequest } from "./http";
import { validated } from "./auth-common";
import { GoogleProvider } from "./google-provider";
import { MobileOAuth } from "./mobile-oauth";

@Controller("client/auth/oauth/google")
export class MobileGoogleController {
  constructor(
    @Inject(MobileOAuth) private readonly oauth: MobileOAuth,
    @Inject(GoogleProvider) private readonly provider: GoogleProvider,
  ) {}
  @Post("start")
  @HttpCode(200)
  start(@Req() req: ApiRequest, @Body() body: unknown) {
    return this.oauth.start(req, this.provider, validated(googleStart, body));
  }
  @Post("callback")
  @HttpCode(200)
  callback(@Req() req: ApiRequest, @Body() body: unknown) {
    return this.oauth.callback(
      req,
      this.provider,
      validated(googleCallback, body),
    );
  }
  @Post("confirm/send-code")
  @HttpCode(200)
  send(@Req() req: ApiRequest, @Body() body: unknown) {
    return this.oauth.send(req, this.provider, validated(oauthSend, body));
  }
  @Post("confirm")
  @HttpCode(200)
  confirm(@Req() req: ApiRequest, @Body() body: unknown) {
    return this.oauth.confirm(
      req,
      this.provider,
      validated(oauthConfirm, body),
    );
  }
}
