// Whether this site takes new self-serve accounts. Set
// NEXT_PUBLIC_SIGNUPS_CLOSED=true on a Vercel project to close signup there
// (the Canadian site before launch, owner's decision 2026-12-14). Unset means
// open, so the Australian site is unchanged.
//
// Closed means: the signup page and the logged-out checkout page show a
// "contact us" message, every "Get Started" link goes to /contact, and the
// APIs that create accounts (register, guest checkout drafts and guest
// Stripe sessions) refuse with 403. Still allowed: logging in, team invites
// from an existing client, accounts created in admin, and existing users
// buying from their dashboard.
//
// NEXT_PUBLIC_ so client components can read it; Next inlines it at build
// time, so changing it needs a redeploy.

export function signupsOpen(): boolean {
  return process.env.NEXT_PUBLIC_SIGNUPS_CLOSED !== "true";
}

export const SIGNUPS_CLOSED_MESSAGE =
  "We're not taking new signups online just yet. Please contact our team and we'll get you set up.";

// Where a logged-out "Get Started" button goes, and what it says in the
// header and menus.
export function getStartedLink(): { href: string; label: string } {
  return signupsOpen()
    ? { href: "/signup", label: "Get Started" }
    : { href: "/contact", label: "Contact us" };
}
