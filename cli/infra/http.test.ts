import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { createServer } from "node:http";
import { z } from "zod";
import { failedStatus, http, httpFailureMessage } from "./http.ts";

const HTTP_SERVER_ERROR = 500;
const HTTP_SERVICE_UNAVAILABLE = 503;
const HTTP_TOO_MANY_REQUESTS = 429;

const busyAnswers: string[] = [];
const overLimitAnswers: string[] = [];

function busy(retryAfter: string): Response {
  return Response.json(
    { status: HTTP_SERVICE_UNAVAILABLE, code: "github-rate-limited" },
    { status: HTTP_SERVICE_UNAVAILABLE, headers: { "Retry-After": retryAfter } },
  );
}

function overLimit(retryAfter: string): Response {
  return Response.json(
    { status: HTTP_TOO_MANY_REQUESTS, code: "too-many-requests" },
    { status: HTTP_TOO_MANY_REQUESTS, headers: { "Retry-After": retryAfter } },
  );
}

const server = Bun.serve({
  port: 0,
  fetch(request) {
    const route = new URL(request.url).pathname;
    if (route === "/ok") return Response.json({ answer: 42 });
    if (route === "/broken") return new Response("boom", { status: HTTP_SERVER_ERROR });
    if (route === "/echo")
      return Response.json({
        method: request.method,
        hasBody: request.body !== null,
        authorization: request.headers.get("authorization"),
      });
    if (route === "/html") return new Response("<html>");
    if (route === "/busy") {
      const retryAfter = busyAnswers.shift();
      return retryAfter === undefined ? Response.json({ answer: 42 }) : busy(retryAfter);
    }
    if (route === "/over-limit") {
      const retryAfter = overLimitAnswers.shift();
      return retryAfter === undefined ? Response.json({ answer: 42 }) : overLimit(retryAfter);
    }
    return Response.json({ other: true });
  },
});

afterAll(() => server.stop());

const url = `http://localhost:${server.port}`;
const api = http.client({ url, token: "t" });

const AnswerSchema = z.object({ answer: z.number() });
const EchoSchema = z.object({
  method: z.string(),
  hasBody: z.boolean(),
  authorization: z.string().nullable(),
});

describe("http", () => {
  test("returns the validated JSON answer", async () => {
    const answer = await api.post("ok", {}, AnswerSchema);
    expect(answer).toEqual({ answer: 42 });
  });
  test("a GET sends no body and the token as a Bearer header", async () => {
    const answer = await api.get("echo", EchoSchema);
    expect(answer).toEqual({ method: "GET", hasBody: false, authorization: "Bearer t" });
  });
  test("a PUT sends its body", async () => {
    const answer = await api.put("echo", {}, EchoSchema);
    expect(answer).toMatchObject({ method: "PUT", hasBody: true });
  });
  test("a server URL that ends with a slash joins the path with one slash", async () => {
    const slashed = http.client({ url: `${url}/`, token: "t" });
    const answer = await slashed.post("ok", {}, AnswerSchema);
    expect(answer).toEqual({ answer: 42 });
  });
  test("a non-2xx status is an HTTP failure with the request, the status and the body", async () => {
    const message = await api.post("broken", {}, AnswerSchema).catch(httpFailureMessage);
    expect(message).toBe(`POST ${url}/broken: HTTP 500: boom`);
  });
  test("the status of a failed answer is read from the error", async () => {
    const status = await api.post("broken", {}, AnswerSchema).catch(failedStatus);
    expect(status).toBe(HTTP_SERVER_ERROR);
  });
  test("a closed port is an HTTP error that names the server", async () => {
    const closed = http.client({ url: "http://localhost:1", token: "t" });
    await expect(closed.get("none", AnswerSchema)).rejects.toMatchObject({
      code: "http",
      message: expect.stringMatching(/^http:\/\/localhost:1: .*Unable to connect/),
    });
  });
  test("an answer that is not JSON is an unexpected answer", async () => {
    await expect(api.post("html", {}, AnswerSchema)).rejects.toMatchObject({
      code: "http",
      message: `${url}/html: the answer is not the expected JSON`,
    });
  });
  test("an answer of the wrong shape is an unexpected answer", async () => {
    await expect(api.post("other", {}, AnswerSchema)).rejects.toMatchObject({ code: "http" });
  });
  test("any other error is no HTTP failure", () => {
    expect([httpFailureMessage(new Error("x")), failedStatus(new Error("x"))]).toEqual([
      null,
      null,
    ]);
  });
});

describe("http on a 503 or a 429 with Retry-After", () => {
  const waits: number[] = [];
  const waiting = http.client({ url, token: "t" }, async (ms) => {
    waits.push(ms);
  });

  afterEach(() => {
    waits.length = 0;
    busyAnswers.length = 0;
    overLimitAnswers.length = 0;
  });

  test("waits the Retry-After seconds and asks again", async () => {
    busyAnswers.push("2");
    const answer = await waiting.get("busy", AnswerSchema);
    expect([answer, waits]).toEqual([{ answer: 42 }, [2000]]);
  });

  test("a 429 waits the Retry-After seconds and asks again", async () => {
    overLimitAnswers.push("1");
    const answer = await waiting.get("over-limit", AnswerSchema);
    expect([answer, waits]).toEqual([{ answer: 42 }, [1000]]);
  });

  test("a Retry-After over 300 seconds stops at once with tenport-busy", async () => {
    busyAnswers.push("600");
    await expect(waiting.get("busy", AnswerSchema)).rejects.toMatchObject({
      code: "tenport-busy",
      message: "Tenport is busy; try again after 600 seconds",
    });
    expect(waits).toEqual([]);
  });

  test("after three tries more it stops with tenport-busy", async () => {
    busyAnswers.push("1", "1", "1", "5");
    await expect(waiting.get("busy", AnswerSchema)).rejects.toMatchObject({
      code: "tenport-busy",
      message: "Tenport is busy; try again after 5 seconds",
    });
    expect(waits).toEqual([1000, 1000, 1000]);
  });

  test("a 503 whose Retry-After is not a number of seconds is not asked again", async () => {
    busyAnswers.push("soon", "1");
    const status = await waiting.get("busy", AnswerSchema).catch(failedStatus);
    expect([status, waits]).toEqual([HTTP_SERVICE_UNAVAILABLE, []]);
  });
});

describe("http stream", () => {
  const events: string[] = [];
  const socketServer = createServer((request, response) => {
    if (request.url === "/broken-stream") {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write("data: one\n\n");
      setTimeout(() => response.socket?.destroy(), 20);
      return;
    }
    response.writeHead(Number(request.url?.slice(1)));
    response.end("starting");
  });
  socketServer.listen(0);
  afterAll(() => socketServer.close());
  const streamApi = () => {
    const address = socketServer.address();
    if (address === null || typeof address === "string") throw new Error("not listening");
    return http.client({ url: `http://localhost:${address.port}`, token: "t" });
  };

  async function read(path: string): Promise<string[]> {
    events.length = 0;
    for await (const data of streamApi().stream(path, new AbortController().signal)) {
      events.push(data);
    }
    return events;
  }

  test("ends with the events it read when the connection breaks", async () => {
    const read1 = await read("broken-stream");
    expect(read1).toEqual(["one"]);
  });
  test("ends with no event when the server answers 503 with no Retry-After", async () => {
    const read503 = await read("503");
    expect(read503).toEqual([]);
  });
  test("ends with no event when the server answers 502", async () => {
    const read2 = await read("502");
    expect(read2).toEqual([]);
  });
});
