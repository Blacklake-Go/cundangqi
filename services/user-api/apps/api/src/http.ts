import {
  Catch,
  HttpException,
  type ArgumentsHost,
  type ExceptionFilter,
} from "@nestjs/common";
import type { Request, Response } from "express";
export type ApiRequest = Request & { request_id: string };
export class Failure extends HttpException {
  constructor(
    status: number,
    readonly code: string,
    message: string,
  ) {
    super(message, status);
  }
}
@Catch()
export class FailClosed implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const id = http.getRequest<ApiRequest>().request_id;
    if (
      error instanceof Error &&
      "constraint" in error &&
      error.constraint === "finance_schedule_immutable"
    ) {
      error = new Failure(
        409,
        "FINANCIAL_HISTORY",
        "该档期已有账务记录，请通过调整流程更正",
      );
    }
    const status = error instanceof HttpException ? error.getStatus() : 500;
    const failure =
      error instanceof Failure
        ? error
        : status === 404
          ? new Failure(404, "RESOURCE_NOT_FOUND", "未找到该资源")
          : status === 400
            ? new Failure(400, "VALIDATION_ERROR", "请检查输入")
            : new Failure(status, "INTERNAL_ERROR", "请求失败");
    if (status >= 500) console.error("request failed", id, failure.code);
    http
      .getResponse<Response>()
      .status(failure.getStatus())
      .json({
        request_id: id,
        error: { code: failure.code, message: failure.message },
      });
  }
}
