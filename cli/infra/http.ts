import ky, {
  isHTTPError,
  isKyError,
  isNetworkError,
  isTimeoutError,
  type RetryOptions,
  type ShouldRetryState,
} from "ky";
import type { z } from "zod";
import { errorMessage } from "../../domain/errors/index.ts";
import { unansweredError, unexpectedAnswerError } from "../../domain/errors/tools.ts";
import { jsons } from "../../domain/utils.ts";

const REQUEST_TIMEOUT_MS = 30_000;
const ERROR_BODY_CHARS = 200;
const NO_RETRY: RetryOptions = { limit: 0 };

export const HTTP_STATUS = {
  badRequest: 400,
  conflict: 409,
  badGateway: 502,
  serviceUnavailable: 503,
} as const;

export interface Endpoint {
  url: string;
  headers: Record<string, string>;
}

interface JsonGet<T> {
  endpoint: Endpoint;
  schema: z.ZodType<T>;
  retry?: RetryOptions;
}

interface JsonRequest<T> extends JsonGet<T> {
  body: unknown;
}

type HttpMethod = "get" | "post" | "put";

interface HttpCall {
  method: HttpMethod;
  json?: unknown;
}

export const http = { get, post, put };

function get<T>(request: JsonGet<T>): Promise<T> {
  return send(request, { method: "get" });
}

function post<T>(request: JsonRequest<T>): Promise<T> {
  return send(request, { method: "post", json: request.body });
}

function put<T>(request: JsonRequest<T>): Promise<T> {
  return send(request, { method: "put", json: request.body });
}

async function send<T>(request: JsonGet<T>, call: HttpCall): Promise<T> {
  const { endpoint } = request;
  const json = await ky(endpoint.url, {
    ...call,
    headers: endpoint.headers,
    timeout: REQUEST_TIMEOUT_MS,
    retry: request.retry ?? NO_RETRY,
    parseJson: jsons.parse,
  })
    .json()
    .catch((e: unknown) => {
      throw isKyError(e) ? e : unansweredError(endpoint.url, errorMessage(e));
    });
  const parsed = request.schema.safeParse(json);
  if (!parsed.success) throw unexpectedAnswerError(endpoint.url);
  return parsed.data;
}

export function failedStatus(error: unknown): number | null {
  return isHTTPError(error) ? error.response.status : null;
}

export function retryWhenUnanswered(state: ShouldRetryState): true | undefined {
  return isHTTPError(state.error) ? undefined : true;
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
