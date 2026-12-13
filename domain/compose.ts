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

function composeWithImage(compose: Compose, image: string): Compose {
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

export function composeAddress(compose: Compose, service: string | null): string {
  return `http://localhost:${frontService(compose, service).port.host}`;
}

interface FrontService {
  name: string;
  port: PublishedPort;
}

interface PublishedPort {
  host: string;
  container: string;
}

function frontService(compose: Compose, tryService: string | null): FrontService {
  if (tryService !== null) return namedFrontService(compose, tryService);
  for (const [name, service] of Object.entries(compose.services)) {
    if (service.build === undefined) continue;
    const port = (service.ports ?? []).map(portOf).find(isPublished);
    if (port !== undefined) return { name, port };
  }
  throw composeUnsupportedError(["no service with build publishes a host port"]);
}

function namedFrontService(compose: Compose, name: string): FrontService {
  const service = compose.services[name];
  if (service === undefined)
    throw composeUnsupportedError([`try.service ${name} is not a service`]);
  const port = (service.ports ?? []).map(portOf).find(isPublished);
  if (port === undefined) {
    throw composeUnsupportedError([`try.service ${name} publishes no host port`]);
  }
  return { name, port };
}

export function frontServiceName(compose: Compose, service: string | null): string {
  return frontService(compose, service).name;
}

function isPublished(port: PortPair): port is PublishedPort {
  return port.host !== null;
}

export const TRY_SIDECAR = {
  image:
    "ghcr.io/enojen/tenport-try-sidecar:d453628ef42d0780c43105c2fdf0b22f9af86ab1@sha256:7df81c163af2157337eeb495d73128cf688aa8c562645a1b2e327b16c1920a82",
  service: "try-sidecar",
  proxyPort: "7700",
  port: "7701",
  volume: "try-database",
} as const;

type TryService = Service & {
  command?: string[];
  network_mode?: string;
  volumes?: string[];
};

export interface TryCompose {
  services: Record<string, TryService>;
  volumes?: Record<string, Record<string, never>>;
}

export interface TryComposeInput {
  compose: Compose;
  service: string | null;
  image: string;
  sidecarImage: string;
  database: TryDatabase | null;
}

export function tryCompose(input: TryComposeInput): TryCompose {
  const { compose, service, image, database } = input;
  const front = frontService(compose, service);
  const services: Record<string, TryService> = { ...composeWithImage(compose, image).services };
  services[front.name] = withSidecarPorts(services[front.name] ?? {}, front.port);
  if (database !== null) {
    services[database.service] = withVolume(services[database.service] ?? {}, database);
  }
  services[TRY_SIDECAR.service] = sidecarService({ ...input, front });
  if (database === null) return { services };
  return { services, volumes: { [TRY_SIDECAR.volume]: {} } };
}

function withSidecarPorts(service: TryService, front: PublishedPort): TryService {
  const ports = (service.ports ?? []).filter((port) => !isSamePort(portOf(port), front));
  const proxied = [`${front.host}:${TRY_SIDECAR.proxyPort}`, `127.0.0.1::${TRY_SIDECAR.port}`];
  return { ...service, ports: [...proxied, ...ports] };
}

function isSamePort(port: PortPair, front: PublishedPort): boolean {
  return port.host === front.host && port.container === front.container;
}

function withVolume(service: TryService, database: TryDatabase): TryService {
  const volume = `${TRY_SIDECAR.volume}:${databaseFolder(database)}`;
  return { ...service, volumes: [...(service.volumes ?? []), volume] };
}

interface SidecarInput extends TryComposeInput {
  front: FrontService;
}

function sidecarService(input: SidecarInput): TryService {
  const { sidecarImage, database, front } = input;
  const command = [
    "--proxy-listen",
    `0.0.0.0:${TRY_SIDECAR.proxyPort}`,
    "--listen",
    `0.0.0.0:${TRY_SIDECAR.port}`,
    "--project",
    `127.0.0.1:${front.port.container}`,
  ];
  const service = { image: sidecarImage, network_mode: `service:${front.name}` };
  if (database === null) return { ...service, command };
  const volume = `${TRY_SIDECAR.volume}:${databaseFolder(database)}:ro`;
  const databaseUrl = `sqlite://${database.path}`;
  return { ...service, command: [...command, "--database", databaseUrl], volumes: [volume] };
}

export function composeHasBuild(compose: Compose): boolean {
  return Object.values(compose.services).some((service) => service.build !== undefined);
}

export function composeBackingServices(compose: Compose, tryService: string | null): string[] {
  const entries = Object.entries(compose.services);
  const backing = entries.filter(([name, service]) => name !== tryService && isBacking(service));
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

function databaseFolder(database: TryDatabase): string {
  return path.posix.dirname(database.path);
}
