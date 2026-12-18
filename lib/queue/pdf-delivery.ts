import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { Automation, Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import {
  PDF_FOLLOW_CHECK_MS,
  PDF_FOLLOW_UP_MS,
  PDF_REPLY_THANKS,
  PDF_RESEND_COOLDOWN_MS,
  PDF_RETURN_MESSAGES,
  WEBSITE_REPLY_THANKS,
  pdfResourceKey,
  sharedWebsiteDomain,
} from "@/lib/campaigns/pdf-copy";
import {
  createInstagramContext,
  getUserFollowStatus,
  hasInstagramCredentials,
  sendDirectMessage,
  sendDirectMessageWithButton,
  sendDirectMessageWithLinkButton,
  sendPrivateReply,
  sendPrivateReplyWithButton,
  sendPrivateReplyWithLinkButton,
  type InstagramContext,
} from "@/lib/instagram/provider";
import { classifySendError, isConfirmedSendRejection } from "@/lib/instagram/delivery-errors";
import { buildTrackedUrl } from "@/lib/tracking/message";
import { hashRecipientId } from "@/lib/tracking/server";
import { FOLLOWUP_JOB_NAME, getDMQueue, type ProcessFollowUpJob, type ProcessMessageJob } from "./client";

export const PDF_BUTTON_PREFIX = "pdf:";
const MESSAGING_WINDOW_MS = 24 * 60 * 60_000;

type PdfCampaign = Automation & {
  instagramAccount: { instagramId: string };
  trackedLinks: { slug: string; destinationUrl: string }[];
};
type Thread = { instagramAccountId: string; userId: string };
type Comment = { commentId: string; postId: string };
type SendResult = { message_id: string };

function inThread<T>(thread: Thread, run: (tx: Prisma.TransactionClient) => Promise<T>) {
  return prisma.$transaction(async (tx) => {
    const key = JSON.stringify([thread.instagramAccountId, thread.userId]);
    // Serializes requests, taps, replies, and follow-ups for one inbox thread.
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    return run(tx);
  }, { timeout: 25_000, maxWait: 5000 });
}

async function recordOutbound(tx: Prisma.TransactionClient, thread: Thread, result: SendResult) {
  await tx.pdfOutbound.createMany({
    data: { instagramAccountId: thread.instagramAccountId, messageId: result.message_id },
    skipDuplicates: true,
  });
}

// The first lookup starts immediately. Only a follow confirmation button earns
// a second lookup. The absolute deadline is derived from Meta's tap time.
export async function confirmedPdfFollow({
  check,
  startedAt,
  retry,
}: {
  check: (signal: AbortSignal) => Promise<boolean | null>;
  startedAt: number;
  retry: boolean;
}) {
  const deadline = startedAt + PDF_FOLLOW_CHECK_MS;
  const initialBudget = Math.min(4000, deadline - Date.now());
  if (initialBudget <= 0) return false;
  if (await check(AbortSignal.timeout(initialBudget)) === true && Date.now() <= deadline) return true;
  if (!retry) return false;
  const midpoint = startedAt + PDF_FOLLOW_CHECK_MS / 2;
  if (midpoint > Date.now()) await sleep(midpoint - Date.now());
  const remaining = deadline - Date.now();
  return remaining > 0 &&
    await check(AbortSignal.timeout(remaining)) === true &&
    Date.now() <= deadline;
}

function queueFollowUp(data: ProcessFollowUpJob, due: Date) {
  return getDMQueue().add(FOLLOWUP_JOB_NAME, { ...data, pdfDelivery: true }, {
    delay: Math.max(0, due.getTime() - Date.now()),
    jobId: `pdf_followup_${data.automationId}_${data.userId}_${due.getTime()}`,
    removeOnComplete: true,
    removeOnFail: true,
    attempts: 1,
  });
}

type Request = {
  campaign: PdfCampaign;
  context: InstagramContext;
  userId: string;
  eventId: string;
  at: number;
  comment?: Comment;
  tap?: { requestId: string; follow: boolean; legacy?: boolean };
};

export async function processPdfRequest(request: Request): Promise<boolean> {
  const { campaign, context, userId, eventId, comment, tap } = request;
  const at = Math.min(request.at, Date.now());
  const link = campaign.trackedLinks[0];
  if (!link || !campaign.openingDmMessage || !campaign.followPromptMessage) return false;
  const thread = { instagramAccountId: campaign.instagramAccountId, userId };
  const where = { automationId_userId: { automationId: campaign.id, userId } };
  const resourceKey = pdfResourceKey(link.destinationUrl);
  const api = { context, instagramAccountId: campaign.instagramAccount.instagramId };
  const result = await inThread(thread, async (tx) => {
    const recipient = await tx.pdfRecipient.upsert({
      where: { instagramAccountId_userId: thread },
      create: thread,
      update: {},
    });
    const delivery = await tx.pdfDelivery.findUnique({ where });
    const hasPending = delivery?.requestId && delivery.requestedAt &&
      Date.now() - delivery.requestedAt.getTime() < MESSAGING_WINDOW_MS;

    if (tap?.legacy) {
      if (hasPending || delivery?.firstDeliveredAt) return null;
    } else if (tap) {
      if (!hasPending || tap.requestId !== delivery?.requestId) return null;
    } else if (hasPending || (delivery?.lastResentAt &&
      at - delivery.lastResentAt.getTime() < PDF_RESEND_COOLDOWN_MS)) {
      return null;
    }
    // The same webhook can be re-delivered after its queue job is gone.
    const claim = createHash("sha256").update(JSON.stringify(["pdf", thread, campaign.id, eventId])).digest("hex");
    const claimed = await tx.postbackDelivery.createMany({ data: { id: claim }, skipDuplicates: true });
    if (!claimed.count) return null;

    // Keep a campaign scoped to the first resource it has delivered. If its
    // link is edited, the existing recipient still has one sequence.
    const returning = await tx.pdfDelivery.findFirst({
      where: { ...thread, firstDeliveredAt: { not: null } },
      select: { automationId: true },
    });
    const sameResource = delivery?.firstDeliveredAt ? delivery : returning
      ? await tx.pdfDelivery.findFirst({
          where: { ...thread, resourceKey, firstDeliveredAt: { not: null } },
        })
      : null;
    if (!tap && sameResource?.lastResentAt &&
      at - sameResource.lastResentAt.getTime() < PDF_RESEND_COOLDOWN_MS) return null;
    if (sameResource && !tap) {
      await tx.pdfDelivery.updateMany({
        where: { ...thread, resourceKey, followUpAt: { not: null } },
        data: { followUpAt: null },
      });
    }

    const requestId = tap?.requestId ?? claim.slice(0, 24);
    const savePending = async () => {
      await tx.pdfDelivery.upsert({
        where,
        create: { ...thread, automationId: campaign.id, resourceKey, requestId, requestedAt: new Date(at) },
        update: { requestId, requestedAt: new Date(at) },
      });
    };
    const sendButton = (text: string, follow: boolean) => {
      const buttonTitle = follow ? "I'm following" : "Send it to me";
      const payload = `${PDF_BUTTON_PREFIX}${campaign.id}:${requestId}:${follow ? "follow" : "open"}`;
      return comment
        ? sendPrivateReplyWithButton({ ...api, ...comment, text, buttonTitle, payload })
        : sendDirectMessageWithButton({ ...api, userId, text, buttonTitle, payload });
    };

    try {
      if (!tap && !returning) {
        await recordOutbound(tx, thread, await sendButton(campaign.openingDmMessage!, false));
        await savePending();
        return { due: null };
      }
      const follows = await confirmedPdfFollow({
        check: (signal) => getUserFollowStatus({ context, recipientId: userId, signal }),
        startedAt: tap ? at : Date.now(),
        retry: tap?.follow === true,
      });
      if (!follows) {
        if (tap?.follow) {
          console.info("[PDF delivery] Follow unconfirmed", {
            campaignId: campaign.id, elapsedMs: Date.now() - at,
          });
        }
        await recordOutbound(tx, thread, await sendButton(campaign.followPromptMessage!, true));
        if (!tap || tap.legacy) await savePending();
        return { due: null };
      }

      const [existingFollower, newFollower] = campaign.dmMessage.split(/^[ \t]*\[AFTER FOLLOW\][ \t]*$/im);
      const text = returning
        ? PDF_RETURN_MESSAGES[recipient.returnCount % PDF_RETURN_MESSAGES.length]
        : (tap?.follow ? newFollower ?? existingFollower : existingFollower).trim();
      const url = buildTrackedUrl(link.slug, undefined, hashRecipientId(userId));
      const buttons = [{ title: campaign.linkButtonLabel || "Open my copy", url }];
      let sent;
      try {
        sent = comment
          ? await sendPrivateReplyWithLinkButton({ ...api, ...comment, text, buttons })
          : await sendDirectMessageWithLinkButton({ ...api, userId, text, buttons });
      } catch (error) {
        // Retry as text only for a confirmed rejection of the button template.
        if (!isConfirmedSendRejection(error) || !(error instanceof Error) ||
          !/template|button/i.test(error.message)) throw error;
        const message = `${text}\n${url}`;
        sent = comment
          ? await sendPrivateReply({ ...api, ...comment, message })
          : await sendDirectMessage({ ...api, userId, message });
      }
      const deliveredAt = new Date();
      const due = sameResource ? null : new Date(deliveredAt.getTime() + PDF_FOLLOW_UP_MS);
      await recordOutbound(tx, thread, sent);
      await tx.pdfDelivery.upsert({
        where,
        create: {
          ...thread, automationId: campaign.id, resourceKey,
          firstDeliveredAt: deliveredAt, lastDeliveredAt: deliveredAt,
          lastResentAt: sameResource ? deliveredAt : null, followUpAt: due,
        },
        update: {
          requestId: null, requestedAt: null,
          firstDeliveredAt: delivery?.firstDeliveredAt ?? deliveredAt,
          lastDeliveredAt: deliveredAt,
          lastResentAt: sameResource ? deliveredAt : null, followUpAt: due,
        },
      });
      if (returning) {
        await tx.pdfRecipient.update({
          where: { instagramAccountId_userId: thread },
          data: { returnCount: (recipient.returnCount + 1) % PDF_RETURN_MESSAGES.length },
        });
      }
      console.info("[PDF delivery] PDF sent", {
        campaignId: campaign.id, at: deliveredAt.toISOString(), ...(tap?.follow ? { elapsedMs: deliveredAt.getTime() - at } : {}),
      });
      return { due };
    } catch (error) {
      if (isConfirmedSendRejection(error)) throw error;
      // Commit the event claim on an uncertain send to avoid duplicate DMs.
      return { error: classifySendError(error) };
    }
  });

  if (!result) return false;
  if ("error" in result) throw result.error;
  if (result.due) {
    await queueFollowUp({
      instagramAccountId: api.instagramAccountId, accountConnectionId: thread.instagramAccountId,
      automationId: campaign.id, userId,
    }, result.due).catch((error) => console.error("[PDF delivery] Could not enqueue follow-up", error));
  }
  return true;
}

export async function processPdfResponse(data: ProcessMessageJob, campaignRequestIds: Set<string>) {
  if (!data.pdfMessage || !data.accountConnectionId) return false;
  const thread = { instagramAccountId: data.accountConnectionId, userId: data.senderId };
  const where = { instagramAccountId_messageId: { instagramAccountId: thread.instagramAccountId, messageId: data.messageId } };
  return inThread(thread, async (tx) => {
    const event = await tx.pdfMessage.findUnique({ where });
    if (!event) return false;
    if (event.processedAt) return event.automationId !== null;
    await tx.pdfDelivery.updateMany({
      where: { ...thread, firstDeliveredAt: { lte: event.occurredAt }, followUpAt: { gte: event.occurredAt } },
      data: { followUpAt: null },
    });

    const delivery = await tx.pdfDelivery.findFirst({
      where: {
        ...thread,
        lastDeliveredAt: { lte: event.occurredAt, gte: new Date(event.occurredAt.getTime() - MESSAGING_WINDOW_MS) },
        automation: { isActive: true },
      },
      orderBy: { lastDeliveredAt: "desc" },
      include: { automation: { include: { instagramAccount: true } } },
    });
    if (!delivery) return false;
    if ([...campaignRequestIds].some((id) => id !== delivery.automationId)) return false;
    if (campaignRequestIds.has(delivery.automationId) && delivery.automation.pdfMode !== "WEBSITE") return false;

    const { automation } = delivery;
    const website = automation.pdfMode === "WEBSITE";
    const domain = website ? sharedWebsiteDomain(data.messageText) : null;
    const now = new Date();
    await tx.pdfMessage.update({
      where,
      data: { automationId: automation.id, responseText: data.messageText || null, domain, processedAt: now },
    });
    if (delivery.thankedAt || (website && !domain) || !hasInstagramCredentials(automation.instagramAccount)) return true;
    const context = await createInstagramContext(automation.instagramAccount);
    try {
      await recordOutbound(tx, thread, await sendDirectMessage({
        context, instagramAccountId: data.instagramAccountId, userId: thread.userId,
        message: website ? WEBSITE_REPLY_THANKS : PDF_REPLY_THANKS,
      }));
    } catch (error) {
      if (isConfirmedSendRejection(error)) throw error;
      console.error("[PDF delivery] Acknowledgement delivery unconfirmed", automation.id);
    }
    await tx.pdfDelivery.update({
      where: { automationId_userId: { automationId: automation.id, userId: thread.userId } },
      data: { thankedAt: now },
    });
    return true;
  });
}

export async function processPdfFollowUp(data: ProcessFollowUpJob) {
  if (!data.accountConnectionId) return;
  const thread = { instagramAccountId: data.accountConnectionId, userId: data.userId };
  const where = { automationId_userId: { automationId: data.automationId, userId: data.userId } };
  const claimed = await inThread(thread, async (tx) => {
    const delivery = await tx.pdfDelivery.findUnique({
      where, include: { automation: { include: { instagramAccount: true } } },
    });
    if (!delivery?.followUpAt || !delivery.firstDeliveredAt || delivery.followUpAt.getTime() > Date.now()) return null;

    // Commit the claim before sending. Queue recovery or a restart can never
    // repeat a follow-up whose external delivery result may already be final.
    await tx.pdfDelivery.update({ where, data: { followUpAt: null } });
    const { automation } = delivery;
    if (!automation.isActive || !automation.followUpMessage ||
      !hasInstagramCredentials(automation.instagramAccount) ||
      Date.now() - delivery.firstDeliveredAt.getTime() >= MESSAGING_WINDOW_MS) return null;
    return { automation, message: automation.followUpMessage, deliveredAt: delivery.firstDeliveredAt };
  });
  if (!claimed) return;

  const { automation, message, deliveredAt } = claimed;
  try {
    const context = await createInstagramContext(automation.instagramAccount);
    const activity = await prisma.pdfMessage.findMany({
      where: { ...thread, occurredAt: { gte: deliveredAt, lte: new Date() } },
      select: { isEcho: true, messageId: true },
    });
    if (activity.some((event) => !event.isEcho)) return;
    if (activity.length) {
      const ownEchoes = await prisma.pdfOutbound.count({
        where: {
          instagramAccountId: thread.instagramAccountId,
          messageId: { in: activity.map(({ messageId }) => messageId) },
        },
      });
      if (ownEchoes !== activity.length) return;
    }

    const sent = await sendDirectMessage({
      context, instagramAccountId: data.instagramAccountId, userId: data.userId, message,
    });
    await prisma.$transaction(async (tx) => {
      await recordOutbound(tx, thread, sent);
      await tx.pdfDelivery.update({ where, data: { followUpSentAt: new Date() } });
    });
  } catch (error) {
    console.error("[PDF delivery] Follow-up delivery failed", automation.id, classifySendError(error));
  }
}

// Recover committed deliveries if Redis was offline at the time of scheduling.
export async function recoverPdfFollowUps() {
  const deliveries = await prisma.pdfDelivery.findMany({
    where: { followUpAt: { lte: new Date() } },
    select: {
      automationId: true, instagramAccountId: true, userId: true, followUpAt: true,
      automation: { select: { instagramAccount: { select: { instagramId: true } } } },
    },
    orderBy: { followUpAt: "asc" },
    take: 100,
  });
  await Promise.all(deliveries.map((delivery) => queueFollowUp({
    automationId: delivery.automationId, userId: delivery.userId,
    accountConnectionId: delivery.instagramAccountId,
    instagramAccountId: delivery.automation.instagramAccount.instagramId,
  }, delivery.followUpAt!)));
}
