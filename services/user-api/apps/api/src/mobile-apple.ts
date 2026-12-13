import { Body, Controller, HttpCode, Inject, Post, Req } from "@nestjs/common";
import {
  appleSend,
  appleConfirm,
  appleStart,
  appleCallback,
} from "@cundangqi/contracts";
import { type ApiRequest } from "./http";
import { validated } from "./auth-common";
import { AppleProvider } from "./apple-provider";
import { MobileOAuth } from "./mobile-oauth";

@Controller("client/auth/oauth/apple")
export class MobileAppleController {
  constructor(
    @Inject(MobileOAuth) private readonly oauth: MobileOAuth,
    @Inject(AppleProvider) private readonly provider: AppleProvider,
  ) {}
  @Post("start")
  @HttpCode(200)
  start(@Req() req: ApiRequest, @Body() body: unknown) {
    return this.oauth.start(req, this.provider, validated(appleStart, body));
  }
  @Post("callback")
  @HttpCode(200)
  callback(@Req() req: ApiRequest, @Body() body: unknown) {
    return this.oauth.callback(
      req,
      this.provider,
      validated(appleCallback, body),
    );
  }
  @Post("confirm/send-code")
  @HttpCode(200)
  send(@Req() req: ApiRequest, @Body() body: unknown) {
    return this.oauth.send(req, this.provider, validated(appleSend, body));
  }
  @Post("confirm")
  @HttpCode(200)
  confirm(@Req() req: ApiRequest, @Body() body: unknown) {
    return this.oauth.confirm(
      req,
      this.provider,
      validated(appleConfirm, body),
    );
  }
}
