// Single source of truth for the public pricing tiers' real dollar amounts
// and avatar counts — shared by components/marketing/pricing-plans.tsx (the
// public pricing page) and app/(dashboard)/dashboard/checkout/page.tsx (the
// post-signup payment confirmation page), so a price can't drift between the
// two by being hand-copied in two places. Real, confirmed pricing (not
// placeholders) — see HANDOFF.md's marketing-site-rebuild session for
// provenance. Corporate is a flat monthly rate with no term/Stripe checkout
// (stays "Contact Sales" only); Mid Market and Small Business each have a
// distinct price/avatar-count per 12-month vs 24-month commitment term —
// keyed directly by the BillingTerm Prisma enum values so no translation
// layer is needed between the pricing page, the checkout API, and the DB.
// The Canadian site uses the same numbers in CAD (lib/market.ts); its Vercel
// project points the STRIPE_*_PRICE_ID variables at CAD prices.
import { formatPlanPrice } from "@/lib/format";

export type BillingTermKey = "MONTHLY_12" | "MONTHLY_24";

export const corporate = {
  name: "Corporate",
  tagline: "For large organizations using AI avatars across every department.",
  priceDisplay: formatPlanPrice(499_900),
  priceCents: 499_900,
  features: [
    "Unlimited avatars",
    "Priority video processing",
    "Brand governance controls",
    "Dedicated account manager",
  ],
};

// $99/month per avatar (AUD; the same number in CAD on the Canadian site) — same rate as STRIPE_AVATAR_STORAGE_PRICE_ID,
// charged as a second line item (quantity = chosen avatar count) on the
// same Stripe subscription as the platform fee below. See
// app/api/stripe/checkout-session/route.ts and the guest equivalent.
export const AVATAR_STORAGE_MONTHLY_CENTS = 9900;

// priceCents is the platform-fee portion only — avatars are billed
// separately on top (see AVATAR_STORAGE_MONTHLY_CENTS above), not bundled
// into this number. maxAvatars caps how many a buyer can select at
// checkout for this plan/term.
export const midMarketByTerm: Record<BillingTermKey, { maxAvatars: number; priceCents: number; priceDisplay: string }> = {
  // 24 months gets the higher cap (owner correction, 2026-12-15: these were
  // swapped), the same way Small Business's 24-month term gets more avatars.
  MONTHLY_12: { maxAvatars: 5, priceCents: 249_900, priceDisplay: formatPlanPrice(249_900) },
  MONTHLY_24: { maxAvatars: 10, priceCents: 149_900, priceDisplay: formatPlanPrice(149_900) },
};

export const smallBusinessByTerm: Record<BillingTermKey, { maxAvatars: number; priceCents: number; priceDisplay: string }> = {
  MONTHLY_12: { maxAvatars: 2, priceCents: 89_900, priceDisplay: formatPlanPrice(89_900) },
  MONTHLY_24: { maxAvatars: 3, priceCents: 49_900, priceDisplay: formatPlanPrice(49_900) },
};

export const midMarket = {
  name: "Mid Market",
  tagline: "For growing teams scaling AI video communication across departments.",
  byTerm: midMarketByTerm,
};

export const smallBusiness = {
  name: "Small Business",
  tagline: "For individuals and focused teams getting started with AI video.",
  byTerm: smallBusinessByTerm,
};

export const TERM_LABEL: Record<BillingTermKey, string> = {
  MONTHLY_12: "12 months",
  MONTHLY_24: "24 months",
};

// Server- and client-safe: validates a chosen avatar count against the
// plan/term's own allowance. Used both for display (clamping the dropdown)
// and as the real server-side guard before ever creating a Stripe line
// item — the browser's count is never trusted on its own.
export function maxAvatarsFor(planType: "MID_MARKET" | "SMALL_BUSINESS", billingTerm: BillingTermKey): number {
  return planType === "MID_MARKET" ? midMarketByTerm[billingTerm].maxAvatars : smallBusinessByTerm[billingTerm].maxAvatars;
}

export function platformFeeCentsFor(planType: "MID_MARKET" | "SMALL_BUSINESS", billingTerm: BillingTermKey): number {
  return planType === "MID_MARKET" ? midMarketByTerm[billingTerm].priceCents : smallBusinessByTerm[billingTerm].priceCents;
}

// AI looks a client can make for each of their own avatars (owner's
// decision, 2026-12-20): `kept` is how many can exist at once (deleting one
// frees a slot), `perMonth` how many can be made in one billing period,
// counting looks later deleted. Corporate has no plan type of its own: it is
// the sales-assisted ENTERPRISE and admin-tracked LEGACY subscriptions.
// CREATOR is treated like Small Business. Each look costs about US$1.
export type AiLookLimits = { kept: number; perMonth: number };

export function aiLookLimitsFor(planType: string | null | undefined): AiLookLimits {
  switch (planType) {
    case "SMALL_BUSINESS":
    case "CREATOR":
      return { kept: 2, perMonth: 4 };
    case "MID_MARKET":
      return { kept: 5, perMonth: 10 };
    case "ENTERPRISE":
    case "LEGACY":
      return { kept: 20, perMonth: 40 };
    default:
      return { kept: 0, perMonth: 0 };
  }
}
