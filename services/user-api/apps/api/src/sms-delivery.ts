import { Injectable } from "@nestjs/common";
import { sms } from "tencentcloud-sdk-nodejs-sms";
import { z } from "zod";
import { mobilePhoneInput } from "@cundangqi/contracts";
import { Failure } from "./http";

const challenge = z.strictObject({
  phone: mobilePhoneInput.shape.phone,
  id: z.uuid(),
  code: z.string().regex(/^\d{6}$/),
  purpose: z.enum([
    "login",
    "first_login",
    "change_current",
    "change_new",
    "link",
    "unlink",
    "merge",
  ]),
});
export type SmsChallenge = z.infer<typeof challenge>;

const opaque = z.string().regex(/^\S+$/).max(4096);
const numericId = z.string().regex(/^[1-9]\d*$/);
const config = z.strictObject({
  credential: z.strictObject({
    secretId: opaque,
    secretKey: opaque,
    token: opaque.optional(),
  }),
  region: z.string().regex(/^[a-z]+-[a-z]+(?:-[a-z0-9]+)*$/),
  appId: numericId,
  templateId: numericId,
  sign: z.string().trim().min(1).optional(),
});
const receipt = z.object({
  RequestId: opaque,
  SendStatusSet: z.tuple([
    z.object({
      Code: z.literal("Ok"),
      PhoneNumber: z.string(),
      SessionContext: z.string(),
      SerialNo: opaque,
    }),
  ]),
});
const unavailable = () =>
  new Failure(503, "PROVIDER_UNAVAILABLE", "短信服务暂不可用");

@Injectable()
export class SmsDelivery {
  async send(input: SmsChallenge): Promise<void> {
    if (process.env.MOBILE_SMS_PROVIDER !== "tencentcloud") throw unavailable();
    try {
      const { phone, code, id, purpose } = challenge.parse(input);
      const mainland = phone.startsWith("+86");
      const prefix = mainland ? "MOBILE_SMS_CN" : "MOBILE_SMS_INTL";
      const options = config.parse({
        credential: {
          secretId: process.env.MOBILE_SMS_SECRET_ID,
          secretKey: process.env.MOBILE_SMS_SECRET_KEY,
          token: process.env.MOBILE_SMS_SESSION_TOKEN || undefined,
        },
        region: process.env.MOBILE_SMS_REGION,
        appId: process.env.MOBILE_SMS_APP_ID,
        sign: process.env[prefix + "_SIGN"] || undefined,
        templateId:
          process.env[prefix + "_" + purpose.toUpperCase() + "_TEMPLATE_ID"],
      });
      if (mainland && !options.sign) throw unavailable();
      const client = new sms.v20210111.Client({
        credential: options.credential,
        region: options.region,
        profile: {
          signMethod: "TC3-HMAC-SHA256",
          httpProfile: { reqMethod: "POST", reqTimeout: 8 },
        },
      });
      const response = await client.SendSms({
        SmsSdkAppId: options.appId,
        PhoneNumberSet: [phone],
        TemplateId: options.templateId,
        TemplateParamSet: [code],
        SessionContext: id,
        ...(options.sign ? { SignName: options.sign } : {}),
      });
      const [status] = receipt.parse(response).SendStatusSet;
      if (status.PhoneNumber !== phone || status.SessionContext !== id)
        throw unavailable();
    } catch {
      // SDK errors and rejected payloads can contain the phone, OTP or signed headers.
      throw unavailable();
    }
  }
}
