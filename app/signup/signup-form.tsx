"use client";

import { useState } from "react";
import { currentMarket } from "@/lib/market";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { X } from "lucide-react";
import { z } from "zod";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";

import { confirmPasswordSchema } from "@/lib/validations/signup-form";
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
import { LegalAcceptanceField } from "@/components/legal/legal-acceptance-field";
import { ResendVerificationButton } from "@/components/auth/resend-verification-button";

const signupFormSchema = confirmPasswordSchema.superRefine((data, ctx) => {
    if (data.password !== data.confirmPassword) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["confirmPassword"],
        message: "Passwords do not match",
      });
    }
    if (data.accountType === "BUSINESS") {
      const biz = (data.businessName ?? "").trim();
      if (biz.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["businessName"],
          message: "Business name is required",
        });
      }
    }
  });

type SignupFormInput = z.infer<typeof signupFormSchema>;

type RegisterResponse = {
  error?: string;
  fieldErrors?: Record<string, string[] | undefined>;
  message?: string;
  verificationEmailSent?: boolean;
  accountVerified?: boolean;
};

const KNOWN_FIELD_KEYS = new Set<keyof SignupFormInput>([
  "name",
  "email",
  "password",
  "confirmPassword",
  "accountType",
  "businessName",
  "acceptTerms",
  "termsLinkClicked",
  "acceptPrivacyPolicy",
  "privacyPolicyLinkClicked",
]);

