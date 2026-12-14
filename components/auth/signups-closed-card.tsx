import Link from "next/link";
import { Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SIGNUPS_CLOSED_MESSAGE } from "@/lib/signups";

const SALES_EMAIL = process.env.NEXT_PUBLIC_SALES_EMAIL ?? "sales@youmimic.com";

// Shown in place of the signup form and the logged-out checkout while
// NEXT_PUBLIC_SIGNUPS_CLOSED is set (see lib/signups.ts).
export function SignupsClosedCard() {
  return (
    // Both layouts that show this (signup, checkout) already render <main>.
    <div className="container mx-auto flex max-w-lg justify-center px-4 py-16 sm:py-24">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl">Signups opening soon</CardTitle>
          <CardDescription>{SIGNUPS_CLOSED_MESSAGE}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Button asChild className="w-full">
            <Link href="/contact">Contact us</Link>
          </Button>
          <Button asChild variant="outline" className="w-full">
            <a href={`mailto:${SALES_EMAIL}`}>
              <Mail className="h-4 w-4" aria-hidden="true" />
              {SALES_EMAIL}
            </a>
          </Button>
          <p className="pt-2 text-center text-sm text-muted-foreground">
            Already have an account?{" "}
            <Link href="/login" className="font-medium text-foreground underline underline-offset-4">
              Log in
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
