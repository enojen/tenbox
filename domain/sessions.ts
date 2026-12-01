import type { TaskId } from "./ids.ts";
import { fillNameTemplate, type Names } from "./manifests.ts";

export function sessionName(names: Names, id: TaskId): string {
  return fillNameTemplate(names.session, id);
}
