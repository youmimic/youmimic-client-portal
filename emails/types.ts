// src/emails/types.ts
import type { ReactNode } from "react";

export type BaseEmailProps = {
  previewText: string;
  heading: string;
  message: string;
  actionLabel?: string;
  actionUrl?: string;
  // Text, or text with links (for example an unsubscribe link).
  footerNote?: ReactNode;
};

export type BrandConfig = {
  brandName: string;
  supportEmail: string;
  logoLightUrl: string;
  logoDarkUrl?: string;
  colors: {
    primary: string;
    bg: string;
    text: string;
    muted: string;
    accentSoft: string;
    secondary: string;
    brown: string;
  };
};