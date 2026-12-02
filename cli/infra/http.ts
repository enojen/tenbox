import { z } from "zod";
import { errorMessage, TenboxError } from "../../domain/errors/index.ts";
import { serviceError } from "../../domain/errors/tools.ts";
import { jsons } from "../../domain/utils.ts";

const REQUEST_TIMEOUT_MS = 30_000;
const ERROR_BODY_CHARS = 200;

export const HTTP_STATUS = {
  badRequest: 400,
  conflict: 409,
  badGateway: 502,
  serviceUnavailable: 503,
} as const;

export interface Endpoint {
  service: string;
  url: string;
  headers: Record<string, string>;
  errorCode: string;
}

interface JsonGet<T> {
  endpoint: Endpoint;
  schema: z.ZodType<T>;
}

interface JsonRequest<T> extends JsonGet<T> {
  body: unknown;
}

type HttpMethod = "GET" | "POST" | "PUT";

interface HttpCall {
  method: HttpMethod;
  body?: string;
}

export const http = { get, post, put };

function get<T>(request: JsonGet<T>): Promise<T> {
  return sendJson(request, { method: "GET" });
}

function post<T>(request: JsonRequest<T>): Promise<T> {
  return sendJson(request, { method: "POST", body: JSON.stringify(request.body) });
}

function put<T>(request: JsonRequest<T>): Promise<T> {
  return sendJson(request, { method: "PUT", body: JSON.stringify(request.body) });
}

async function sendJson<T>(request: JsonGet<T>, call: HttpCall): Promise<T> {
  const { endpoint } = request;
  const response = await send(endpoint, call);
  if (!response.ok) {
    const failure = await httpFailure(endpoint, response);
    throw failure;
  }
  const json = await readJson(endpoint, response);
  const parsed = request.schema.safeParse(json);
  if (!parsed.success) throw endpointError(endpoint, "unexpected response");
  return parsed.data;
}

async function httpFailure(endpoint: Endpoint, response: Response): Promise<TenboxError> {
  const text = await response.text();
  const failure: HttpFailure = { status: response.status, ...problemOf(text) };
  return endpointError(
    endpoint,
    `HTTP ${response.status}: ${text.slice(0, ERROR_BODY_CHARS)}`,
    failure,
  );
}

const HttpFailureSchema = z.object({
  status: z.number(),
  code: z.string().optional(),
  detail: z.string().optional(),
});
type HttpFailure = z.infer<typeof HttpFailureSchema>;

const ProblemSchema = z.object({ code: z.string(), detail: z.string() });
type Problem = z.infer<typeof ProblemSchema>;

function problemOf(text: string): Problem | Record<string, never> {
  const checked = jsons.check(ProblemSchema, text);
  return checked.ok ? checked.value : {};
}

function endpointError(endpoint: Endpoint, message: string, details?: HttpFailure): TenboxError {
  return serviceError(endpoint.service, endpoint.errorCode, message, details);
}

export function failedStatus(error: unknown): number | null {
  if (!(error instanceof TenboxError)) return null;
  const parsed = HttpFailureSchema.safeParse(error.details);
  return parsed.success ? parsed.data.status : null;
}

async function send(endpoint: Endpoint, call: HttpCall): Promise<Response> {
  try {
    return await fetch(endpoint.url, {
      ...call,
      headers: { "Content-Type": "application/json", ...endpoint.headers },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (e) {
    throw serviceError(endpoint.service, endpoint.errorCode, errorMessage(e), UNREACHED);
  }
}

const UNREACHED = { unreached: true };
const UnreachedSchema = z.object({ unreached: z.literal(true) });

export function wasUnreached(error: unknown): boolean {
  return error instanceof TenboxError && UnreachedSchema.safeParse(error.details).success;
}

async function readJson(endpoint: Endpoint, response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw endpointError(endpoint, "the answer is not JSON");
  }
}
