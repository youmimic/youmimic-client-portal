import { currentMarket } from "@/lib/market";

// Shared display formatting for the customer portal. Dates use the
// Australian locale on both sites, so they read as 21 Sept 2026 rather than
// in a North American order. Money follows the site's market (lib/market.ts):
// AUD on the Australian site, CAD on the Canadian one.

export function formatDate(date: Date | string): string {
  return new Intl.DateTimeFormat("en-AU", { year: "numeric", month: "long", day: "numeric" }).format(new Date(date));
}

export function formatShortDate(date: Date | string): string {
  return new Intl.DateTimeFormat("en-AU", { year: "numeric", month: "short", day: "numeric" }).format(new Date(date));
}

export function formatCurrencyCents(cents: number): string {
  const { numberLocale, currency } = currentMarket();
  return new Intl.NumberFormat(numberLocale, { style: "currency", currency }).format(cents / 100);
}

// Plan prices: whole dollars, "$2,499 p/m". The Canadian site adds "CAD" so
// nobody reads it as US dollars.
export function formatPlanPrice(cents: number): string {
  const { numberLocale, currency, code } = currentMarket();
  const amount = new Intl.NumberFormat(numberLocale, {
    style: "currency",
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(cents / 100);
  return `${amount}${code === "CA" ? " CAD" : ""} p/m`;
}
