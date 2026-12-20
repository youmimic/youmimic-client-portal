import { NextResponse } from "next/server";
import { LookError } from "@/lib/looks/ai-looks";

export function lookErrorResponse(err: unknown): NextResponse {
  if (err instanceof LookError) {
    return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  }
  console.error("AI look API error", err);
  return NextResponse.json(
    { error: "Something went wrong on our side. Please try again.", code: "SERVER_ERROR" },
    { status: 500 },
  );
}
