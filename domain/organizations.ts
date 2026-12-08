import { z } from "zod";
import {
  noOrganizationError,
  notMemberError,
  organizationNeededError,
} from "./errors/organizations.ts";

export const MeSchema = z.looseObject({
  organizations: z.array(z.looseObject({ id: z.string(), name: z.string() })),
});

export type Me = z.infer<typeof MeSchema>;

export function pickOrganization(me: Me, wanted: string | null): string {
  const ids = me.organizations.map((organization) => organization.id);
  if (wanted !== null) return memberOrganization(ids, wanted);
  const [only, ...others] = ids;
  if (only === undefined) throw noOrganizationError();
  if (others.length > 0) throw organizationNeededError(ids);
  return only;
}

function memberOrganization(ids: string[], wanted: string): string {
  if (!ids.includes(wanted)) throw notMemberError(wanted);
  return wanted;
}
