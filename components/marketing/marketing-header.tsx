import Link from "next/link";
import { auth } from "@/auth";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { getStartedLink } from "@/lib/signups";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { SiteLogo } from "@/components/branding/site-logo";
import { MarketingNav } from "@/components/marketing/marketing-nav";
import { HEADER_HEIGHT } from "@/components/marketing/marketing-header-config";

export async function MarketingHeader() {
  const session = await auth();

  return (
    <header
      className="sticky top-0 z-50 border-b border-white/10 backdrop-blur"
      style={{ backgroundColor: "rgba(51,51,51,0.95)" }}
    >
      <div className={cn("mx-auto w-full flex items-center justify-between px-4 sm:px-6 lg:w-[90vw] lg:px-0", HEADER_HEIGHT)}>
        <SiteLogo
          forceVariant="dark"
          iconVariant="light"
          className="flex items-center h-6 w-auto sm:h-7 md:h-8"
        />

        <MarketingNav isLoggedIn={Boolean(session?.user)} />

        <div className="flex items-center gap-1">
          <div className="hidden items-center gap-1 sm:flex">
            <ThemeToggle className="text-white hover:!text-white hover:bg-white/10" />

            {session?.user ? (
              <Button size="sm" asChild>
                <Link href="/dashboard">Dashboard</Link>
              </Button>
            ) : (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  asChild
                  className="text-white hover:!text-white hover:bg-white/10"
                >
                  <Link href="/login">Sign in</Link>
                </Button>
                <Button size="sm" asChild>
                  <Link href={getStartedLink().href}>{getStartedLink().label}</Link>
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
