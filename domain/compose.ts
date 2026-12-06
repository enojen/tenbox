import { z } from "zod";
import { composeUnsupportedError } from "./errors/docker.ts";
import { issueLines } from "./errors/index.ts";
import type { TaskId } from "./ids.ts";

const ServiceSchema = z
  .object({
    image: z.string().exactOptional(),
    build: z.unknown().exactOptional(),
    environment: z.unknown().exactOptional(),
    ports: z.array(z.union([z.string(), z.number()])).exactOptional(),
    healthcheck: z.unknown().exactOptional(),
    depends_on: z.unknown().exactOptional(),
  })
  .strict();

const ComposeSchema = z.object({ services: z.record(z.string(), ServiceSchema) }).strict();

export type Compose = z.infer<typeof ComposeSchema>;

type Service = z.infer<typeof ServiceSchema>;

export function composeOf(value: unknown): Compose {
  const result = ComposeSchema.safeParse(value);
  if (!result.success) throw composeUnsupportedError(issueLines(result.error));
  return result.data;
}

export function composeWithImage(compose: Compose, image: string): Compose {
  const services = Object.entries(compose.services).map(([name, service]) => [
    name,
    withImage(service, image),
  ]);
  return { services: Object.fromEntries(services) };
}

function withImage(service: Service, image: string): Service {
  if (service.build === undefined) return service;
  const { build: _build, ...rest } = service;
  return { ...rest, image };
}

export function composeAddress(compose: Compose): string {
  const published = Object.values(compose.services).flatMap((service) => service.ports ?? []);
  const hostPort = published.map(hostPortOf).find((port) => port !== null);
  if (hostPort === undefined) throw composeUnsupportedError(["no service publishes a host port"]);
  return `http://localhost:${hostPort}`;
}

function hostPortOf(port: string | number): string | null {
  const parts = String(port).split("/")[0]?.split(":") ?? [];
  if (parts.length < 2) return null;
  return parts.at(-2) ?? null;
}

export interface TryImageInput {
  project: string;
  sha: string;
}

export function tryImage(input: TryImageInput): string {
  return `${input.project.toLowerCase()}:${input.sha}`;
}

export interface ComposeProjectInput {
  project: string;
  task: TaskId;
}

export function composeProjectName(input: ComposeProjectInput): string {
  return `tenbox-${input.project}-${input.task}`.toLowerCase();
}
