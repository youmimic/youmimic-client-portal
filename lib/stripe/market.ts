import type Stripe from "stripe";
import { currentMarket, type MarketCode } from "@/lib/market";

// The Australian and Canadian sites share one Stripe account, and Stripe
// sends every event to every webhook endpoint, so each site also receives
// the other site's events. Every Checkout Session, Subscription and Customer
// this app creates is tagged with the site's market in its metadata; the
// webhook and the admin MRR figure skip anything tagged for the other site.
//
// Untagged means Australian: everything created before the Canadian site
// existed (and everything the Australian site created before this tag) has no
// tag, and none of it belongs to Canada.

export const MARKET_METADATA_KEY = "market";

type Metadata = Record<string, string> | Stripe.Metadata | null | undefined;

// Spread into the metadata of anything created in Stripe.
export function marketMetadata(): { market: MarketCode } {
  return { market: currentMarket().code };
}

export function marketOf(metadata: Metadata): MarketCode {
  return metadata?.[MARKET_METADATA_KEY] === "CA" ? "CA" : "AU";
}

export function belongsToThisSite(metadata: Metadata): boolean {
  return marketOf(metadata) === currentMarket().code;
}

// The metadata that says which site an event's object belongs to, for the
// event types the webhook acts on. Invoices carry a copy of their
// subscription's metadata. Anything else returns null, which counts as
// Australian.
export function eventMarketMetadata(event: Stripe.Event): Metadata {
  switch (event.type) {
    case "checkout.session.completed":
      return event.data.object.metadata;
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      return event.data.object.metadata;
    case "invoice.payment_succeeded":
    case "invoice.payment_failed":
      return event.data.object.parent?.subscription_details?.metadata ?? null;
    default:
      return null;
  }
}
