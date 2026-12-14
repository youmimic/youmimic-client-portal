// app/login/login-form.tsx
"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { signIn } from "next-auth/react";
import { X } from "lucide-react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";

import { loginSchema, type LoginInput } from "@/lib/validations/auth";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { ResendVerificationButton } from "@/components/auth/resend-verification-button";
import { signupsOpen } from "@/lib/signups";

export default function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [formError, setFormError] = useState("");
  const [showFormError, setShowFormError] = useState(true);
  const [showRegistered, setShowRegistered] = useState(true);
  const [showVerified, setShowVerified] = useState(true);
  const [showReset, setShowReset] = useState(true);
  const [showVerifyNotice, setShowVerifyNotice] = useState(true);
  // Set when a login fails only because the email isn't verified: the error
  // then offers a new verification link.
  const [needsVerification, setNeedsVerification] = useState(false);

  const verified = searchParams.get("verified");
  const registered = searchParams.get("registered");
  const reset = searchParams.get("reset");
  // "expired": a verification link that was used, expired or invalid
  // (api/verify-email). "unsent": signup worked but its email couldn't be
  // sent (api/register).
  const verifyNotice = searchParams.get("verify");
  const rawCallbackUrl = searchParams.get("callbackUrl") ?? "";
  const callbackUrl =
    rawCallbackUrl.startsWith("/") && !rawCallbackUrl.startsWith("//")
      ? rawCallbackUrl
      : "/dashboard";
  const prefillEmail = searchParams.get("email") ?? "";

  const form = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: prefillEmail,
      password: "",
    },
    mode: "onBlur",
  });

  async function onSubmit(values: LoginInput) {
    setFormError("");
    setShowFormError(true);
    setNeedsVerification(false);

    const result = await signIn("credentials", {
      email: values.email,
      password: values.password,
      redirect: false,
    });

    if (!result || result.error) {
      const code = result?.code ?? "";

      if (code.includes("email_not_verified")) {
        setFormError("Please verify your email before logging in. Can't find the email? Check your spam folder, or get a new link.");
        setNeedsVerification(true);
        return;
      }

      if (code.includes("account_suspended")) {
        router.push("/suspended?reason=account");
        return;
      }

      if (code.includes("enterprise_suspended")) {
        router.push("/suspended?reason=enterprise");
        return;
      }

      if (code.includes("rate_limited")) {
        setFormError("Too many login attempts. Please wait a few minutes and try again.");
        return;
      }

      setFormError("Invalid email or password.");
      return;
    }

    router.push(callbackUrl);
    router.refresh();
  }

  // No flex-1/items-center on <main> here on purpose — that stretches main
  // to fill all leftover space between the header and the (fairly tall)
  // marketing footer, then centers this short card within it, leaving a
  // large variable-sized gap right before the footer on most screens.
  // Fixed padding keeps a consistent, predictable gap instead.
  return (
    <main className="container mx-auto max-w-lg px-4 py-16 sm:py-24">
      <Card className="w-full">
        <CardHeader className="space-y-1">
          <CardTitle className="text-2xl">Log in</CardTitle>
          <CardDescription>
            Enter your email and password to access your account.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {(verifyNotice === "expired" || verifyNotice === "unsent") && showVerifyNotice && (
            <div
              role="status"
              className="flex items-start justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-300"
            >
              <div>
                <p>
                  {verifyNotice === "expired"
                    ? "That verification link has expired or has already been used. Enter your email below to get a new one."
                    : "Your account was created, but we couldn't send the verification email. Check your email address below, then send a new link."}
                </p>
                <ResendVerificationButton
                  getEmail={() => form.getValues("email")}
                  label="Send a new verification link"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowVerifyNotice(false)}
                aria-label="Dismiss verification message"
                className="shrink-0 rounded-sm p-1 text-amber-800 transition hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-amber-300 dark:hover:bg-amber-950/40"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {registered === "1" && verifyNotice !== "unsent" && showRegistered && (
            <div
              role="status"
              className="flex items-start justify-between gap-3 rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-700 dark:border-green-900 dark:bg-green-950/30 dark:text-green-400"
            >
              <p>
                {verified === "1"
                  ? "Account created successfully. You can log in now."
                  : "Account created successfully. Please check your email to verify your account."}
              </p>
              <button
                type="button"
                onClick={() => setShowRegistered(false)}
                aria-label="Dismiss registration success message"
                className="shrink-0 rounded-sm p-1 text-green-700 transition hover:bg-green-100 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-green-400 dark:hover:bg-green-950/40"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {verified === "1" && registered !== "1" && showVerified && (
            <div
              role="status"
              className="flex items-start justify-between gap-3 rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-700 dark:border-green-900 dark:bg-green-950/30 dark:text-green-400"
            >
              <p>Your email has been verified. You can now log in.</p>
              <button
                type="button"
                onClick={() => setShowVerified(false)}
                aria-label="Dismiss email verification success message"
                className="shrink-0 rounded-sm p-1 text-green-700 transition hover:bg-green-100 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-green-400 dark:hover:bg-green-950/40"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {reset === "1" && showReset && (
            <div
              role="status"
              className="flex items-start justify-between gap-3 rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-700 dark:border-green-900 dark:bg-green-950/30 dark:text-green-400"
            >
              <p>Your password has been reset. You can now log in.</p>
              <button
                type="button"
                onClick={() => setShowReset(false)}
                aria-label="Dismiss password reset success message"
                className="shrink-0 rounded-sm p-1 text-green-700 transition hover:bg-green-100 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-green-400 dark:hover:bg-green-950/40"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {formError && showFormError && (
            <div
              role="alert"
              className="flex items-start justify-between gap-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-400"
            >
              <div>
                <p>{formError}</p>
                {needsVerification && (
                  <ResendVerificationButton getEmail={() => form.getValues("email")} />
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowFormError(false)}
                aria-label="Dismiss login error message"
                className="shrink-0 rounded-sm p-1 text-red-700 transition hover:bg-red-100 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-red-400 dark:hover:bg-red-950/40"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}

          <Form {...form}>
            <form
              onSubmit={form.handleSubmit(onSubmit)}
              className="space-y-5"
              noValidate
            >
              <FormField
                control={form.control}
                name="email"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Email</FormLabel>
                    <FormControl>
                      <Input
                        type="email"
                        autoComplete="email"
                        placeholder="you@example.com"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="password"
                render={({ field }) => (
                  <FormItem>
                    <div className="flex items-center justify-between">
                      <FormLabel>Password</FormLabel>
                      <Link
                        href="/forgot-password"
                        className="text-sm font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground"
                      >
                        Forgot password?
                      </Link>
                    </div>
                    <FormControl>
                      <Input
                        type="password"
                        autoComplete="current-password"
                        placeholder="Enter your password"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <Button
                type="submit"
                className="w-full"
                disabled={form.formState.isSubmitting}
              >
                {form.formState.isSubmitting ? "Logging in..." : "Log in"}
              </Button>
            </form>
          </Form>

          {signupsOpen() && (
            <p className="text-center text-sm text-muted-foreground">
              Don&apos;t have an account?{" "}
              <Link
                href="/signup"
                className="font-medium text-foreground underline underline-offset-4"
              >
                Sign up
              </Link>
            </p>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
