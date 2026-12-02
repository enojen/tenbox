import ky, {
  type HTTPError,
  isHTTPError,
  isNetworkError,
  isTimeoutError,
  type RetryOptions,
  SchemaValidationError,
} from "ky";
import { z } from "zod";
import { errorMessage, TenboxError } from "../../domain/errors/index.ts";
import { serviceError } from "../../domain/errors/tools.ts";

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
  service: string;
  url: string;
  headers: Record<string, string>;
  errorCode: string;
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
  const { endpoint, schema } = request;
  try {
    return await ky(endpoint.url, {
      ...call,
      headers: endpoint.headers,
      timeout: REQUEST_TIMEOUT_MS,
      retry: request.retry ?? NO_RETRY,
    }).json(schema);
  } catch (e) {
    throw endpointFailure(endpoint, e) ?? e;
  }
}

function endpointFailure(endpoint: Endpoint, error: unknown): TenboxError | null {
  if (isHTTPError(error)) return httpFailure(endpoint, error);
  if (isNetworkError(error) || isTimeoutError(error)) {
    return endpointError(endpoint, errorMessage(error));
  }
  if (error instanceof SchemaValidationError) return endpointError(endpoint, "unexpected response");
  if (error instanceof SyntaxError) return endpointError(endpoint, "the answer is not JSON");
  return null;
}

function httpFailure(endpoint: Endpoint, error: HTTPError): TenboxError {
  const { status } = error.response;
  const body = typeof error.data === "string" ? error.data : JSON.stringify(error.data ?? "");
  const failure: HttpFailure = { status, ...problemOf(error.data) };
  return endpointError(endpoint, `HTTP ${status}: ${body.slice(0, ERROR_BODY_CHARS)}`, failure);
}

const HttpFailureSchema = z.object({
  status: z.number(),
  code: z.string().optional(),
  detail: z.string().optional(),
});
type HttpFailure = z.infer<typeof HttpFailureSchema>;

const ProblemSchema = z.object({ code: z.string(), detail: z.string() });
type Problem = z.infer<typeof ProblemSchema>;

function problemOf(data: unknown): Problem | Record<string, never> {
  const parsed = ProblemSchema.safeParse(data);
  return parsed.success ? parsed.data : {};
}

function endpointError(endpoint: Endpoint, message: string, details?: HttpFailure): TenboxError {
  return serviceError(endpoint.service, endpoint.errorCode, message, details);
}

export function failedStatus(error: unknown): number | null {
  if (!(error instanceof TenboxError)) return null;
  const parsed = HttpFailureSchema.safeParse(error.details);
  return parsed.success ? parsed.data.status : null;
}
