import { currentMarket } from "@/lib/market";
import { formatCents } from "@/lib/video-display";

// Australian GST, 10%. Every listed price in lib/pricing/plans.ts is
// GST-inclusive (the total itself never changes) — this only breaks out
// how much of that total is tax, the same backward calculation moneysmart.
// gov.au's GST calculator uses: base = total / 1.1, gst = total - base.
export const GST_RATE = 0.1;

export function gstBreakdownCents(totalCents: number): { baseCents: number; gstCents: number } {
  const baseCents = Math.round(totalCents / (1 + GST_RATE));
  return { baseCents, gstCents: totalCents - baseCents };
}

// e.g. "$453.64 + $45.36 GST" for a $499 total.
export function formatGstBreakdown(totalCents: number): string {
  const { baseCents, gstCents } = gstBreakdownCents(totalCents);
  return `${formatCents(baseCents)} + ${formatCents(gstCents)} GST`;
}

// The breakdown to show next to a price, or null on a site that doesn't
// charge GST (the Canadian site, where the price is the final price; see
// lib/market.ts). Callers leave the GST line out entirely when null.
export function gstNoteFor(totalCents: number): string | null {
  return currentMarket().chargesGst ? formatGstBreakdown(totalCents) : null;
}

// The small line under each price on the public pricing page.
export function pricingTaxLine(totalCents: number): string {
  const note = gstNoteFor(totalCents);
  return note ? `${note} incl.` : "No tax added at checkout";
}
