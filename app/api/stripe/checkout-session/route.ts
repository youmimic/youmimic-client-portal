import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/auth";
import prisma from "@/lib/prisma";
import stripe from "@/lib/stripe";
import { maxAvatarsFor } from "@/lib/pricing/plans";
import { gstTaxRates } from "@/lib/stripe/tax";
import { marketMetadata } from "@/lib/stripe/market";

// MID_MARKET/SMALL_BUSINESS both bill monthly regardless of the 12mo/24mo
// commitment term shown on the pricing page — the term only changes which
// price (monthly rate) applies, not the billing interval. See
// prisma/schema.prisma's BillingTerm enum comment.
function resolvePriceId(
  planType: "CREATOR" | "ENTERPRISE" | "MID_MARKET" | "SMALL_BUSINESS",
  billingTerm?: "MONTHLY_12" | "MONTHLY_24",
): string | undefined {
  switch (planType) {
    case "CREATOR":
      return process.env.STRIPE_CREATOR_PRICE_ID;
    case "ENTERPRISE":
      return process.env.STRIPE_ENTERPRISE_PRICE_ID;
    case "MID_MARKET":
      return billingTerm === "MONTHLY_24"
        ? process.env.STRIPE_MID_MARKET_24MO_PRICE_ID
        : process.env.STRIPE_MID_MARKET_12MO_PRICE_ID;
    case "SMALL_BUSINESS":
      return billingTerm === "MONTHLY_24"
        ? process.env.STRIPE_SMALL_BUSINESS_24MO_PRICE_ID
        : process.env.STRIPE_SMALL_BUSINESS_12MO_PRICE_ID;
  }
}

