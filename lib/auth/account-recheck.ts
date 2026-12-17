// How often a signed-in user's account details are re-read from the database.
//
// Auth.js calls the jwt callback on every session check (the proxy, the
// header and the page each check), not only when the cookie is re-issued.
// Re-reading the user, enterprise and subscription on every one of those ran
// several queries per page view. Instead the time of the last check is kept in
// the token and the database is only asked again once this much time has
// passed. An explicit session update() (after accepting the terms, after
// checkout, after switching client mode) always re-reads straight away.
//
// Trade-off: changes an admin makes to someone else (suspend, revoke
// sessions, admin role) and subscription changes from Stripe reach that
// user's session within this window instead of on their next request.
export const ACCOUNT_RECHECK_MS = 60_000;

// Pass this to useSession().update() to force a re-read. Called with no
// argument, update() is a plain GET (next-auth/react only POSTs when there is
// a body), Auth.js doesn't set trigger "update", and the cached account
// details would be reused for up to ACCOUNT_RECHECK_MS. Found 2026-12-17: the
// accept-terms page kept showing after accepting. The value itself is
// ignored by the jwt callback.
export const SESSION_REFRESH = { refresh: true } as const;

export function needsAccountRecheck(params: {
  isSignIn: boolean;
  trigger?: string;
  checkedAt: unknown;
  now: number;
}): boolean {
  const { isSignIn, trigger, checkedAt, now } = params;
  if (isSignIn || trigger === "update") return true;
  if (typeof checkedAt !== "number" || !Number.isFinite(checkedAt)) return true;
  // A time in the future (clock change, tampered value) counts as stale.
  if (checkedAt > now) return true;
  return now - checkedAt >= ACCOUNT_RECHECK_MS;
}
