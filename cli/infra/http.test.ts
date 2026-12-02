import { afterAll, describe, expect, test } from "bun:test";
import { z } from "zod";
import { failedStatus, http, httpFailureMessage } from "./http.ts";

const HTTP_SERVER_ERROR = 500;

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
      message: "http://localhost:1: Unable to connect. Is the computer able to access the url?",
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
