import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import type { AdminRole } from "@/app/generated/prisma/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { canViewVideoCosts } from "@/lib/admin/rbac";
import { COST_PERIOD_DAYS, getVideoCostReport, type CostPeriodDays } from "@/lib/admin/video-costs";
import { formatShortDate } from "@/lib/format";
import { ENGINE_LABEL, formatCents, formatDuration, videoTitle } from "@/lib/video-display";

export const dynamic = "force-dynamic";

const perMinute = (cents: number, seconds: number) => (seconds > 0 ? formatCents((cents / seconds) * 60) : "–");

export default async function AdminVideoCostsPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const session = await auth();
  if (!session?.user?.adminRole) notFound();
  if (!canViewVideoCosts(session.user.adminRole as AdminRole)) redirect("/admin");

  const requested = Number((await searchParams).days);
  const days: CostPeriodDays = (COST_PERIOD_DAYS as readonly number[]).includes(requested) ? (requested as CostPeriodDays) : 30;
  const report = await getVideoCostReport(days);
  const { totals } = report;
  const estimateGap =
    totals.estimateForActualCents > 0 ? Math.round((totals.actualCents / totals.estimateForActualCents - 1) * 100) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Video costs</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            What finished videos cost us in HeyGen charges, since {formatShortDate(report.since)}. Charges are read from
            HeyGen every 15 minutes; until then a video shows our estimate, marked with ~.
          </p>
        </div>
        <div className="flex gap-1" role="group" aria-label="Period">
          {COST_PERIOD_DAYS.map((d) => (
            <Button key={d} asChild size="sm" variant={d === days ? "default" : "outline"}>
              <Link href={`/admin/costs?days=${d}`} aria-current={d === days ? "page" : undefined}>
                {d} days
              </Link>
            </Button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Spend" value={formatCents(totals.costCents)} hint={`${totals.withActual} of ${totals.videos} videos are actual charges`} />
        <Stat label="Videos" value={String(totals.videos)} hint="Finished in this period" />
        <Stat label="Video length" value={totals.seconds > 0 ? formatDuration(totals.seconds) : "0s"} hint={`${perMinute(totals.costCents, totals.seconds)} per minute on average`} />
        <Stat
          label="Estimates vs actual"
          value={estimateGap === null ? "–" : `${estimateGap > 0 ? "+" : ""}${estimateGap}%`}
          hint={estimateGap === null ? "No actual charges yet" : "Actual charges compared with our estimates for the same videos"}
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">By quality</CardTitle>
          <CardDescription>Which avatar quality the money went on.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table
            head={["Quality", "Videos", "Length", "Per minute", "Cost"]}
            rows={report.byQuality.map((r) => [
              ENGINE_LABEL[r.engine],
              String(r.videos),
              r.seconds > 0 ? formatDuration(r.seconds) : "0s",
              perMinute(r.costCents, r.seconds),
              formatCents(r.costCents),
            ])}
            empty="No finished videos in this period."
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">By client</CardTitle>
          <CardDescription>Highest spend first.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table
            head={["Client", "Videos", "Length", "Cost"]}
            rows={report.byClient.map((r) => [
              <Link key={r.userId} href={`/admin/users/${r.userId}`} className="hover:underline">
                <span className="block font-medium">{r.client}</span>
                <span className="block text-xs text-muted-foreground">{r.email}</span>
              </Link>,
              String(r.videos),
              r.seconds > 0 ? formatDuration(r.seconds) : "0s",
              formatCents(r.costCents),
            ])}
            empty="No finished videos in this period."
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Recent videos</CardTitle>
          <CardDescription>The latest 50 finished videos.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table
            head={["Finished", "Client", "Video", "Quality", "Length", "Cost"]}
            rows={report.recent.map((v) => [
              formatShortDate(v.completedAt),
              v.client,
              <span key={v.id} className="block max-w-64 truncate">{videoTitle(v)}</span>,
              ENGINE_LABEL[v.engine],
              v.seconds != null ? formatDuration(v.seconds) : "–",
              v.costCents == null ? "–" : `${v.actual ? "" : "~"}${formatCents(v.costCents)}`,
            ])}
            empty="No finished videos in this period."
          />
        </CardContent>
      </Card>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium">{label}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-bold tabular-nums">{value}</div>
        <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
      </CardContent>
    </Card>
  );
}

// The last column (cost) is right-aligned.
function Table({ head, rows, empty }: { head: string[]; rows: React.ReactNode[][]; empty: string }) {
  if (rows.length === 0) return <p className="px-6 pb-6 text-sm text-muted-foreground">{empty}</p>;
  const last = head.length - 1;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-y bg-muted/50 text-left">
            {head.map((h, i) => (
              <th key={h} className={`px-4 py-2.5 font-medium text-muted-foreground ${i === last ? "text-right" : ""}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((cells, r) => (
            <tr key={r}>
              {cells.map((cell, i) => (
                <td key={i} className={`px-4 py-3 tabular-nums ${i === last ? "text-right" : ""}`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
