// Which country this deployment serves. The Australian and Canadian sites
// are two Vercel projects built from the same code; each one sets
// NEXT_PUBLIC_MARKET in its own environment variables (AU or CA), alongside
// its own database, Blob store, Stripe price IDs and EMAIL_FROM. Nothing here
// looks at the request's domain.
//
// Unset means Australia exactly as the site was before this setting existed:
// same prices, GST, logo and names. Setting it (to AU or CA) also turns on the
// region name after the logo and in the site and email sender names, so
// "You Mimic Australia" is one environment change away when wanted.
//
// NEXT_PUBLIC_ so client components can read it; Next inlines it at build
// time, which is fine because each project has its own build.

export type MarketCode = "AU" | "CA";

export type Market = {
  code: MarketCode;
  regionName: string;
  currency: "AUD" | "CAD";
  // Locale for money. Formatting CAD under en-AU prints "CA$", so each
  // currency uses its own country's locale. Dates stay en-AU everywhere
  // ("7 December 2026" reads the same in Canada).
  numberLocale: "en-AU" | "en-CA";
  ogLocale: "en_AU" | "en_CA";
  // Australian GST is shown as an inclusive breakdown and attached to
  // checkout as a Stripe tax rate. Canada launches without charging tax (the
  // price is the final price), so neither applies there. Once Canadian sales
  // pass CAD 30,000 in four quarters, GST/HST registration is required and
  // this needs real per-province handling.
  chargesGst: boolean;
  phoneExample: string;
};

const MARKETS: Record<MarketCode, Market> = {
  AU: {
    code: "AU",
    regionName: "Australia",
    currency: "AUD",
    numberLocale: "en-AU",
    ogLocale: "en_AU",
    chargesGst: true,
    phoneExample: "+61 4XX XXX XXX",
  },
  CA: {
    code: "CA",
    regionName: "Canada",
    currency: "CAD",
    numberLocale: "en-CA",
    ogLocale: "en_CA",
    chargesGst: false,
    phoneExample: "+1 604 XXX XXXX",
  },
};

function configuredMarket(): MarketCode | null {
  const value = process.env.NEXT_PUBLIC_MARKET;
  return value === "AU" || value === "CA" ? value : null;
}

export function currentMarket(): Market {
  return MARKETS[configuredMarket() ?? "AU"];
}

// The region shown after the logo and in the site and sender names, or null
// when NEXT_PUBLIC_MARKET is unset (the site as it was).
export function regionLabel(): string | null {
  const code = configuredMarket();
  return code ? MARKETS[code].regionName : null;
}

// "YouMimic" or "YouMimic Canada".
export function brandName(base = "YouMimic"): string {
  const region = regionLabel();
  return region ? `${base} ${region}` : base;
}
