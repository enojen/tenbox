import { z } from "zod";
import { claudeError } from "../../../domain/errors/tools.ts";
import { jsons, objects } from "../../../domain/utils.ts";
import { env } from "../env.ts";
import { files } from "../files.ts";

export const claudeTrust = { add, remove };

const ConfigSchema = z.looseObject({ projects: z.record(z.string(), z.unknown()).optional() });

type Config = z.infer<typeof ConfigSchema>;

async function add(dir: string): Promise<void> {
  const existing = await readConfig();
  const config = existing ?? {};
  const projects = config.projects ?? {};
  const project = objects.isRecord(projects[dir]) ? projects[dir] : {};
  const trusted = { ...project, hasTrustDialogAccepted: true };
  await files.writeJson(env().claudeConfigFile, {
    ...config,
    projects: { ...projects, [dir]: trusted },
  });
}

async function remove(dir: string): Promise<void> {
  const config = await readConfig();
  if (config?.projects === undefined || !(dir in config.projects)) return;
  const { [dir]: _removed, ...projects } = config.projects;
  await files.writeJson(env().claudeConfigFile, { ...config, projects });
}

async function readConfig(): Promise<Config | null> {
  const text = await files.read(env().claudeConfigFile);
  if (text === null) return null;
  const result = jsons.check(ConfigSchema, text);
  if (!result.ok)
    throw claudeError("config", `${env().claudeConfigFile} is not a Claude Code config`);
  return result.value;
}
