import { z } from "zod";

export const AGENT_KIND = "claude-code";

export const AgentSchema = z.object({
  id: z.string(),
  kind: z.string(),
  name: z.string(),
  default: z.boolean(),
  login: z.object({ changed: z.string() }).nullable(),
});
export type Agent = z.infer<typeof AgentSchema>;

export const WrittenLoginSchema = z.object({ agent: z.string(), changed: z.string() });
export type WrittenLogin = z.infer<typeof WrittenLoginSchema>;
