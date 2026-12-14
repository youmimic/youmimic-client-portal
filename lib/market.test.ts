import { afterEach, describe, expect, it, vi } from "vitest";
import { brandName, currentMarket, regionLabel } from "@/lib/market";
import { formatCurrencyCents, formatPlanPrice } from "@/lib/format";
import { gstNoteFor, pricingTaxLine } from "@/lib/pricing/gst";
import { gstTaxRates } from "@/lib/stripe/tax";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("market unset (the Australian site as it was)", () => {
  it("keeps Australian money, GST and names", () => {
    vi.stubEnv("NEXT_PUBLIC_MARKET", "");
    expect(currentMarket().code).toBe("AU");
    expect(regionLabel()).toBeNull();
    expect(brandName()).toBe("YouMimic");
    expect(brandName("youmimic")).toBe("youmimic");
    expect(formatCurrencyCents(9900)).toBe("$99.00");
    expect(formatPlanPrice(249_900)).toBe("$2,499 p/m");
    expect(formatPlanPrice(499_900)).toBe("$4,999 p/m");
    expect(gstNoteFor(49_900)).toBe("$453.64 + $45.36 GST");
    expect(pricingTaxLine(49_900)).toBe("$453.64 + $45.36 GST incl.");
  });

  it("still attaches the GST tax rate at checkout", () => {
    vi.stubEnv("NEXT_PUBLIC_MARKET", "");
    vi.stubEnv("STRIPE_GST_TAX_RATE_ID", "txr_real");
    expect(gstTaxRates()).toEqual(["txr_real"]);
  });

  it("shows the same plan prices as before", async () => {
    vi.stubEnv("NEXT_PUBLIC_MARKET", "");
    const plans = await import("@/lib/pricing/plans");
    expect(plans.corporate.priceDisplay).toBe("$4,999 p/m");
    expect(plans.midMarketByTerm.MONTHLY_12.priceDisplay).toBe("$2,499 p/m");
    expect(plans.midMarketByTerm.MONTHLY_24.priceDisplay).toBe("$1,499 p/m");
    expect(plans.smallBusinessByTerm.MONTHLY_12.priceDisplay).toBe("$899 p/m");
    expect(plans.smallBusinessByTerm.MONTHLY_24.priceDisplay).toBe("$499 p/m");
  });
});

describe("market AU set explicitly", () => {
  it("adds the region name but changes nothing about money", () => {
    vi.stubEnv("NEXT_PUBLIC_MARKET", "AU");
    expect(regionLabel()).toBe("Australia");
    expect(brandName()).toBe("YouMimic Australia");
    expect(formatPlanPrice(249_900)).toBe("$2,499 p/m");
    expect(gstNoteFor(49_900)).not.toBeNull();
  });
});

describe("market CA (the Canadian site)", () => {
  it("uses CAD, the Canadian locale and the Canada name", () => {
    vi.stubEnv("NEXT_PUBLIC_MARKET", "CA");
    expect(currentMarket().currency).toBe("CAD");
    expect(regionLabel()).toBe("Canada");
    expect(brandName()).toBe("YouMimic Canada");
    expect(brandName("youmimic")).toBe("youmimic Canada");
    // en-CA prints CAD as "$", not "CA$".
    expect(formatCurrencyCents(9900)).toBe("$99.00");
    expect(formatPlanPrice(249_900)).toBe("$2,499 CAD p/m");
  });

  it("shows no GST and never attaches the tax rate, even if the variable is set", () => {
    vi.stubEnv("NEXT_PUBLIC_MARKET", "CA");
    vi.stubEnv("STRIPE_GST_TAX_RATE_ID", "txr_copied_over");
    expect(gstNoteFor(49_900)).toBeNull();
    expect(pricingTaxLine(49_900)).toBe("No tax added at checkout");
    expect(gstTaxRates()).toBeUndefined();
  });

  it("shows the same numbers in CAD on the plans", async () => {
    vi.stubEnv("NEXT_PUBLIC_MARKET", "CA");
    const plans = await import("@/lib/pricing/plans");
    expect(plans.midMarketByTerm.MONTHLY_12.priceCents).toBe(249_900);
    expect(plans.midMarketByTerm.MONTHLY_12.priceDisplay).toBe("$2,499 CAD p/m");
    expect(plans.corporate.priceDisplay).toBe("$4,999 CAD p/m");
  });

  it("ignores values it doesn't know", () => {
    vi.stubEnv("NEXT_PUBLIC_MARKET", "ca");
    expect(currentMarket().code).toBe("AU");
    expect(regionLabel()).toBeNull();
  });
});

describe("public-site facts", () => {
  it("Australian site keeps its offices, ABN, legal PDFs and the Tasmanian mark", async () => {
    vi.stubEnv("NEXT_PUBLIC_MARKET", "");
    const m = currentMarket();
    expect(m.offices.map((o) => o.city)).toEqual(["Hobart", "Brisbane", "Sydney"]);
    expect(m.abn).toBe("39 695 563 627");
    expect(m.legalDocs).toEqual({ terms: "/terms-of-business.pdf", privacy: "/privacy-policy.pdf" });
    expect(m.privacyFramework).toBe("the Australian Privacy Principles");
    expect(m.showTasmanianMark).toBe(true);
    const fs = await import("node:fs");
    for (const doc of Object.values(m.legalDocs)) expect(fs.existsSync(`public${doc}`)).toBe(true);
  });

  it("Canadian site shows nothing Australian and uses its own legal PDF paths", () => {
    vi.stubEnv("NEXT_PUBLIC_MARKET", "CA");
    const m = currentMarket();
    expect(m.offices).toEqual([]);
    expect(m.abn).toBeNull();
    expect(m.privacyFramework).toBeNull();
    expect(m.showTasmanianMark).toBe(false);
    expect(m.legalDocs.terms.startsWith("/ca/")).toBe(true);
    expect(m.legalDocs.privacy.startsWith("/ca/")).toBe(true);
  });

  it("Canadian legal PDFs exist, so signup and checkout never link to a missing file", async () => {
    vi.stubEnv("NEXT_PUBLIC_MARKET", "CA");
    const fs = await import("node:fs");
    for (const doc of Object.values(currentMarket().legalDocs)) expect(fs.existsSync(`public${doc}`)).toBe(true);
  });

  it("Canadian structured data has no Australian tax ID or offices", async () => {
    vi.stubEnv("NEXT_PUBLIC_MARKET", "CA");
    const { organizationJsonLd } = await import("@/lib/seo");
    const json = JSON.parse(JSON.stringify(organizationJsonLd()));
    expect(json.taxID).toBeUndefined();
    expect(json.location).toBeUndefined();
    vi.stubEnv("NEXT_PUBLIC_MARKET", "");
    const au = organizationJsonLd();
    expect(au.taxID).toBe("39 695 563 627");
    expect(au.location).toHaveLength(2);
  });
});
