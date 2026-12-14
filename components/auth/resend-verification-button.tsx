"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";

// "Resend verification email" for accounts that can't log in yet because
// their email isn't verified: shown on /login and after a signup "already
// exists" error. Asks api/verify-email/resend for a new link; the answer is
// the same whether or not the email has an account.
//
// `getEmail` reads the email at click time (the field may have changed since
// the message appeared). After each send the button waits a minute; the
// server also caps sends per address and per IP (lib/auth/email-send-limits.ts).
const COOLDOWN_SECONDS = 60;

export function ResendVerificationButton({
  getEmail,
  label = "Resend verification email",
}: {
  getEmail: () => string;
  label?: string;
}) {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [message, setMessage] = useState("");
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  async function resend() {
    const email = getEmail().trim();
    if (!email) {
      setState("error");
      setMessage("Enter your email address above first.");
      return;
    }
    setState("sending");
    setMessage("");
    try {
      const res = await fetch("/api/verify-email/resend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data: { message?: string; error?: string } = await res.json().catch(() => ({}));
      if (!res.ok) {
        setState("error");
        setMessage(data.error ?? "We couldn't send the email. Please try again.");
        return;
      }
      setState("sent");
      setCooldown(COOLDOWN_SECONDS);
      setMessage(data.message ?? "If that email has an account waiting to be verified, we've sent a new link.");
    } catch {
      setState("error");
      setMessage("We couldn't reach the server. Please try again.");
    }
  }

  return (
    <div className="mt-2 space-y-1">
      <button
        type="button"
        onClick={resend}
        disabled={state === "sending" || cooldown > 0}
        className="inline-flex items-center gap-1.5 font-medium underline underline-offset-4 disabled:opacity-60"
      >
        {state === "sending" && <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />}
        {state === "sent" ? (cooldown > 0 ? `Send another link (in ${cooldown}s)` : "Send another link") : label}
      </button>
      {message && (
        <p role="status" aria-live="polite">
          {message}
        </p>
      )}
    </div>
  );
}
