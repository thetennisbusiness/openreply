/**
 * Handles Facebook Page webhooks for BTTB: a keyword comment on a Page post
 * gets the campaign's public reply (rotating, like Instagram) and one
 * Messenger private reply with the campaign's Facebook text. A Messenger
 * message with a keyword (campaigns with the DM trigger on) gets the same
 * text. Runs inside the webhook request: Facebook volume is low.
 *
 * Facebook has no API to check whether someone follows the Page, so there is
 * no follow gate here: what the Facebook text says is what they get.
 */
import { prisma } from "@/lib/db/client";
import { Prisma } from "@/app/generated/prisma/client";
import { decryptToken } from "@/lib/meta/oauth";
import { matchKeywords } from "@/lib/utils/keyword-matcher";
import {
  getGrantedPages,
  replyToFacebookComment,
  sendFacebookMessage,
  sendFacebookPrivateReply,
  type FacebookPage,
} from "@/lib/facebook/client";
import {
  parseFacebookCommentEvents,
  parseFacebookMessageEvents,
  personalizeFacebookText,
} from "@/lib/facebook/webhook";

interface PageOwner {
  page: FacebookPage;
  workspaceId: string;
  instagramAccountId: string;
}

const CACHE_MS = 10 * 60 * 1000;
let cache: { at: number; owners: PageOwner[] } | null = null;

async function findPageOwners(): Promise<PageOwner[]> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.owners;
  const accounts = await prisma.instagramAccount.findMany({
    where: { provider: "META", metaLogin: "UNIFIED" },
    select: { id: true, workspaceId: true, accessToken: true },
  });
  const owners: PageOwner[] = [];
  for (const account of accounts) {
    try {
      const pages = await getGrantedPages(decryptToken(account.accessToken));
      for (const page of pages) {
        owners.push({ page, workspaceId: account.workspaceId, instagramAccountId: account.id });
      }
    } catch {
      // A token without Page permissions simply owns no Page.
    }
  }
  cache = { at: Date.now(), owners };
  return owners;
}

export async function getFacebookPageOwners(): Promise<PageOwner[]> {
  cache = null;
  return findPageOwners();
}

type Campaign = {
  id: string;
  keywords: string[];
  matchAnyWord: boolean;
  wholeWordMatch: boolean;
  facebookMessage: string | null;
  publicReplyEnabled: boolean;
  publicReplyMessages: string[];
  publicReplyMessage: string | null;
};

function firstMatch(campaigns: Campaign[], text: string) {
  for (const c of campaigns) {
    const m = c.matchAnyWord
      ? { matched: true, matchedKeyword: null }
      : matchKeywords(text, c.keywords, c.wholeWordMatch);
    if (m.matched) return { campaign: c, keyword: m.matchedKeyword };
  }
  return null;
}

function pickPublicReply(c: Campaign): string | null {
  if (!c.publicReplyEnabled) return null;
  const list = c.publicReplyMessages.filter((m) => m.trim());
  if (list.length) return list[Math.floor(Math.random() * list.length)];
  return c.publicReplyMessage?.trim() || null;
}

/** Claims the comment/message once. False when it was already handled. */
async function claim(data: Prisma.DmLogUncheckedCreateInput): Promise<boolean> {
  try {
    await prisma.dmLog.create({ data });
    return true;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return false;
    }
    throw error;
  }
}

function errorText(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).slice(0, 500);
}

export async function processFacebookWebhook(payload: unknown): Promise<void> {
  const comments = parseFacebookCommentEvents(payload);
  const messages = parseFacebookMessageEvents(payload);
  if (!comments.length && !messages.length) return;

  const owners = await findPageOwners();

  for (const event of comments) {
    const owner = owners.find((o) => o.page.id === event.pageId);
    if (!owner) continue;
    const campaigns = await prisma.automation.findMany({
      where: {
        workspaceId: owner.workspaceId,
        isActive: true,
        matchAnyPost: true,
        facebookMessage: { not: null },
      },
      orderBy: { createdAt: "asc" },
    });
    const hit = firstMatch(campaigns.filter((c) => c.facebookMessage?.trim()), event.text);
    if (!hit) continue;
    const commentId = `fb:${event.commentId}`;
    const claimed = await claim({
      workspaceId: owner.workspaceId,
      automationId: hit.campaign.id,
      instagramAccountId: owner.instagramAccountId,
      commenterId: `fb:${event.fromId}`,
      commenterName: event.fromName ? `${event.fromName} (Facebook)` : "(Facebook)",
      commentText: event.text.slice(0, 1000),
      commentId,
      matchedKeyword: hit.keyword,
      status: "PENDING",
    });
    if (!claimed) continue;

    let publicReplySentAt: Date | null = null;
    let publicReplyError: string | null = null;
    const publicReply = pickPublicReply(hit.campaign);
    if (publicReply) {
      try {
        await replyToFacebookComment(owner.page, event.commentId, publicReply);
        publicReplySentAt = new Date();
      } catch (error) {
        publicReplyError = errorText(error);
      }
    }

    try {
      await sendFacebookPrivateReply(
        owner.page,
        event.commentId,
        personalizeFacebookText(hit.campaign.facebookMessage as string, event.fromName)
      );
      await prisma.dmLog.update({
        where: { automationId_commentId: { automationId: hit.campaign.id, commentId } },
        data: { status: "SENT", dmSentAt: new Date(), attempts: 1, publicReplySentAt, publicReplyError },
      });
    } catch (error) {
      await prisma.dmLog.update({
        where: { automationId_commentId: { automationId: hit.campaign.id, commentId } },
        data: { status: "FAILED", attempts: 1, errorMessage: errorText(error), publicReplySentAt, publicReplyError },
      });
    }
  }

  for (const event of messages) {
    const owner = owners.find((o) => o.page.id === event.pageId);
    if (!owner) continue;
    const campaigns = await prisma.automation.findMany({
      where: {
        workspaceId: owner.workspaceId,
        isActive: true,
        dmTriggerEnabled: true,
        facebookMessage: { not: null },
      },
      orderBy: { createdAt: "asc" },
    });
    const hit = firstMatch(campaigns.filter((c) => c.facebookMessage?.trim()), event.text);
    if (!hit) continue;
    const commentId = `fbdm:${event.messageId}`;
    const claimed = await claim({
      workspaceId: owner.workspaceId,
      automationId: hit.campaign.id,
      instagramAccountId: owner.instagramAccountId,
      commenterId: `fb:${event.senderId}`,
      commenterName: "(Facebook Messenger)",
      commentText: event.text.slice(0, 1000),
      commentId,
      matchedKeyword: hit.keyword,
      status: "PENDING",
    });
    if (!claimed) continue;
    try {
      await sendFacebookMessage(
        owner.page,
        event.senderId,
        personalizeFacebookText(hit.campaign.facebookMessage as string)
      );
      await prisma.dmLog.update({
        where: { automationId_commentId: { automationId: hit.campaign.id, commentId } },
        data: { status: "SENT", dmSentAt: new Date(), attempts: 1 },
      });
    } catch (error) {
      await prisma.dmLog.update({
        where: { automationId_commentId: { automationId: hit.campaign.id, commentId } },
        data: { status: "FAILED", attempts: 1, errorMessage: errorText(error) },
      });
    }
  }
}
