import { describe, expect, it } from "vitest";
import { avatarVoiceShortcuts, estimateGeneration, splitVoiceName, formatDuration, isInProgress, videoTitle, wordCount } from "@/lib/video-display";
import { generateVideoSchema } from "@/lib/validations/video";

describe("estimateGeneration", () => {
  it("returns zeros for an empty script", () => {
    const e = estimateGeneration("   ", "AVATAR_III");
    expect(e.durationSeconds).toBe(0);
    expect(e.credits).toBe(0);
    expect(e.costCents).toBe(0);
  });

  it("scales with script length and engine rate", () => {
    const script = Array.from({ length: 150 }, () => "word").join(" "); // 1 minute at 150 wpm
    const cheap = estimateGeneration(script, "AVATAR_III");
    const dear = estimateGeneration(script, "AVATAR_IV");
    expect(cheap.durationSeconds).toBeCloseTo(60);
    expect(dear.costCents).toBeGreaterThan(cheap.costCents);
    expect(cheap.waitMinutesHigh).toBeGreaterThanOrEqual(cheap.waitMinutesLow);
  });
});

describe("display helpers", () => {
  it("formats durations", () => {
    expect(formatDuration(45)).toBe("45s");
    expect(formatDuration(125)).toBe("2m 05s");
  });

  it("counts words", () => {
    expect(wordCount("  hello   there world ")).toBe(3);
  });

  it("falls back to the script when a video has no title", () => {
    expect(videoTitle({ title: "My video", script: "x" })).toBe("My video");
    expect(videoTitle({ title: null, script: "First line\nSecond" })).toBe("First line");
    expect(videoTitle({ title: null, script: "" })).toBe("Untitled video");
  });

  it("knows which statuses are in progress", () => {
    expect(isInProgress("PENDING")).toBe(true);
    expect(isInProgress("PROCESSING")).toBe(true);
    expect(isInProgress("COMPLETED")).toBe(false);
    expect(isInProgress("FAILED")).toBe(false);
  });
});

describe("generateVideoSchema", () => {
  it("still accepts the original script-only body", () => {
    const parsed = generateVideoSchema.safeParse({ script: "Hello" });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.engine).toBe("avatar_iii");
  });

  it("accepts the new optional settings", () => {
    const parsed = generateVideoSchema.safeParse({
      script: "Hello",
      title: "Intro",
      aspectRatio: "9:16",
      resolution: "1080p",
      voiceId: "abc",
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects unsupported formats", () => {
    expect(generateVideoSchema.safeParse({ script: "Hi", aspectRatio: "3:2" }).success).toBe(false);
  });

  it("accepts 4k with the default engine (Avatar III)", () => {
    expect(generateVideoSchema.safeParse({ script: "Hi", resolution: "4k" }).success).toBe(true);
  });

  it("rejects 4k paired with any engine other than Avatar III", () => {
    expect(
      generateVideoSchema.safeParse({ script: "Hi", resolution: "4k", engine: "avatar_iv" }).success,
    ).toBe(false);
    expect(
      generateVideoSchema.safeParse({ script: "Hi", resolution: "4k", engine: "avatar_v" }).success,
    ).toBe(false);
  });
});

describe("avatarVoiceShortcuts", () => {
  const look = (name: string, defaultVoiceId: string | null) => ({ name, defaultVoiceId });

  it("lists own avatars before shared ones and marks which are shared", () => {
    const result = avatarVoiceShortcuts([
      { id: "s1", name: "Jodie", isPublic: true, looks: [look("Studio", "v-jodie")] },
      { id: "o1", name: "Neil McGregor", looks: [look("Office", "v-neil")] },
    ]);
    expect(result).toEqual([
      { voiceId: "v-neil", label: "Neil McGregor", voiceName: "Neil McGregor's voice", shared: false },
      { voiceId: "v-jodie", label: "Jodie", voiceName: "Jodie's voice", shared: true },
    ]);
  });

  it("names the look only when an avatar has more than one voice", () => {
    const result = avatarVoiceShortcuts([
      { id: "o1", name: "Chris", looks: [look("Casual", "v-1"), look("Formal", "v-2"), look("Formal 2", "v-2")] },
    ]);
    expect(result.map((r) => r.label)).toEqual(["Chris (Casual)", "Chris (Formal)"]);
    expect(result[0].voiceName).toBe("Chris's voice (Casual)");
  });

  it("doesn't repeat a voice already offered, keeping the own avatar", () => {
    const result = avatarVoiceShortcuts([
      { id: "s1", name: "Library Neil", isPublic: true, looks: [look("A", "v-same")] },
      { id: "o1", name: "Neil", looks: [look("B", "v-same")] },
    ]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ label: "Neil", shared: false });
  });

  it("skips looks without a voice", () => {
    expect(avatarVoiceShortcuts([{ id: "o1", name: "Photo", looks: [look("A", null)] }])).toEqual([]);
  });
});

describe("splitVoiceName", () => {
  it("splits a catalogue name into name and description", () => {
    expect(splitVoiceName("Francesca - Clear & Friendly")).toEqual({ title: "Francesca", description: "Clear & Friendly" });
  });

  it("keeps names without a description whole", () => {
    expect(splitVoiceName("Chill Brian")).toEqual({ title: "Chill Brian", description: null });
    expect(splitVoiceName(" - Odd")).toEqual({ title: "- Odd", description: null });
  });

  it("only splits at the first separator", () => {
    expect(splitVoiceName("Ana - Warm - Calm")).toEqual({ title: "Ana", description: "Warm - Calm" });
  });
});
