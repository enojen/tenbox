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
import {
  tenportBusyError,
  unansweredError,
  unexpectedAnswerError,
} from "../../domain/errors/tools.ts";
import { durations, jsons, objects, strings } from "../../domain/utils.ts";

const REQUEST_TIMEOUT_MS = 30_000;
const ERROR_BODY_CHARS = 200;
const EVENT_REFUSED_CODE = "event-refused";
const BUSY_RETRIES = 3;
const MAX_RETRY_AFTER_SECONDS = 300;

export const HTTP_STATUS = {
  created: 201,
  noContent: 204,
  badRequest: 400,
  conflict: 409,
  serviceUnavailable: 503,
} as const;

type Wait = (ms: number) => Promise<void>;

export interface HttpServer {
  url: string;
  token: string;
}

export interface HttpAnswer<T> {
  status: number;
  value: T;
}

export interface HttpClient {
  get<T>(path: string, schema: z.ZodType<T>): Promise<T>;
  post<T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T>;
  postWithStatus<T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<HttpAnswer<T>>;
  put<T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T>;
}

interface HttpCall<T> {
  server: HttpServer;
  api: KyInstance;
  path: string;
  options: Options;
  schema: z.ZodType<T>;
  wait: Wait;
}

type HttpRequest = Omit<HttpCall<unknown>, "schema">;

export const http = { client, call };

export interface PlainRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

export interface PlainAnswer {
  status: number;
  text: string;
}

async function call(request: PlainRequest): Promise<PlainAnswer> {
  const { url, method, headers, body } = request;
  const response = await fetch(url, {
    method,
    headers,
    body,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const text = await response.text();
  return { status: response.status, text };
}

function client(server: HttpServer, wait: Wait = Bun.sleep): HttpClient {
  const api = ky.create({
    prefix: server.url,
    headers: { Authorization: `Bearer ${server.token}` },
    timeout: REQUEST_TIMEOUT_MS,
    retry: 0,
  });
  return {
    get: (path, schema) => send({ server, api, path, options: { method: "get" }, schema, wait }),
    post: (path, body, schema) =>
      send({ server, api, path, options: { method: "post", json: body }, schema, wait }),
    postWithStatus: (path, body, schema) =>
      sendWithStatus({ server, api, path, options: { method: "post", json: body }, schema, wait }),
    put: (path, body, schema) =>
      send({ server, api, path, options: { method: "put", json: body }, schema, wait }),
  };
}

async function send<T>(call: HttpCall<T>): Promise<T> {
  const answered = await sendWithStatus(call);
  return answered.value;
}

async function sendWithStatus<T>(call: HttpCall<T>): Promise<HttpAnswer<T>> {
  const response = await answer(call, BUSY_RETRIES);
  const text = await response.text();
  const checked = jsons.check(call.schema, text);
  if (!checked.ok) throw unexpectedAnswerError(response.url);
  return { status: response.status, value: checked.value };
}

async function answer(request: HttpRequest, retriesLeft: number): Promise<Response> {
  try {
    return await request.api(request.path, request.options);
  } catch (e) {
    return await answerWhenNotBusy({ request, error: e, retriesLeft });
  }
}

interface FailedRequest {
  request: HttpRequest;
  error: unknown;
  retriesLeft: number;
}

async function answerWhenNotBusy(failed: FailedRequest): Promise<Response> {
  const { request, error, retriesLeft } = failed;
  const seconds = busyRetryAfterSeconds(error);
  if (seconds === null) throw requestError(request.server, error);
  if (seconds > MAX_RETRY_AFTER_SECONDS || retriesLeft === 0) throw tenportBusyError(seconds);
  await request.wait(seconds * durations.MS_PER_SECOND);
  return await answer(request, retriesLeft - 1);
}

function requestError(server: HttpServer, error: unknown): unknown {
  return isKyError(error) ? error : unansweredError(server.url, errorMessage(error));
}

function busyRetryAfterSeconds(error: unknown): number | null {
  if (!isHTTPError(error) || error.response.status !== HTTP_STATUS.serviceUnavailable) return null;
  const retryAfter = error.response.headers.get("retry-after");
  if (retryAfter === null || !strings.isWholeNumber(retryAfter)) return null;
  return Number(retryAfter);
}

export function failedStatus(error: unknown): number | null {
  return isHTTPError(error) ? error.response.status : null;
}

export function isEventRefused(error: unknown): boolean {
  if (failedStatus(error) !== HTTP_STATUS.conflict) return false;
  if (!isHTTPError(error) || !objects.isRecord(error.data)) return false;
  return error.data.code === EVENT_REFUSED_CODE;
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
