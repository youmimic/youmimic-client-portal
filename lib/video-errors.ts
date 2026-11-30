// What a person sees when a video fails. The provider's own message is kept
// in the database (GeneratedVideo.errorMessage) for admins, but clients get a
// plain explanation instead: raw messages are technical, and some describe
// OUR provider account, not theirs. Every failure in production up to
// 2026-11-30 read "Insufficient credits. Purchase credit packs to continue.",
// which is our HeyGen balance, yet reads as if the client must buy credits.
export const VIDEO_FAILED_MESSAGE = "We couldn't make this video. Please try again, or contact us if it keeps happening.";

const ON_OUR_SIDE = /insufficient credits|credit pack|quota|rate limit|api key|unauthori[sz]ed|forbidden|internal server error|\b5\d\d\b/i;

export function friendlyVideoError(raw: string | null | undefined): string {
  if (raw && ON_OUR_SIDE.test(raw)) {
    return "We couldn't make this video because of a problem on our side. Please try again later, or contact us if it keeps happening.";
  }
  return VIDEO_FAILED_MESSAGE;
}

// Admins (when not presenting) see the provider's message as-is; everyone
// else sees the plain version.
export function videoErrorFor(raw: string | null | undefined, showTechnical: boolean): string {
  if (showTechnical && raw) return raw;
  return friendlyVideoError(raw);
}
