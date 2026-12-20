import { describe, expect, it } from "vitest";
import { appendSentence, mentionsPhotos } from "@/components/dashboard/avatar/reference-photos-field";

describe("photo description helpers", () => {
  it("adds a sentence after the description, within the limit", () => {
    expect(appendSentence("A red linen shirt.", "Use photo 1 as the background.", 500)).toBe(
      "A red linen shirt. Use photo 1 as the background.",
    );
    expect(appendSentence("   ", "Use photo 1 as the background.", 500)).toBe("Use photo 1 as the background.");
    expect(appendSentence("x".repeat(490), "Use photo 1 as the background.", 500)).toBeNull();
  });

  it("notices whether the description mentions the photos", () => {
    expect(mentionsPhotos("I'm wearing the outfit in photo 2.")).toBe(true);
    expect(mentionsPhotos("Use the Photos as a guide")).toBe(true);
    expect(mentionsPhotos("A red jumper by a Christmas tree")).toBe(false);
    expect(mentionsPhotos("A photographer's studio")).toBe(false);
  });
});
