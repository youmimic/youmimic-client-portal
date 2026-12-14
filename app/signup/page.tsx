import { Suspense } from "react";
import SignupForm from "./signup-form";
import { noIndex } from "@/lib/seo";
import { signupsOpen } from "@/lib/signups";
import { SignupsClosedCard } from "@/components/auth/signups-closed-card";

export const metadata = {
  title: "Sign up | YouMimic",
  robots: noIndex,
};

export default function SignupPage() {
  if (!signupsOpen()) return <SignupsClosedCard />;
  return (
    <Suspense fallback={null}>
      <SignupForm />
    </Suspense>
  );
}
