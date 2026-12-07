import path from "node:path";
import { z } from "zod";
import { composeUnsupportedError } from "./errors/docker.ts";
import { issueLines } from "./errors/index.ts";
import type { TaskId } from "./ids.ts";
import type { TryDatabase } from "./manifests.ts";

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
  const built = Object.values(compose.services).filter((service) => service.build !== undefined);
  const published = built.flatMap((service) => service.ports ?? []);
  const hostPort = published.map(portOf).find((port) => port.host !== null)?.host;
  if (hostPort === undefined) {
    throw composeUnsupportedError(["no service with build publishes a host port"]);
  }
  return `http://localhost:${hostPort}`;
}

export function composeBackingServices(compose: Compose): string[] {
  const entries = Object.entries(compose.services);
  const backing = entries.filter(([, service]) => isBacking(service));
  for (const [name, service] of backing) assertSamePorts(name, service);
  return backing.map(([name]) => name);
}

function isBacking(service: Service): boolean {
  return service.image !== undefined && service.build === undefined;
}

function assertSamePorts(name: string, service: Service): void {
  const different = (service.ports ?? []).map(portOf).find(isDifferent);
  if (different === undefined) return;
  throw composeUnsupportedError([
    `service ${name} publishes host port ${different.host} for container port ${different.container}: a service with image needs the same number on both sides`,
  ]);
}

interface PortPair {
  host: string | null;
  container: string;
}

function isDifferent(port: PortPair): boolean {
  return port.host !== null && port.host !== port.container;
}

function portOf(port: string | number): PortPair {
  const parts = String(port).split("/")[0]?.split(":") ?? [];
  const container = parts.at(-1) ?? "";
  if (parts.length < 2) return { host: null, container };
  return { host: parts.at(-2) ?? null, container };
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

export function checkRunProjectName(input: ComposeProjectInput): string {
  return `tenbox-check-${input.project}-${input.task}`.toLowerCase();
}

export function databaseFolder(database: TryDatabase): string {
  return path.posix.dirname(database.path);
}

export function databaseFileInCopy(copyDir: string, database: TryDatabase): string {
  const folder = path.posix.basename(databaseFolder(database));
  return path.join(copyDir, folder, path.posix.basename(database.path));
}
