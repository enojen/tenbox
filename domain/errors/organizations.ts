import { TenboxError } from "./index.ts";

export function noOrganizationError(): TenboxError {
  return new TenboxError("you are a member of no organization in Tenport", "no-organization");
}

export function organizationNeededError(organizations: string[]): TenboxError {
  return new TenboxError(
    `you are a member of more than one organization; add --organization with one of: ${organizations.join(", ")}`,
    "organization-needed",
    { organizations },
  );
}

export function notMemberError(organization: string): TenboxError {
  return new TenboxError(`you are not a member of the organization ${organization}`, "not-member");
}
