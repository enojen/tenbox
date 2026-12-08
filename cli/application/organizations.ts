import { pickOrganization } from "../../domain/organizations.ts";
import { tenport } from "../infra/tenport.ts";

export const organizations = { get };

async function get(wanted: string | null): Promise<string> {
  const me = await tenport.getMe();
  return pickOrganization(me, wanted);
}
