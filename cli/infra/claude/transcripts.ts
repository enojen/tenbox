import { z } from "zod";
import { jsons } from "../../../domain/utils.ts";
import { files } from "../files.ts";

export const claudeTranscripts = { findReport, findPrompt };

const SUBAGENT_HANDBACK = "SubagentHandback";

const AssistantLineSchema = z.looseObject({
  type: z.literal("assistant"),
  message: z.looseObject({ content: z.array(z.unknown()) }),
});

const PromptLineSchema = z.looseObject({
  type: z.literal("user"),
  message: z.looseObject({ content: z.string() }),
});

const TextBlockSchema = z.looseObject({ type: z.literal("text"), text: z.string() });

const HandbackBlockSchema = z.looseObject({
  type: z.literal("tool_use"),
  name: z.literal(SUBAGENT_HANDBACK),
  input: z.looseObject({ message: z.string() }),
});

async function findReport(transcript: string): Promise<string | null> {
  const text = await files.read(transcript);
  if (text === null) return null;
  const blocks = text.split("\n").flatMap(assistantBlocks);
  return lastHandbackMessage(blocks) ?? lastText(blocks);
}

async function findPrompt(transcript: string): Promise<string | null> {
  const text = await files.read(transcript);
  if (text === null) return null;
  const result = jsons.check(PromptLineSchema, text.split("\n", 1)[0] ?? "");
  return result.ok ? result.value.message.content : null;
}

function assistantBlocks(line: string): unknown[] {
  const result = jsons.check(AssistantLineSchema, line);
  return result.ok ? result.value.message.content : [];
}

function lastHandbackMessage(blocks: unknown[]): string | null {
  const messages = blocks.flatMap((block) => {
    const result = HandbackBlockSchema.safeParse(block);
    return result.success ? [result.data.input.message] : [];
  });
  return messages.at(-1) ?? null;
}

function lastText(blocks: unknown[]): string | null {
  const texts = blocks.flatMap((block) => {
    const result = TextBlockSchema.safeParse(block);
    return result.success ? [result.data.text] : [];
  });
  return texts.at(-1) ?? null;
}
