import { type Compose, composeOf } from "../../domain/compose.ts";
import { composeUnsupportedError } from "../../domain/errors/docker.ts";
import { errorMessage } from "../../domain/errors/index.ts";

export const composes = { ofYaml };

function ofYaml(text: string): Compose {
  return composeOf(parse(text));
}

function parse(text: string): unknown {
  try {
    return Bun.YAML.parse(text);
  } catch (e) {
    throw composeUnsupportedError([errorMessage(e)]);
  }
}
