// auth.ts
import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import prisma from "@/lib/prisma";
import { userHasActiveSubscription } from "@/lib/subscription";
import { getSuspendedEnterpriseName } from "@/lib/enterprise-status";
import { authenticateUser } from "@/lib/auth/authenticate-user";
import { needsAccountRecheck } from "@/lib/auth/account-recheck";

export const { handlers, auth, signIn, signOut } = NextAuth({
  session: {
    strategy: "jwt",
  },
  providers: [
    Credentials({
      name: "Credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      authorize: (credentials, request) =>
        authenticateUser(credentials, request),
    }),
  ],
  callbacks: {
    async jwt({ token, user, trigger }) {
      if (user) {
        token.id = user.id;
        token.roles = user.roles ?? [];
        token.isEmailVerified = user.isEmailVerified ?? false;
        token.hasAcceptedLegal = user.hasAcceptedLegal ?? false;
        token.adminRole = user.adminRole ?? null;
        token.isSuspended = user.isSuspended ?? false;
        token.isEnterpriseSuspended = false;
        token.sessionVersion = user.sessionVersion ?? 1;
        token.clientModeEnabled = user.clientModeEnabled ?? true;

        // Populate subscription state at sign-in so proxy.ts can gate
        // /dashboard/bookings without a DB call on every request.
        const userId = user.id;
        if (userId) {
          token.hasActiveSubscription = await userHasActiveSubscription(userId);
        } else {
          token.hasActiveSubscription = false;
        }
      }

      // Re-read mutable account state (admin role, suspension, legal acceptance,
      // client mode, subscription, session version). Auth.js runs this callback
      // on every session check, which for a signed-in user is several times per
      // page view (proxy, header, page), so the result is reused for
      // ACCOUNT_RECHECK_MS (lib/auth/account-recheck.ts) via token.accountCheckedAt.
      // Sign-in and an explicit session.update() (trigger === "update": after
      // accepting the terms, checkout, switching client mode) always re-read.
      // Logged-out visitors have no session cookie, so Auth.js never calls this
      // and public pages make no database query for them.
      //
      // Revocation design: when an admin calls POST /api/admin/users/[id]/revoke-sessions,
      // the DB sessionVersion is incremented. The user's current JWT still holds the old
      // version. On the next re-read (within ACCOUNT_RECHECK_MS) this branch detects the
      // mismatch and returns null: Auth.js clears the cookie and the user must log in again.
      // Suspension and admin-role changes reach the session within the same window.
      const userId = token.id as string | undefined;
      const recheck = needsAccountRecheck({
        isSignIn: Boolean(user),
        trigger,
        checkedAt: token.accountCheckedAt,
        now: Date.now(),
      });
      if (userId && recheck) {
        const dbUser = await prisma.user.findUnique({
          where: { id: userId },
          select: {
            adminRole: true,
            isSuspended: true,
            sessionVersion: true,
            termsAcceptedAt: true,
            privacyPolicyAcceptedAt: true,
            clientModeEnabled: true,
          },
        });

        if (!dbUser) return null;

        const tokenVersion = (token.sessionVersion as number | undefined) ?? 1;
        if (dbUser.sessionVersion > tokenVersion) {
          // sessionVersion was incremented by an admin action — revoke this token.
          return null;
        }

        token.adminRole = dbUser.adminRole ?? null;
        token.hasAcceptedLegal = !!dbUser.termsAcceptedAt && !!dbUser.privacyPolicyAcceptedAt;
        token.isSuspended = dbUser.isSuspended;
        token.clientModeEnabled = dbUser.clientModeEnabled;
        token.isEnterpriseSuspended = dbUser.isSuspended
          ? false // individual suspension already covers the redirect; skip the extra query
          : (await getSuspendedEnterpriseName(userId)) !== null;
        token.sessionVersion = dbUser.sessionVersion;
        token.hasActiveSubscription = await userHasActiveSubscription(userId);
        token.accountCheckedAt = Date.now();
      }

      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.id as string;
        session.user.roles = (token.roles as string[]) ?? [];
        session.user.isEmailVerified = Boolean(token.isEmailVerified);
        session.user.hasActiveSubscription = Boolean(token.hasActiveSubscription);
        session.user.hasAcceptedLegal = Boolean(token.hasAcceptedLegal);
        session.user.adminRole = (token.adminRole as string | null | undefined) ?? null;
        session.user.isSuspended = Boolean(token.isSuspended);
        session.user.isEnterpriseSuspended = Boolean(token.isEnterpriseSuspended);
        session.user.sessionVersion = (token.sessionVersion as number | undefined) ?? 1;
        session.user.clientModeEnabled = (token.clientModeEnabled as boolean | undefined) ?? true;
      }

      return session;
    },
  },
  pages: {
    signIn: "/login",
  },
});
