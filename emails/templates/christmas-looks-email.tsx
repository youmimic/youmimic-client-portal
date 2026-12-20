// src/emails/templates/christmas-looks-email.tsx
// One-off announcement to clients (December 2026): Neil's Christmas message
// and the one-click Christmas look on the dashboard. Sent as a Resend
// broadcast; the HTML is rendered with Resend's merge tags for the first name
// and unsubscribe link (see the defaults below).
import { Button, Img, Link, Section, Text } from "@react-email/components";
import { EmailLayout } from "../components/email-layout";
import { brandConfig } from "../config";

type ChristmasLooksEmailProps = {
  firstName?: string;
  dashboardUrl: string;
  videoUrl: string;
  posterUrl: string;
  // Screenshot of the Christmas banner on the dashboard.
  bannerUrl: string;
  unsubscribeUrl?: string;
};

const text = { fontSize: "16px", lineHeight: "28px", color: "#333333", margin: "0 0 16px" } as const;

export function ChristmasLooksEmail({ firstName, dashboardUrl, videoUrl, posterUrl, bannerUrl, unsubscribeUrl }: ChristmasLooksEmailProps) {
  const c = brandConfig.colors;
  return (
    <EmailLayout
      previewText="A festive version of your avatar, ready in a few minutes."
      heading="Give your avatar a Christmas look"
      message="One click on your dashboard, ready in a few minutes."
      footerNote={
        <>
          You&apos;re receiving this because you have a YouMimic account.
          {unsubscribeUrl ? (
            <>
              {" "}
              <Link href={unsubscribeUrl} style={{ color: c.primary }}>
                Unsubscribe
              </Link>
            </>
          ) : null}
        </>
      }
    >
      <Text style={text}>Hi {firstName || "there"},</Text>
      <Text style={text}>I wanted to share something new with you before the holidays.</Text>

      <Section style={{ margin: "8px 0 8px" }}>
        <Link href={videoUrl}>
          <Img
            src={posterUrl}
            alt="Watch Neil's Christmas message"
            width="560"
            style={{ width: "100%", maxWidth: "560px", height: "auto", borderRadius: "12px", display: "block" }}
          />
        </Link>
      </Section>
      <Text style={{ ...text, margin: "0 0 24px", fontSize: "14px", textAlign: "center" }}>
        <Link href={videoUrl} style={{ color: c.primary, fontWeight: "700" }}>
          &#9654;&nbsp; Watch my Christmas message (8 seconds)
        </Link>
      </Text>

      <Text style={text}>
        I didn&apos;t film it. I gave my own avatar a festive look, a red jumper in a room with a Christmas tree, and made
        the video from that. My voice and face are the same; only the outfit and setting changed.
      </Text>
      <Text style={{ ...text, fontWeight: "700", margin: "0 0 8px" }}>You can now do the same with your avatar:</Text>
      <Text style={{ ...text, margin: "0 0 4px" }}>1. Log in to your dashboard.</Text>
      <Text style={{ ...text, margin: "0 0 4px" }}>
        2. Pick a Christmas style: a classic Christmas jumper, or one of two Aussie summer Christmas looks, polished for
        LinkedIn or relaxed for social media.
      </Text>
      <Text style={{ ...text, margin: "0 0 12px" }}>3. Click Make my Christmas look.</Text>
      <Section style={{ margin: "0 0 24px" }}>
        <Link href={dashboardUrl}>
          <Img
            src={bannerUrl}
            alt="The Christmas section on your dashboard: pick a style, then click Make my Christmas look"
            width="560"
            style={{ width: "100%", maxWidth: "560px", height: "auto", borderRadius: "10px", display: "block", border: "1px solid #EDEDED" }}
          />
        </Link>
        <Text style={{ fontSize: "13px", lineHeight: "20px", color: c.muted, margin: "8px 0 0", textAlign: "center" }}>
          This is what you&apos;ll see at the top of your dashboard.
        </Text>
      </Section>
      <Text style={text}>
        It&apos;s ready in a few minutes and works in every video you make, just like your other looks. If you like, you
        can add up to three photos, such as an outfit you own or your office as the background, and say how to use them.
      </Text>
      <Text style={text}>
        New looks are included with your plan, and the Christmas styles are available until 7 January. It&apos;s a nice
        way to send a personal message to your clients, staff or followers over the break.
      </Text>
      <Section style={{ margin: "8px 0 28px" }}>
        <Button
          href={dashboardUrl}
          style={{
            backgroundColor: c.primary,
            color: "#ffffff",
            borderRadius: "999px",
            padding: "16px 28px",
            fontSize: "16px",
            fontWeight: "700",
            textDecoration: "none",
            display: "inline-block",
          }}
        >
          Make my Christmas look
        </Button>
        <Text style={{ fontSize: "14px", lineHeight: "24px", color: c.muted, margin: "14px 0 0" }}>
          If the button doesn&apos;t work, copy this link into your browser:
          <br />
          <Link href={dashboardUrl} style={{ color: c.primary }}>
            {dashboardUrl}
          </Link>
        </Text>
      </Section>
      <Text style={text}>Merry Christmas, and thanks for being part of YouMimic this year.</Text>
      <Text style={{ ...text, margin: "0 0 8px" }}>
        Neil McGregor
        <br />
        YouMimic
      </Text>
    </EmailLayout>
  );
}
