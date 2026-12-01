import { auth } from "@/auth";
import { NextResponse } from "next/server";

const PROTECTED_PREFIXES = ["/dashboard", "/admin"];

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(prefix + "/");
}

export const proxy = auth(async (req) => {
  const { nextUrl } = req;
  const { pathname } = nextUrl;
  const session = req.auth;

  const isProtected = PROTECTED_PREFIXES.some((prefix) =>
    matchesPrefix(pathname, prefix),
  );

  if (isProtected && !session) {
    const loginUrl = new URL("/login", nextUrl.origin);
    loginUrl.searchParams.set("callbackUrl", pathname);
    return NextResponse.redirect(loginUrl);
  }

  if (session?.user) {
    const { user } = session;

    // Suspended users cannot access any protected route.
    // isSuspended is stamped into the JWT at sign-in and refreshed on update().
    // Suspended users are also blocked at the authorize() level, so this gate
    // catches sessions that were active before suspension was applied.
    if (isProtected && user.isSuspended) {
      const url = new URL("/suspended", nextUrl.origin);
      url.searchParams.set("reason", "account");
      return NextResponse.redirect(url);
    }

    // Same idea, but for enterprise-level suspension: catches sessions that
    // logged in before their enterprise was suspended (authorize() blocks new
    // logins, but an existing JWT is only re-checked on refresh, same as
    // isSuspended above).
    if (isProtected && user.isEnterpriseSuspended) {
      const url = new URL("/suspended", nextUrl.origin);
      url.searchParams.set("reason", "enterprise");
      return NextResponse.redirect(url);
    }

    // requireAcceptedLegal: every signed-in user must have accepted both the
    // Terms and the Privacy Policy before reaching any protected route,
    // regardless of how the account was created. Unlike the two admin
    // exemptions below, this one applies to admins too — no creation path
    // (including the admin-created-user flow) has ever collected consent,
    // so an admin account is just as likely to be missing it. Checked
    // before the /admin adminRole gate so an admin without an adminRole is
    // still sent here first rather than bounced to /dashboard and back.
    if (isProtected && (!user.hasAcceptedLegal)) {
      const url = new URL("/accept-terms", nextUrl.origin);
      url.searchParams.set("next", pathname);
      return NextResponse.redirect(url);
    }

    // Admin routes require an adminRole. Signed-in users without one get the
    // normal 404 page, so the admin area does not reveal that it exists. The
    // 404 itself comes from the admin layout and pages (notFound()), because a
    // rewrite from here can't be trusted to stay on this host: Auth.js points
    // nextUrl and req.url at the configured auth URL, which can be another
    // host (a preview deployment, another dev port), and a rewrite to another
    // host is proxied there. Letting the request through is safe: every
    // admin page and the admin layout check adminRole themselves.
    if (matchesPrefix(pathname, "/admin") && !user.adminRole) {
      return NextResponse.next();
    }

    // requireEmailVerified: /dashboard/avatars and /dashboard/videos both
    // require a verified email address — a video can only exist if it was
    // generated from an avatar, which already required verification, so
    // this is consistency (an unverified user can't have any videos to see
    // anyway) rather than a new restriction. Admins are exempt: these gates
    // exist to protect the consumer-facing generation flow, not to stop
    // staff from using the "Test avatar" admin action, which needs to reach
    // the same Avatar Studio route regardless of the admin's own
    // verification/billing state.
    if (
      (matchesPrefix(pathname, "/dashboard/avatars") ||
        matchesPrefix(pathname, "/dashboard/videos")) &&
      !user.isEmailVerified &&
      !user.adminRole
    ) {
      const url = new URL("/verify-email", nextUrl.origin);
      url.searchParams.set("next", pathname);
      return NextResponse.redirect(url);
    }

    // requireSubscription: /dashboard/bookings and the Avatar Studio
    // (/dashboard/avatars/[id]/studio) both require an active subscription.
    // hasActiveSubscription is written into the JWT at sign-in; undefined on
    // pre-migration tokens which are treated as false (fail closed). Same
    // admin exemption as above.
    const requiresSubscription =
      matchesPrefix(pathname, "/dashboard/bookings") ||
      /^\/dashboard\/avatars\/[^/]+\/studio(\/|$)/.test(pathname) ||
      matchesPrefix(pathname, "/dashboard/videos/projects");

    if (requiresSubscription && !user.hasActiveSubscription && !user.adminRole) {
      const url = new URL("/dashboard/billing", nextUrl.origin);
      url.searchParams.set("reason", "subscription-required");
      return NextResponse.redirect(url);
    }
  }

  return NextResponse.next();
});

export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt).*)",
  ],
};