const checkoutSchema = z
  .object({
    planType: z.enum(["CREATOR", "ENTERPRISE", "MID_MARKET", "SMALL_BUSINESS"]),
    enterpriseId: z.string().optional(),
    billingTerm: z.enum(["MONTHLY_12", "MONTHLY_24"]).optional(),
    // Sanity cap only — the real limit is the plan/term's own allowance,
    // enforced below after billingTerm is known to be present (never trust
    // the browser's count beyond that).
    avatarCount: z.number().int().min(1).max(50).optional(),
  })
  .refine(
    (data) =>
      !(data.planType === "MID_MARKET" || data.planType === "SMALL_BUSINESS") ||
      data.billingTerm !== undefined,
    { message: "billingTerm is required for MID_MARKET and SMALL_BUSINESS", path: ["billingTerm"] },
  )
  .refine(
    (data) =>
      !(data.planType === "MID_MARKET" || data.planType === "SMALL_BUSINESS") ||
      data.avatarCount !== undefined,
    { message: "avatarCount is required for MID_MARKET and SMALL_BUSINESS", path: ["avatarCount"] },
  )
  .refine(
    (data) =>
      !(
        (data.planType === "MID_MARKET" || data.planType === "SMALL_BUSINESS") &&
        data.billingTerm &&
        data.avatarCount !== undefined
      ) || data.avatarCount <= maxAvatarsFor(data.planType, data.billingTerm),
    { message: "That many avatars isn't available on this plan.", path: ["avatarCount"] },
  );

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = checkoutSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 422 },
    );
  }

  const { planType, enterpriseId, billingTerm, avatarCount } = parsed.data;
  const needsAvatarStorage = planType === "MID_MARKET" || planType === "SMALL_BUSINESS";

  // MID_MARKET/SMALL_BUSINESS are personal (USER-owned) plans, same shape as
  // CREATOR — the marketing pricing page a self-serve visitor books from has
  // no notion of an Enterprise, and these tiers don't need one.
  const isPersonalPlan =
    planType === "CREATOR" || planType === "MID_MARKET" || planType === "SMALL_BUSINESS";

  if (planType === "ENTERPRISE") {
    if (!enterpriseId) {
      return NextResponse.json(
        { error: "enterpriseId is required for ENTERPRISE plan" },
        { status: 422 },
      );
    }
    const enterprise = await prisma.enterprise.findUnique({
      where: { id: enterpriseId },
    });
    if (!enterprise) {
      return NextResponse.json({ error: "Enterprise not found" }, { status: 404 });
    }
    if (enterprise.ownerUserId !== session.user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
  }

  if (isPersonalPlan) {
    // Only a real, actively-paying Enterprise-tier account blocks a personal
    // plan purchase — merely owning an Enterprise row isn't enough. A
    // sales-assisted trial (PLATFORM_FEE/LEGACY, no real Standard-tier
    // subscription) or an abandoned INCOMPLETE Enterprise checkout
    // shouldn't trap its owner out of ever self-serving a personal plan
    // (confirmed real case: a trial customer's placeholder Enterprise
    // blocked them from buying Small Business). TRIALING+ACTIVE mirrors
    // lib/subscription.ts's own definition of "really has this plan".
    const ownedEnterpriseWithActivePlan = await prisma.enterprise.findFirst({
      where: {
        ownerUserId: session.user.id,
        subscriptions: {
          some: { billingComponent: "STANDARD", status: { in: ["TRIALING", "ACTIVE"] } },
        },
      },
      select: { id: true },
    });
    if (ownedEnterpriseWithActivePlan) {
      return NextResponse.json(
        { error: "Enterprise accounts cannot subscribe to personal plans" },
        { status: 403 },
      );
    }
  }

  const priceId = resolvePriceId(planType, billingTerm);
  if (!priceId || priceId === "price_...") {
    return NextResponse.json(
      { error: "Plan price is not configured" },
      { status: 500 },
    );
  }

  const avatarStoragePriceId = process.env.STRIPE_AVATAR_STORAGE_PRICE_ID;
  if (needsAvatarStorage && !avatarStoragePriceId) {
    return NextResponse.json({ error: "Avatar pricing is not configured" }, { status: 500 });
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

  try {
    // billingComponent: STANDARD — must never reuse a Phase 1 avatar-billing
    // row's (PLATFORM_FEE / AVATAR_STORAGE) stripeCustomerId here.
    const existingSub = isPersonalPlan
      ? await prisma.subscription.findFirst({
          where: { userId: session.user.id, ownerType: "USER", billingComponent: "STANDARD" },
        })
      : await prisma.subscription.findFirst({
          where: { enterpriseId, ownerType: "ENTERPRISE", billingComponent: "STANDARD" },
        });

    let stripeCustomerId: string;

    if (existingSub?.stripeCustomerId) {
      stripeCustomerId = existingSub.stripeCustomerId;
      // A retry (e.g. the buyer went back after cancelling on Stripe's
      // page) could pick a different avatar count the second time —
      // refresh it on the existing placeholder row rather than leaving it
      // stuck at whatever was chosen on the first attempt.
      if (needsAvatarStorage) {
        await prisma.subscription.update({
          where: { id: existingSub.id },
          data: { avatarAllowance: avatarCount },
        });
      }
    } else {
      const user = await prisma.user.findUnique({
        where: { id: session.user.id },
        select: { name: true, email: true },
      });
      if (!user) {
        return NextResponse.json({ error: "User not found" }, { status: 404 });
      }

      const customer = await stripe.customers.create({
        email: user.email,
        name: user.name,
        metadata: {
          ...(isPersonalPlan ? { userId: session.user.id } : { enterpriseId: enterpriseId! }),
          ...marketMetadata(),
        },
      });
      stripeCustomerId = customer.id;

      await prisma.subscription.create({
        data: {
          ownerType: isPersonalPlan ? "USER" : "ENTERPRISE",
          userId: isPersonalPlan ? session.user.id : null,
          enterpriseId: planType === "ENTERPRISE" ? enterpriseId : null,
          stripeCustomerId,
          planType,
          billingTerm,
          avatarAllowance: needsAvatarStorage ? avatarCount : undefined,
          status: "INCOMPLETE",
        },
      });
    }

    // After checkout, send users to the session-refresh route so the JWT
    // is updated before they land on a subscription-gated page.
    // CREATOR plans go to bookings (the primary gated feature).
    // Every tier needs its avatar(s) filmed in a real capture session before
    // anything else is usable, so every tier lands on the booking prompt
    // after paying — not just CREATOR as before.
    const redirectAfterCheckout = "/dashboard/bookings";

    const taxRates = gstTaxRates();

    const checkoutSession = await stripe.checkout.sessions.create({
      customer: stripeCustomerId,
      mode: "subscription",
      // Platform-fee item first, avatar-storage second — handleSubscriptionUpsert
      // (app/api/stripe/webhook/route.ts) reads items.data[0] as "the" price/
      // product for this row, which should reflect the plan, not the add-on.
      line_items: needsAvatarStorage
        ? [
            { price: priceId, quantity: 1, tax_rates: taxRates },
            { price: avatarStoragePriceId!, quantity: avatarCount!, tax_rates: taxRates },
          ]
        : [{ price: priceId, quantity: 1, tax_rates: taxRates }],
      success_url: `${appUrl}/dashboard/checkout/success?redirect=${encodeURIComponent(redirectAfterCheckout)}`,
      cancel_url: `${appUrl}/dashboard/billing`,
      phone_number_collection: { enabled: true },
      billing_address_collection: "required",
      // optional: true since not every customer (e.g. a solo Creator-plan
      // user) has a business name to give.
      name_collection: { business: { enabled: true, optional: true } },
      metadata: {
        planType,
        userId: isPersonalPlan ? session.user.id : "",
        enterpriseId: planType === "ENTERPRISE" ? (enterpriseId ?? "") : "",
        ...marketMetadata(),
      },
      // The subscription (and its invoices) carry the site tag too, so the
      // other site's webhook skips their events (lib/stripe/market.ts).
      subscription_data: { metadata: marketMetadata() },
    });

    return NextResponse.json({ url: checkoutSession.url });
  } catch (error) {
    console.error("Checkout session error:", error);
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}
