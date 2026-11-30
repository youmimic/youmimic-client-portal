// Presentation mode ("Presentation" switch in Settings, User.clientModeEnabled):
// an admin showing the portal to a client over screen-share. Besides hiding
// costs and credit figures (canViewCost), it swaps the presenter's own name
// and email for a demo identity, and hides billing amounts and the Stripe
// billing link. example.com is reserved for examples, so the demo address can
// never belong to anyone.
export const DEMO_IDENTITY = {
  name: "Alex Morgan",
  email: "alex.morgan@example.com",
} as const;

export function isPresenting(user: { adminRole?: string | null; clientModeEnabled?: boolean | null } | null | undefined): boolean {
  return !!user?.adminRole && !!user.clientModeEnabled;
}

// The name and email to show for this user right now.
export function displayIdentity<T extends { name?: string | null; email?: string | null }>(
  user: T & { adminRole?: string | null; clientModeEnabled?: boolean | null },
): { name: string | null; email: string | null } {
  if (isPresenting(user)) return { ...DEMO_IDENTITY };
  return { name: user.name ?? null, email: user.email ?? null };
}
