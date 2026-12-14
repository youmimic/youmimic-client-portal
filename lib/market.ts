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
  // Public-site facts that differ by country. An empty list or null hides
  // the item on that site rather than showing the other country's details.
  offices: { city: string; address: string }[];
  abn: string | null;
  // The Terms of Business and Privacy Policy every signup, invite, checkout
  // and re-acceptance shows. public/ca/ holds copies of the Australian files
  // for now (owner's decision, 2026-12-14); Neil's Canadian versions replace
  // them under the same names, with no code change.
  legalDocs: { terms: string; privacy: string };
  // The privacy law we name on the AI Ethics page and at checkout, or null
  // to point to the Privacy Policy only.
  privacyFramework: string | null;
  // The Tasmanian "Proud Partner" licence mark on the homepage.
  showTasmanianMark: boolean;
  // Address wording on the filming-session booking forms. The cities each
  // site offers are in lib/validations/booking.ts (they are database values).
  bookingAddress: {
    cityOption: string;
    cityLabel: string;
    otherOption: string;
    townLabel: string;
    townPlaceholder: string;
    regionLabel: string;
    regionPlaceholder: string;
    postcodeLabel: string;
    postcodePlaceholder: string;
    multiLocationPlaceholder: string;
  };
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
    offices: [
      { city: "Hobart", address: "Level 5, 24 Davey Street, Tasmania 7008" },
      { city: "Brisbane", address: "79 McLachlan Street, Fortitude Valley, Queensland 4006" },
      { city: "Sydney", address: "Opening Soon" },
    ],
    abn: "39 695 563 627",
    legalDocs: { terms: "/terms-of-business.pdf", privacy: "/privacy-policy.pdf" },
    privacyFramework: "the Australian Privacy Principles",
    showTasmanianMark: true,
    bookingAddress: {
      cityOption: "Capital city",
      cityLabel: "Capital city",
      otherOption: "Regional / Other",
      townLabel: "Suburb / Town",
      townPlaceholder: "e.g. Newtown",
      regionLabel: "State / Territory",
      regionPlaceholder: "e.g. NSW",
      postcodeLabel: "Postcode",
      postcodePlaceholder: "e.g. 2042",
      multiLocationPlaceholder: "e.g. Sydney CBD office Mon–Tue, Melbourne HQ Wed–Thu…",
    },
  },
  CA: {
    code: "CA",
    regionName: "Canada",
    currency: "CAD",
    numberLocale: "en-CA",
    ogLocale: "en_CA",
    chargesGst: false,
    phoneExample: "+1 604 XXX XXXX",
    // Canadian offices, the Canadian Terms and Privacy Policy and the
    // privacy wording come from Neil. Until then nothing Australian shows.
    offices: [],
    abn: null,
    legalDocs: { terms: "/ca/terms-of-business.pdf", privacy: "/ca/privacy-policy.pdf" },
    privacyFramework: null,
    showTasmanianMark: false,
    // Filming in Canada is Vancouver, Toronto or another address (Neil,
    // 2026-12-14), mostly Western Canada.
    bookingAddress: {
      cityOption: "Vancouver or Toronto",
      cityLabel: "City",
      otherOption: "Other location",
      townLabel: "City / Town",
      townPlaceholder: "e.g. Kelowna",
      regionLabel: "Province",
      regionPlaceholder: "e.g. BC",
      postcodeLabel: "Postal code",
      postcodePlaceholder: "e.g. V1Y 6H2",
      multiLocationPlaceholder: "e.g. Vancouver office Mon–Tue, Toronto office Wed–Thu…",
    },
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

// The demo booking calendar on the contact page. Each site can point at its
// own sales team's Calendly event (NEXT_PUBLIC_CALENDLY_URL); unset keeps the
// Australian one.
export function calendlyUrl(): string {
  return process.env.NEXT_PUBLIC_CALENDLY_URL || "https://calendly.com/youmimic-sales/new-meeting?primary_color=4c9997";
}
