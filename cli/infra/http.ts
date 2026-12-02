import ky, {
  isHTTPError,
  isKyError,
  isNetworkError,
  isTimeoutError,
  type KyInstance,
  type Options,
} from "ky";
import type { z } from "zod";
import { errorMessage } from "../../domain/errors/index.ts";
import { unansweredError, unexpectedAnswerError } from "../../domain/errors/tools.ts";
import { jsons } from "../../domain/utils.ts";

const REQUEST_TIMEOUT_MS = 30_000;
const ERROR_BODY_CHARS = 200;

export const HTTP_STATUS = {
  badRequest: 400,
  conflict: 409,
} as const;

export interface HttpServer {
  url: string;
  token: string;
}

export interface HttpClient {
  get<T>(path: string, schema: z.ZodType<T>): Promise<T>;
  post<T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T>;
  put<T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T>;
}

interface HttpCall<T> {
  server: HttpServer;
  api: KyInstance;
  path: string;
  options: Options;
  schema: z.ZodType<T>;
}

export const http = { client };

function client(server: HttpServer): HttpClient {
  const api = ky.create({
    prefix: server.url,
    headers: { Authorization: `Bearer ${server.token}` },
    timeout: REQUEST_TIMEOUT_MS,
    retry: 0,
  });
  return {
    get: (path, schema) => send({ server, api, path, options: { method: "get" }, schema }),
    post: (path, body, schema) =>
      send({ server, api, path, options: { method: "post", json: body }, schema }),
    put: (path, body, schema) =>
      send({ server, api, path, options: { method: "put", json: body }, schema }),
  };
}

async function send<T>(call: HttpCall<T>): Promise<T> {
  const { server, api, path, options, schema } = call;
  const response = await api(path, options).catch((e: unknown) => {
    throw isKyError(e) ? e : unansweredError(server.url, errorMessage(e));
  });
  const text = await response.text();
  const checked = jsons.check(schema, text);
  if (!checked.ok) throw unexpectedAnswerError(response.url);
  return checked.value;
}

export function failedStatus(error: unknown): number | null {
  return isHTTPError(error) ? error.response.status : null;
}

export function httpFailureMessage(error: unknown): string | null {
  if (isHTTPError(error)) {
    const body = typeof error.data === "string" ? error.data : JSON.stringify(error.data ?? "");
    const status = `HTTP ${error.response.status}: ${body.slice(0, ERROR_BODY_CHARS)}`;
    return `${error.request.method} ${error.request.url}: ${status}`;
  }
  if (isNetworkError(error) || isTimeoutError(error)) return errorMessage(error);
  return null;
}
