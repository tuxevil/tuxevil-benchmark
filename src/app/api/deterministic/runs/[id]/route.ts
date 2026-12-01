import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth";
import {
  deleteDeterministicV2Run,
  getDeterministicV2Run,
  updateDeterministicV2Run,
} from "@/lib/deterministic-v2-store";
import { cancelDeterministicV2Run } from "@/lib/deterministic-v2-runner";

const patchSchema = z.object({
  publishToPublic: z.boolean().optional(),
  label: z.string().trim().min(1).max(120).optional(),
  family: z.string().trim().min(1).max(48).optional(),
});

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const denied = await requireAdmin("PATCH");
  if (denied) return denied;

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Expected JSON body." }, { status: 400 });
  }
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid update payload.", details: parsed.error.flatten() }, { status: 400 });
  }

  const existing = await getDeterministicV2Run(id);
  if (!existing) {
    return NextResponse.json({ error: "Run not found." }, { status: 404 });
  }

  const nextSummary = existing.summary ? { ...existing.summary } : null;
  if (nextSummary?.entry) {
    nextSummary.entry = {
      ...nextSummary.entry,
      label: parsed.data.label ?? nextSummary.entry.label,
      family: parsed.data.family ?? nextSummary.entry.family,
    };
  }
  if (nextSummary?.memory) {
    nextSummary.memory = {
      ...nextSummary.memory,
      label: parsed.data.label ?? nextSummary.memory.label,
      family: parsed.data.family ?? nextSummary.memory.family,
    };
  }

  const updated = await updateDeterministicV2Run(id, {
    publishToPublic: parsed.data.publishToPublic,
    label: parsed.data.label,
    family: parsed.data.family,
    summary: nextSummary,
  });

  return NextResponse.json({ run: updated });
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const denied = await requireAdmin("DELETE");
  if (denied) return denied;

  const { id } = await context.params;
  await cancelDeterministicV2Run(id).catch(() => undefined);
  const deleted = await deleteDeterministicV2Run(id);
  if (!deleted) {
    return NextResponse.json({ error: "Run not found." }, { status: 404 });
  }
  return NextResponse.json({ deleted: true, id });
}
