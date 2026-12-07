// src/lib/mailer.ts
import "server-only";
import { brandName } from "@/lib/market";
import { resend } from "./resend";
import { VerifyEmailTemplate } from "@/emails/templates/verify-email";
import { ForgotPasswordEmail } from "@/emails/templates/forgot-password-email";
import { AdminWelcomeEmail } from "@/emails/templates/admin-welcome-email";
import { ContactNotificationEmail } from "@/emails/templates/contact-notification-email";
import { InviteEmail } from "@/emails/templates/invite-email";
import { SubscriptionStartedEmail } from "@/emails/templates/subscription-started-email";
import { SubscriptionChangedEmail } from "@/emails/templates/subscription-changed-email";
import { PaymentFailedEmail } from "@/emails/templates/payment-failed-email";
import { AdminBillingEventEmail } from "@/emails/templates/admin-billing-event-email";
import { CheckoutReminder2dEmail } from "@/emails/templates/checkout-reminder-2d-email";
import { CheckoutReminder7dEmail } from "@/emails/templates/checkout-reminder-7d-email";
import { BookingConfirmedEmail } from "@/emails/templates/booking-confirmed-email";
import { BookingReminderEmail } from "@/emails/templates/booking-reminder-email";
import type { ContactInput } from "@/lib/validations/contact";

type SendVerifyEmailParams = {
  to: string;
  name: string;
  verifyUrl: string;
  idempotencyKey: string;
};

type SendForgotPasswordEmailParams = {
  to: string;
  resetUrl: string;
};

function getFromEmail() {
  const emailFrom = process.env.EMAIL_FROM;

  if (!emailFrom) {
    throw new Error("EMAIL_FROM is not configured");
  }

  // "youmimic", or "youmimic Canada" on the Canadian site (lib/market.ts).
  return `${brandName("youmimic")} <${emailFrom}>`;
}

