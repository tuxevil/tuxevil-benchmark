import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { cancelDeterministicV2Run } from "@/lib/deterministic-v2-runner";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const denied = await requireAdmin("POST");
  if (denied) return denied;

  const { id } = await context.params;
  const run = await cancelDeterministicV2Run(id);
  if (!run) {
    return NextResponse.json({ error: "Run not found." }, { status: 404 });
  }
  return NextResponse.json({ run });
}
