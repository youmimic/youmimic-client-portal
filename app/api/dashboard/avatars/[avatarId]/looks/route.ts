import { NextResponse } from "next/server";
import { requireUserId, readBody } from "@/lib/projects/http";
import { createAiLookSchema } from "@/lib/validations/ai";
import { createAiLook } from "@/lib/looks/ai-looks";
import { lookErrorResponse } from "@/lib/looks/http";
import { prepareReferenceImages, ReferenceImageError } from "@/lib/looks/reference-images";

// A client makes a new AI look for one of their own avatars. The safety check
// and the provider call can each take a while.
export const maxDuration = 90;

// Two body shapes: JSON (no photos, as the Christmas banner sends), or a form
// with the same JSON in a "data" field plus up to 3 "images" files.
async function readRequest(req: Request) {
  if (!(req.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
    const body = await readBody(req, createAiLookSchema);
    return "response" in body ? body : { data: body.data, files: [] as File[] };
  }
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return { response: NextResponse.json({ error: "Couldn't read the request." }, { status: 400 }) };
  }
  const raw = form.get("data");
  const body = await readBody(
    new Request(req.url, { method: "POST", body: typeof raw === "string" ? raw : "{}" }),
    createAiLookSchema,
  );
  if ("response" in body) return body;
  const files = form.getAll("images").filter((v): v is File => v instanceof File && v.size > 0);
  return { data: body.data, files };
}

export async function POST(req: Request, { params }: { params: Promise<{ avatarId: string }> }) {
  const userId = await requireUserId();
  if (userId instanceof NextResponse) return userId;

  const parsed = await readRequest(req);
  if ("response" in parsed) return parsed.response;

  let referenceImages: Buffer[];
  try {
    referenceImages = await prepareReferenceImages(parsed.files);
  } catch (err) {
    if (err instanceof ReferenceImageError) {
      return NextResponse.json({ error: err.message, code: "BAD_IMAGE" }, { status: 422 });
    }
    throw err;
  }

  const { avatarId } = await params;
  try {
    const { lookId } = await createAiLook(userId, avatarId, { ...parsed.data, referenceImages });
    return NextResponse.json({ ok: true, lookId }, { status: 201 });
  } catch (err) {
    return lookErrorResponse(err);
  }
}