export default function SignupForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [formError, setFormError] = useState("");
  const [showFormError, setShowFormError] = useState(true);
  // The email typed already has an account: the error links to log in and
  // offers a new verification link (in case it was never verified).
  const [accountExists, setAccountExists] = useState(false);
  const [existingAccountVerified, setExistingAccountVerified] = useState(false);

  const prefillEmail = searchParams.get("email") ?? "";
  const rawCallbackUrl = searchParams.get("callbackUrl") ?? "";
  const callbackUrl =
    rawCallbackUrl.startsWith("/") && !rawCallbackUrl.startsWith("//")
      ? rawCallbackUrl
      : "";

  const form = useForm<SignupFormInput>({
    resolver: zodResolver(signupFormSchema),
    defaultValues: {
      name: "",
      email: prefillEmail,
      password: "",
      confirmPassword: "",
      accountType: "BUSINESS",
      businessName: "",
      acceptTerms: false,
      termsLinkClicked: false,
      acceptPrivacyPolicy: false,
      privacyPolicyLinkClicked: false,
    },
    mode: "onBlur",
  });

  const acceptTerms = form.watch("acceptTerms");
  const acceptPrivacyPolicy = form.watch("acceptPrivacyPolicy");

  function handleAcceptTerms() {
    form.setValue("acceptTerms", true, {
      shouldValidate: true,
      shouldDirty: true,
      shouldTouch: true,
    });
    form.setValue("termsLinkClicked", true, {
      shouldValidate: true,
      shouldDirty: true,
      shouldTouch: true,
    });
    void form.trigger(["acceptTerms", "termsLinkClicked"]);
  }

  function handleAcceptPrivacyPolicy() {
    form.setValue("acceptPrivacyPolicy", true, {
      shouldValidate: true,
      shouldDirty: true,
      shouldTouch: true,
    });
    form.setValue("privacyPolicyLinkClicked", true, {
      shouldValidate: true,
      shouldDirty: true,
      shouldTouch: true,
    });
    void form.trigger(["acceptPrivacyPolicy", "privacyPolicyLinkClicked"]);
  }

  async function onSubmit(values: SignupFormInput) {
    setFormError("");
    setShowFormError(true);
    setAccountExists(false);

    const response = await fetch("/api/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        callbackUrl ? { ...values, callbackUrl } : values,
      ),
    });

    const data: RegisterResponse = await response.json().catch(() => ({}));

    if (!response.ok) {
      if (data.fieldErrors) {
        for (const [key, messages] of Object.entries(data.fieldErrors)) {
          if (!messages?.length) continue;
          if (KNOWN_FIELD_KEYS.has(key as keyof SignupFormInput)) {
            form.setError(key as keyof SignupFormInput, {
              type: "server",
              message: messages[0],
            });
          }
        }
      }

      setAccountExists(response.status === 409);
      setExistingAccountVerified(data.accountVerified === true);
      setFormError(data.error ?? "Unable to create your account.");
      return;
    }

    const loginParams = new URLSearchParams({ registered: "1" });
    // The account exists but its verification email failed: /login explains
    // and offers to send it again, with the email already filled in.
    if (data.verificationEmailSent === false) {
      loginParams.set("verify", "unsent");
      loginParams.set("email", values.email);
    }
    if (callbackUrl) loginParams.set("callbackUrl", callbackUrl);
    router.push(`/login?${loginParams.toString()}`);
    router.refresh();
  }

  // No flex-1/items-center/min-h-screen on <main> here on purpose — that
  // stretches main to fill all leftover space between the header and the
  // (fairly tall) marketing footer, then centers this card within it,
  // leaving a large variable-sized gap right before the footer on most
  // screens (confirmed on /login, reverted there for the same reason).
  // Fixed padding keeps a consistent, predictable gap instead.
  return (
    <main className="relative container mx-auto max-w-lg overflow-hidden px-4 py-16 sm:py-24">
      {/* Decorative only — same restrained radial-gradient technique already
          used on the marketing pages (e.g. app/(marketing)/contact/page.tsx),
          kept subtle and behind an opaque Card so it never affects text
          contrast. Blurred, aria-hidden, and non-interactive. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 -left-24 size-80 rounded-full bg-accent/20 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -right-24 size-80 rounded-full bg-primary/10 blur-3xl"
      />
      <Card className="relative w-full">
        <CardHeader className="space-y-1">
          <CardTitle className="text-2xl">Create account</CardTitle>
          <CardDescription>
            Sign up with your name, email, and password.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {formError && showFormError && (
            <div
              role="alert"
              className="flex items-start justify-between gap-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-400"
            >
              <div>
                <p>{formError}</p>
                {accountExists && (
                  <>
                    <p className="mt-2">
                      <Link
                        href={`/login?${new URLSearchParams({
                          email: form.getValues("email"),
                          ...(callbackUrl ? { callbackUrl } : {}),
                        }).toString()}`}
                        className="font-medium underline underline-offset-4"
                      >
                        Log in instead
                      </Link>
                    </p>
                    {!existingAccountVerified && (
                      <ResendVerificationButton
                        getEmail={() => form.getValues("email")}
                        label="Never got the verification email? Send a new link"
                      />
                    )}
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowFormError(false)}
                aria-label="Dismiss signup error message"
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
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Full name</FormLabel>
                    <FormControl>
                      <Input
                        type="text"
                        autoComplete="name"
                        placeholder="Your full name"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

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
                name="businessName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Business name</FormLabel>
                    <FormControl>
                      <Input
                        type="text"
                        autoComplete="organization"
                        placeholder="Your business name"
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
                    <FormLabel>Password</FormLabel>
                    <FormControl>
                      <Input
                        type="password"
                        autoComplete="new-password"
                        placeholder="Create a strong password"
                        aria-describedby="password-requirements"
                        {...field}
                      />
                    </FormControl>
                    {/* Mirrors lib/validations/auth.ts's passwordSchema exactly
                        — shown up front so validation isn't the first place
                        someone learns the rules. */}
                    <p id="password-requirements" className="text-xs text-muted-foreground">
                      At least 8 characters, with an uppercase letter, a lowercase letter,
                      and a number.
                    </p>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="confirmPassword"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Confirm password</FormLabel>
                    <FormControl>
                      <Input
                        type="password"
                        autoComplete="new-password"
                        placeholder="Confirm your password"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <LegalAcceptanceField
                label="Terms and Conditions"
                fileUrl={currentMarket().legalDocs.terms}
                accepted={acceptTerms ?? false}
                onAccept={handleAcceptTerms}
                error={
                  form.formState.errors.acceptTerms?.message ??
                  form.formState.errors.termsLinkClicked?.message
                }
              />

              <LegalAcceptanceField
                label="Privacy Policy"
                fileUrl={currentMarket().legalDocs.privacy}
                accepted={acceptPrivacyPolicy ?? false}
                onAccept={handleAcceptPrivacyPolicy}
                error={
                  form.formState.errors.acceptPrivacyPolicy?.message ??
                  form.formState.errors.privacyPolicyLinkClicked?.message
                }
              />

              <Button
                type="submit"
                className="w-full"
                disabled={form.formState.isSubmitting}
              >
                {form.formState.isSubmitting
                  ? "Creating account..."
                  : "Create account"}
              </Button>
            </form>
          </Form>

          <p className="text-center text-sm text-muted-foreground">
            Already have an account?{" "}
            <Link
              href="/login"
              className="font-medium text-foreground underline underline-offset-4"
            >
              Log in
            </Link>
          </p>
        </CardContent>
      </Card>
    </main>
  );
}
