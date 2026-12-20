// Styles a client can start an AI look from (owner's brief, 2026-12-20): a
// short list they pick from, then edit the description if they like. Each
// description only changes the outfit and setting; the person stays the same.
// Seasonal styles carry a date window and drop off the list after it.
// Client-facing copy: plain, Australian spelling, no provider names.

// The Australian site has no lib/market.ts (the Canadian branch does and
// passes currentMarket().code); here the default is always Australia.
type MarketCode = "AU" | "CA";

export type LookPreset = {
  key: string;
  name: string;
  blurb: string;
  prompt: string;
  tag?: string;
  // Made for one country's site: listed first there, after the others elsewhere.
  market?: MarketCode;
  // ISO dates (inclusive), compared against today's date in UTC.
  showFrom?: string;
  showUntil?: string;
};

export const LOOK_PRESETS: LookPreset[] = [
  {
    key: "christmas-2026",
    name: "Classic Christmas",
    blurb: "Red jumper, tree and fairy lights.",
    tag: "For Christmas",
    showFrom: "2026-12-01",
    showUntil: "2027-01-07",
    prompt:
      "The same person wearing a smart red knit jumper with a subtle festive pattern, standing in a bright living room decorated for Christmas, with a softly lit Christmas tree and warm fairy lights out of focus behind them. Friendly, professional and cheerful.",
  },
  // Australian summer Christmas (owner's prompts, 2026-12-20).
  {
    key: "christmas-au-polished",
    market: "AU",
    name: "Aussie Christmas, polished",
    blurb: "Red linen shirt in summer light. Good for LinkedIn.",
    tag: "For Christmas",
    showFrom: "2026-12-01",
    showUntil: "2027-01-07",
    prompt:
      "The same person wearing a crisp, smart-casual red linen button-up shirt with sleeves neatly rolled to the forearms, standing in a sunlit, bright modern Australian living room. In the background, a softly lit Christmas tree with warm fairy lights and subtle native eucalyptus foliage is out of focus. Natural summer daylight streaming through a window, warm, approachable, professional, and cheerful, shot on a 50mm lens.",
  },
  {
    key: "christmas-au-relaxed",
    market: "AU",
    name: "Aussie Christmas, relaxed",
    blurb: "Festive linen shirt, golden afternoon sun. Good for social media.",
    tag: "For Christmas",
    showFrom: "2026-12-01",
    showUntil: "2027-01-07",
    prompt:
      "The same person wearing a relaxed festive red-and-white linen shirt, smiling warmly in a bright, airy Australian home decorated for Christmas. Softly blurred Christmas tree with warm fairy lights and native red bottlebrush accents in the background. Golden afternoon summer sunlight, candid, friendly, and cheerful.",
  },
  {
    key: "corporate-suit",
    name: "Corporate suit",
    blurb: "Tailored suit for formal updates.",
    prompt:
      "The same person wearing a well-fitted navy suit with a crisp white shirt, in a modern corporate office with glass walls and soft daylight. Confident and polished.",
  },
  {
    key: "smart-casual",
    name: "Smart casual",
    blurb: "Relaxed but tidy, good for most videos.",
    prompt:
      "The same person wearing a smart casual outfit: a plain light blue shirt with the sleeves neatly rolled, in a bright, modern workspace with plants. Approachable and relaxed.",
  },
  {
    key: "modern-office",
    name: "Modern office",
    blurb: "Open-plan office with natural light.",
    prompt:
      "The same person in business attire, in an open-plan modern office with large windows, natural light and colleagues' desks softly blurred in the background.",
  },
  {
    key: "bright-studio",
    name: "Bright studio",
    blurb: "Clean, plain backdrop with studio lighting.",
    prompt:
      "The same person wearing a simple dark top, in a clean photography studio with a plain light grey backdrop and soft, even studio lighting.",
  },
  {
    key: "outdoor-city",
    name: "Outdoor city",
    blurb: "On a city street, gently out of focus.",
    prompt:
      "The same person wearing a smart jacket, standing outdoors on a quiet city street on a sunny day, with buildings and trees gently out of focus behind them.",
  },
  {
    key: "home-office",
    name: "Home office",
    blurb: "Warm, tidy home office setting.",
    prompt:
      "The same person wearing a casual knit top, in a warm, tidy home office with a bookshelf, a desk lamp and a plant behind them.",
  },
];

export const LOOK_PROMPT_MAX = 500;
export const CUSTOM_LOOK_NAME = "Custom look";

function isoDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export function isPresetShown(preset: LookPreset, now: Date = new Date()): boolean {
  const day = isoDay(now);
  if (preset.showFrom && day < preset.showFrom) return false;
  if (preset.showUntil && day > preset.showUntil) return false;
  return true;
}

// The styles to offer today: seasonal ones first, and among those the ones
// made for this site's country first (Aussie Christmas on the Australian site).
export function visiblePresets(now: Date = new Date(), market: MarketCode = "AU"): LookPreset[] {
  const shown = LOOK_PRESETS.filter((p) => isPresetShown(p, now));
  // 0: seasonal, made for this country; 1: seasonal, any country;
  // 2: seasonal, made for another country; 3: everyday styles.
  const rank = (p: LookPreset) => (!p.tag ? 3 : p.market === market ? 0 : !p.market ? 1 : 2);
  return shown.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i).map(({ p }) => p);
}

export function findPreset(key: string | null | undefined): LookPreset | undefined {
  return key ? LOOK_PRESETS.find((p) => p.key === key) : undefined;
}
