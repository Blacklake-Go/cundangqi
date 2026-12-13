import { apiError } from "@cundangqi/contracts";
export interface Transport {
  (options: {
    path: string;
    method: "GET" | "POST" | "PATCH" | "DELETE";
    headers: Record<string, string>;
    body?: unknown;
  }): Promise<{ status: number; body: unknown }>;
}
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly requestId: string,
    message: string,
  ) {
    super(message);
  }
}
export async function request<T>(
  send: Transport,
  path: string,
  contract: { parse(body: unknown): T },
  headers: Record<string, string> = {},
  body?: unknown,
  method: "GET" | "PATCH" | "POST" | "DELETE" = body === undefined
    ? "GET"
    : "POST",
) {
  const result = await send({ method, path, headers, body });
  if (result.status !== 200) {
    const failure = apiError.parse(result.body);
    throw new ApiError(
      result.status,
      failure.error.code,
      failure.request_id,
      failure.error.message,
    );
  }
  return contract.parse(result.body);
}

export function queryString(filters: object) {
  const items = Object.entries(filters).filter(
    ([, v]) => v !== undefined && v !== null,
  );
  return items.length
    ? "?" +
        items
          .map(
            ([key, value]) =>
              encodeURIComponent(key) + "=" + encodeURIComponent(String(value)),
          )
          .join("&")
    : "";
}
export function resourceId(id: string) {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))
    throw new TypeError("Invalid resource ID");
  return id;
}
