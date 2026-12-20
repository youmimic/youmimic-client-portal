import { z } from "zod";

// A topic, not a full prompt — kept short so this can't be used as a
// backdoor for arbitrary long-form generation unrelated to a video script.
export const generateScriptSchema = z.object({
  topic: z.string().trim().min(3).max(300),
});

export type GenerateScriptInput = z.infer<typeof generateScriptSchema>;

// A client's AI look request (lib/looks/ai-looks.ts). requestId is made by
// the dialog once per attempt, so a double-sent request can't be charged
// twice. referenceLookId is our own AvatarLook id, checked on the server.
export const createAiLookSchema = z.object({
  requestId: z.string().uuid(),
  presetKey: z.string().trim().max(60).nullable(),
  prompt: z.string().trim().min(10, "Describe the look in a few more words.").max(500, "Keep the description under 500 characters."),
  referenceLookId: z.string().trim().min(1).max(64),
  aspectRatio: z.enum(["16:9", "9:16"]),
  // Required (true) when photos are sent; checked in createAiLook.
  rightsConfirmed: z.boolean().optional(),
});

export type CreateAiLookInput = z.infer<typeof createAiLookSchema>;
