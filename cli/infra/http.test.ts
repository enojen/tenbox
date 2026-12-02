import { afterAll, describe, expect, test } from "bun:test";
import { z } from "zod";
import { type Endpoint, failedStatus, http, httpFailureMessage } from "./http.ts";

const HTTP_SERVER_ERROR = 500;

const server = Bun.serve({
  port: 0,
  fetch(request) {
    const route = new URL(request.url).pathname;
    if (route === "/ok") return Response.json({ answer: 42 });
    if (route === "/broken") return new Response("boom", { status: HTTP_SERVER_ERROR });
    if (route === "/echo")
      return Response.json({ answer: 1, method: request.method, hasBody: request.body !== null });
    if (route === "/html") return new Response("<html>");
    return Response.json({ other: true });
  },
});

afterAll(() => server.stop());

function endpoint(route: string): Endpoint {
  const url = `http://localhost:${server.port}${route}`;
  return { url, headers: {} };
}

const AnswerSchema = z.object({ answer: z.number() });
const EchoSchema = z.object({ method: z.string(), hasBody: z.boolean() });

describe("http", () => {
  test("returns the validated JSON answer", async () => {
    const answer = await http.post({ endpoint: endpoint("/ok"), body: {}, schema: AnswerSchema });
    expect(answer).toEqual({ answer: 42 });
  });
  test("a GET sends no body and returns the validated answer", async () => {
    const answer = await http.get({ endpoint: endpoint("/echo"), schema: EchoSchema });
    expect(answer).toEqual({ method: "GET", hasBody: false });
  });
  test("a PUT sends its body", async () => {
    const answer = await http.put({ endpoint: endpoint("/echo"), body: {}, schema: EchoSchema });
    expect(answer).toEqual({ method: "PUT", hasBody: true });
  });
  test("a non-2xx status is an HTTP failure with the request, the status and the body", async () => {
    const request = http.post({ endpoint: endpoint("/broken"), body: {}, schema: AnswerSchema });
    const url = endpoint("/broken").url;
    const message = await request.catch(httpFailureMessage);
    expect(message).toBe(`POST ${url}: HTTP 500: boom`);
  });
  test("a closed port is an HTTP error that names the URL", async () => {
    const closed = { url: "http://localhost:1/none", headers: {} };
    const request = http.get({ endpoint: closed, schema: AnswerSchema });
    await expect(request).rejects.toMatchObject({
      code: "http",
      message:
        "http://localhost:1/none: Unable to connect. Is the computer able to access the url?",
    });
  });
  test("an answer that is not JSON is an unexpected answer", async () => {
    const request = http.post({ endpoint: endpoint("/html"), body: {}, schema: AnswerSchema });
    await expect(request).rejects.toMatchObject({ code: "http" });
  });
  test("an answer of the wrong shape is an unexpected answer", async () => {
    const request = http.post({ endpoint: endpoint("/other"), body: {}, schema: AnswerSchema });
    await expect(request).rejects.toMatchObject({ code: "http" });
  });
  test("the status of a failed answer is read from the error", async () => {
    const request = http.post({ endpoint: endpoint("/broken"), body: {}, schema: AnswerSchema });
    const status = await request.catch(failedStatus);
    expect(status).toBe(HTTP_SERVER_ERROR);
  });
  test("any other error is no HTTP failure", () => {
    expect([httpFailureMessage(new Error("x")), failedStatus(new Error("x"))]).toEqual([
      null,
      null,
    ]);
  });
});
