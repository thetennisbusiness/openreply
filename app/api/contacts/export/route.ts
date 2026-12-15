/**
 * GET /api/contacts/export
 *
 * Downloads a CSV (opens in Excel) with one row per person who interacted
 * with the workspace's Instagram accounts and how many times: comments, DMs
 * they sent, button taps and link clicks. More than 5 = "Very active".
 */
import { NextResponse } from "next/server";
import { getCurrentWorkspaceId } from "@/lib/auth";
import { prisma } from "@/lib/db/client";
import { hashRecipientId } from "@/lib/tracking/server";
import {
  buildContactActivity,
  contactsToCsv,
  type StoredWebhookEvent,
} from "@/lib/contacts/activity";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Link previews (Instagram/Facebook fetching the page) are not real clicks.
const BOT_AGENT = /facebookexternalhit|facebot|meta-externalagent|bot|crawler|spider|preview/i;
const PAGE = 1000;

export async function GET() {
  const workspaceId = await getCurrentWorkspaceId();
  if (!workspaceId) {
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401 }
    );
  }

  const accounts = await prisma.instagramAccount.findMany({
    where: { workspaceId },
    select: { instagramId: true },
  });
  const accountInstagramIds = accounts
    .map((a) => a.instagramId)
    .filter((id): id is string => Boolean(id));

  // Stored webhooks carry every comment, DM and button tap Meta delivered.
  // Only events for this workspace's accounts are kept by the parser.
  const webhookEvents: StoredWebhookEvent[] = [];
  let cursor: string | undefined;
  for (;;) {
    const batch = await prisma.webhookEvent.findMany({
      where: { object: "instagram" },
      select: { id: true, payload: true, createdAt: true },
      orderBy: { id: "asc" },
      take: PAGE,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    webhookEvents.push(...batch);
    if (batch.length < PAGE) break;
    cursor = batch[batch.length - 1].id;
  }

  const dmLogs = await prisma.dmLog.findMany({
    where: { workspaceId },
    select: {
      commenterId: true,
      commenterName: true,
      commentId: true,
      createdAt: true,
      automation: { select: { name: true } },
    },
  });

  const clicks = await prisma.linkClick.findMany({
    where: { workspaceId, recipientHash: { not: null } },
    select: { recipientHash: true, userAgent: true },
  });
  const clicksByRecipientHash = new Map<string, number>();
  for (const click of clicks) {
    if (!click.recipientHash) continue;
    if (click.userAgent && BOT_AGENT.test(click.userAgent)) continue;
    clicksByRecipientHash.set(
      click.recipientHash,
      (clicksByRecipientHash.get(click.recipientHash) ?? 0) + 1
    );
  }

  const rows = buildContactActivity({
    accountInstagramIds,
    webhookEvents,
    dmLogs: dmLogs.map((log) => ({
      commenterId: log.commenterId,
      commenterName: log.commenterName,
      commentId: log.commentId,
      campaignName: log.automation?.name ?? null,
      createdAt: log.createdAt,
    })),
    clicksByRecipientHash,
    hashRecipientId,
  });

  const date = new Date().toISOString().slice(0, 10);
  return new NextResponse(contactsToCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="instagram-contacts-${date}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