export async function sendVerifyEmail({
  to,
  name,
  verifyUrl,
  idempotencyKey,
}: SendVerifyEmailParams) {
  const from = getFromEmail();

  const { data, error } = await resend.emails.send(
    {
      from,
      to: [to],
      subject: "Verify your email",
      react: VerifyEmailTemplate({
        name,
        verifyUrl,
      }),
      tags: [{ name: "category", value: "email_verification" }],
    },
    {
      idempotencyKey: idempotencyKey,
    },
  );

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

export async function sendForgotPasswordEmail({
  to,
  resetUrl,
}: SendForgotPasswordEmailParams) {
  const from = getFromEmail();

  const { data, error } = await resend.emails.send(
    {
      from,
      to: [to],
      subject: "Reset your youmimic password",
      react: ForgotPasswordEmail({ resetUrl }),
      tags: [{ name: "category", value: "password_reset" }],
    },
    {
      idempotencyKey: `forgot-password/${to}`,
    },
  );

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

type SendAdminWelcomeEmailParams = {
  to: string;
  name: string;
  setPasswordUrl: string;
};

export async function sendAdminWelcomeEmail({
  to,
  name,
  setPasswordUrl,
}: SendAdminWelcomeEmailParams) {
  const from = getFromEmail();

  const { data, error } = await resend.emails.send(
    {
      from,
      to: [to],
      subject: "Your youmimic account is ready — set your password",
      react: AdminWelcomeEmail({ name, setPasswordUrl }),
      tags: [{ name: "category", value: "admin_welcome" }],
    },
    {
      idempotencyKey: `admin-welcome/${to}`,
    },
  );

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

export async function sendContactNotificationEmail(data: ContactInput) {
  const from = getFromEmail();
  const to = process.env.CONTACT_EMAIL ?? process.env.EMAIL_FROM;

  if (!to) {
    throw new Error("No recipient configured for contact notifications");
  }

  const { data: emailData, error } = await resend.emails.send({
    from,
    to: [to],
    subject: `New enquiry from the contact page: ${data.name} (${data.companyName})`,
    react: ContactNotificationEmail(data),
    tags: [{ name: "category", value: "contact_inquiry" }],
  });

  if (error) {
    throw new Error(error.message);
  }

  return emailData;
}

type SendInviteEmailParams = {
  to: string;
  inviterName: string;
  enterpriseName: string;
  acceptUrl: string;
  idempotencyKey: string;
};

export async function sendInviteEmail({
  to,
  inviterName,
  enterpriseName,
  acceptUrl,
  idempotencyKey,
}: SendInviteEmailParams) {
  const from = getFromEmail();

  const { data, error } = await resend.emails.send(
    {
      from,
      to: [to],
      subject: `You've been invited to join ${enterpriseName} on youmimic`,
      react: InviteEmail({ enterpriseName, inviterName, acceptUrl }),
      tags: [{ name: "category", value: "team_invite" }],
    },
    { idempotencyKey },
  );

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

type SendSubscriptionStartedEmailParams = {
  to: string;
  name: string;
  planLabel: string;
  dashboardUrl: string;
  bookingUrl: string;
  idempotencyKey: string;
};

export async function sendSubscriptionStartedEmail({
  to,
  name,
  planLabel,
  dashboardUrl,
  bookingUrl,
  idempotencyKey,
}: SendSubscriptionStartedEmailParams) {
  const from = getFromEmail();

  const { data, error } = await resend.emails.send(
    {
      from,
      to: [to],
      subject: "Your youmimic subscription is active",
      react: SubscriptionStartedEmail({ name, planLabel, dashboardUrl, bookingUrl }),
      tags: [{ name: "category", value: "subscription_started" }],
    },
    { idempotencyKey },
  );

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

type SendSubscriptionChangedEmailParams = {
  to: string;
  name: string;
  planLabel: string;
  canceled: boolean;
  billingUrl: string;
  idempotencyKey: string;
};

export async function sendSubscriptionChangedEmail({
  to,
  name,
  planLabel,
  canceled,
  billingUrl,
  idempotencyKey,
}: SendSubscriptionChangedEmailParams) {
  const from = getFromEmail();

  const { data, error } = await resend.emails.send(
    {
      from,
      to: [to],
      subject: canceled
        ? "Your youmimic subscription has been canceled"
        : "Your youmimic subscription was updated",
      react: SubscriptionChangedEmail({ name, planLabel, canceled, billingUrl }),
      tags: [{ name: "category", value: "subscription_changed" }],
    },
    { idempotencyKey },
  );

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

type SendPaymentFailedEmailParams = {
  to: string;
  name: string;
  portalUrl: string;
  idempotencyKey: string;
};

export async function sendPaymentFailedEmail({
  to,
  name,
  portalUrl,
  idempotencyKey,
}: SendPaymentFailedEmailParams) {
  const from = getFromEmail();

  const { data, error } = await resend.emails.send(
    {
      from,
      to: [to],
      subject: "Action needed: your youmimic payment failed",
      react: PaymentFailedEmail({ name, portalUrl }),
      tags: [{ name: "category", value: "payment_failed" }],
    },
    { idempotencyKey },
  );

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

type SendAdminBillingEventEmailParams = {
  to: string[];
  eventLabel: string;
  summary: string;
  detailsUrl: string;
  idempotencyKey: string;
};

// Sent to every BILLING_ADMIN+ admin in a single message (internal team
// distribution, not customer-facing — see lib/billing/system-events.ts for
// why exposing admin addresses to each other in the To: header is an
// accepted tradeoff here).
export async function sendAdminBillingEventEmail({
  to,
  eventLabel,
  summary,
  detailsUrl,
  idempotencyKey,
}: SendAdminBillingEventEmailParams) {
  const from = getFromEmail();

  const { data, error } = await resend.emails.send(
    {
      from,
      to,
      subject: `[youmimic billing] ${eventLabel}`,
      react: AdminBillingEventEmail({ eventLabel, summary, detailsUrl }),
      tags: [{ name: "category", value: "admin_billing_event" }],
    },
    { idempotencyKey },
  );

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

type SendCheckoutReminderEmailParams = {
  to: string;
  name: string;
  planLabel: string;
  priceDisplay: string;
  gstBreakdown: string;
  resumeUrl: string;
  idempotencyKey: string;
};

// Day-2 nudge for an abandoned guest Mid Market / Small Business checkout
// (lib/checkout/process-draft-lifecycle.ts, cron-driven). resumeUrl points
// back at the review page with the draft's id, which prefills the buyer's
// already-given details — see app/checkout/page.tsx.
export async function sendCheckoutReminder2dEmail({
  to,
  name,
  planLabel,
  priceDisplay,
  gstBreakdown,
  resumeUrl,
  idempotencyKey,
}: SendCheckoutReminderEmailParams) {
  const from = getFromEmail();

  const { data, error } = await resend.emails.send(
    {
      from,
      to: [to],
      subject: `Finish setting up your ${planLabel} plan`,
      react: CheckoutReminder2dEmail({ name, planLabel, priceDisplay, gstBreakdown, resumeUrl }),
      tags: [{ name: "category", value: "checkout_reminder_2d" }],
    },
    { idempotencyKey },
  );

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

// Day-7, final reminder for the same abandoned checkout — mentions the
// 30-day data-retention deadline so the buyer isn't surprised later.
export async function sendCheckoutReminder7dEmail({
  to,
  name,
  planLabel,
  priceDisplay,
  gstBreakdown,
  resumeUrl,
  idempotencyKey,
}: SendCheckoutReminderEmailParams) {
  const from = getFromEmail();

  const { data, error } = await resend.emails.send(
    {
      from,
      to: [to],
      subject: `Last reminder: your ${planLabel} plan is waiting`,
      react: CheckoutReminder7dEmail({ name, planLabel, priceDisplay, gstBreakdown, resumeUrl }),
      tags: [{ name: "category", value: "checkout_reminder_7d" }],
    },
    { idempotencyKey },
  );

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

type SendBookingLifecycleEmailParams = {
  to: string;
  name: string;
  dateDisplay: string;
  timeRange: string;
  locationSummary: string;
  capturesCount: number;
  prepareUrl: string;
  bookingsUrl: string;
  idempotencyKey: string;
};

// Sent once, synchronously, when an admin confirms a pending booking
// (app/api/admin/bookings/[id]/confirm/route.ts). idempotencyKey is
// booking-confirmed/${booking.id} — inherently unique, since the confirm
// route rejects re-confirming an already-confirmed booking.
export async function sendBookingConfirmedEmail({
  to,
  name,
  dateDisplay,
  timeRange,
  locationSummary,
  capturesCount,
  prepareUrl,
  bookingsUrl,
  idempotencyKey,
}: SendBookingLifecycleEmailParams) {
  const from = getFromEmail();

  const { data, error } = await resend.emails.send(
    {
      from,
      to: [to],
      subject: `Your capture session on ${dateDisplay} is confirmed`,
      react: BookingConfirmedEmail({
        name,
        dateDisplay,
        timeRange,
        locationSummary,
        capturesCount,
        prepareUrl,
        bookingsUrl,
      }),
      tags: [{ name: "category", value: "booking_confirmed" }],
    },
    { idempotencyKey },
  );

  if (error) {
    throw new Error(error.message);
  }

  return data;
}

// Cron-driven day-before reminder (see lib/bookings/process-reminders.ts).
// idempotencyKey is booking-reminder-24h/${booking.id}, stamped onto
// Booking.reminder24hSentAt by the caller so a daily rerun never double-sends.
export async function sendBookingReminderEmail({
  to,
  name,
  dateDisplay,
  timeRange,
  locationSummary,
  capturesCount,
  prepareUrl,
  bookingsUrl,
  idempotencyKey,
}: SendBookingLifecycleEmailParams) {
  const from = getFromEmail();

  const { data, error } = await resend.emails.send(
    {
      from,
      to: [to],
      subject: "Your capture session is tomorrow",
      react: BookingReminderEmail({
        name,
        dateDisplay,
        timeRange,
        locationSummary,
        capturesCount,
        prepareUrl,
        bookingsUrl,
      }),
      tags: [{ name: "category", value: "booking_reminder_24h" }],
    },
    { idempotencyKey },
  );

  if (error) {
    throw new Error(error.message);
  }

  return data;
}
