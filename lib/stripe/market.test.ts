import type Stripe from "stripe";
import { afterEach, describe, expect, it, vi } from "vitest";
import { belongsToThisSite, eventMarketMetadata, marketMetadata, marketOf } from "@/lib/stripe/market";

afterEach(() => {
  vi.unstubAllEnvs();
});

const event = (type: string, object: unknown) => ({ type, data: { object } }) as unknown as Stripe.Event;

describe("marketMetadata", () => {
  it("tags with AU when the market is unset, CA on the Canadian site", () => {
    vi.stubEnv("NEXT_PUBLIC_MARKET", "");
    expect(marketMetadata()).toEqual({ market: "AU" });
    vi.stubEnv("NEXT_PUBLIC_MARKET", "CA");
    expect(marketMetadata()).toEqual({ market: "CA" });
  });
});

describe("marketOf / belongsToThisSite", () => {
  it("treats untagged and unknown values as Australian", () => {
    expect(marketOf(null)).toBe("AU");
    expect(marketOf({})).toBe("AU");
    expect(marketOf({ market: "ca" })).toBe("AU");
    expect(marketOf({ market: "CA" })).toBe("CA");
  });

  it("Australian site owns untagged and AU, not CA", () => {
    vi.stubEnv("NEXT_PUBLIC_MARKET", "");
    expect(belongsToThisSite({})).toBe(true);
    expect(belongsToThisSite({ market: "AU" })).toBe(true);
    expect(belongsToThisSite({ market: "CA" })).toBe(false);
  });

  it("Canadian site owns only CA", () => {
    vi.stubEnv("NEXT_PUBLIC_MARKET", "CA");
    expect(belongsToThisSite({ market: "CA" })).toBe(true);
    expect(belongsToThisSite({ market: "AU" })).toBe(false);
    expect(belongsToThisSite(null)).toBe(false);
  });
});

describe("eventMarketMetadata", () => {
  it("reads a checkout session's and a subscription's own metadata", () => {
    expect(eventMarketMetadata(event("checkout.session.completed", { metadata: { market: "CA" } }))).toEqual({ market: "CA" });
    expect(eventMarketMetadata(event("customer.subscription.updated", { metadata: { market: "CA" } }))).toEqual({ market: "CA" });
    expect(eventMarketMetadata(event("customer.subscription.deleted", { metadata: { market: "AU" } }))).toEqual({ market: "AU" });
  });

  it("reads an invoice's copy of its subscription metadata", () => {
    const invoice = { parent: { subscription_details: { subscription: "sub_1", metadata: { market: "CA" } } } };
    expect(eventMarketMetadata(event("invoice.payment_failed", invoice))).toEqual({ market: "CA" });
    expect(eventMarketMetadata(event("invoice.payment_succeeded", { parent: null }))).toBeNull();
  });

  it("returns null for event types the webhook doesn't act on", () => {
    expect(eventMarketMetadata(event("customer.created", { metadata: { market: "CA" } }))).toBeNull();
  });
});
