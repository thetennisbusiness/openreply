/**
 * Contact activity: one row per Instagram person who interacted with the
 * connected account, with a count of every touchpoint (comments, DMs they
 * sent, button taps, link clicks). Used by the contacts CSV export.
 *
 * Pure functions only, so they can be tested without a database.
 */
import {
  parseCommentEvents,
  parseMessageEvents,
  parsePostbackEvents,
} from "@/lib/meta/webhook";

/** More than this many interactions marks a person as very active. */
export const VERY_ACTIVE_THRESHOLD = 5;

type WebhookPayloadArg = Parameters<typeof parseCommentEvents>[0];

export interface StoredWebhookEvent {
  payload: unknown;
  createdAt: Date;
}

export interface ContactDmLog {
  commenterId: string;
  commenterName: string | null;
  commentId: string;
  campaignName: string | null;
  createdAt: Date;
}

export interface ContactRow {
  instagramUserId: string;
  username: string | null;
  comments: number;
  dms: number;
  buttonTaps: number;
  linkClicks: number;
  total: number;
  veryActive: boolean;
  campaigns: string[];
  firstSeen: Date;
  lastSeen: Date;
}

interface Acc {
  username: string | null;
  comments: Set<string>;
  dms: Set<string>;
  taps: Set<string>;
  campaigns: Set<string>;
  firstSeen: Date;
  lastSeen: Date;
}

export function buildContactActivity(input: {
  /** Instagram ids of the connected accounts; only their events count. */
  accountInstagramIds: string[];
  webhookEvents: StoredWebhookEvent[];
  dmLogs: ContactDmLog[];
  /** Link clicks per recipient token (see hashRecipientId). */
  clicksByRecipientHash: Map<string, number>;
  hashRecipientId: (userId: string) => string;
}): ContactRow[] {
  const own = new Set(input.accountInstagramIds);
  const people = new Map<string, Acc>();

  const touch = (userId: string, at: Date): Acc => {
    let acc = people.get(userId);
    if (!acc) {
      acc = {
        username: null,
        comments: new Set(),
        dms: new Set(),
        taps: new Set(),
        campaigns: new Set(),
        firstSeen: at,
        lastSeen: at,
      };
      people.set(userId, acc);
    }
    if (at < acc.firstSeen) acc.firstSeen = at;
    if (at > acc.lastSeen) acc.lastSeen = at;
    return acc;
  };

  for (const event of input.webhookEvents) {
    const payload = event.payload as WebhookPayloadArg;
    if (!payload || typeof payload !== "object") continue;
    const at = event.createdAt;

    for (const c of parseCommentEvents(payload)) {
      if (!own.has(c.instagramAccountId) || own.has(c.commenterId)) continue;
      const acc = touch(c.commenterId, at);
      acc.comments.add(c.commentId);
      if (c.commenterName) acc.username = c.commenterName;
    }
    for (const m of parseMessageEvents(payload)) {
      if (!own.has(m.instagramAccountId) || own.has(m.senderId)) continue;
      touch(m.senderId, at).dms.add(m.messageId);
    }
    for (const p of parsePostbackEvents(payload)) {
      if (!own.has(p.instagramAccountId) || own.has(p.userId)) continue;
      // Meta can deliver the same tap twice; its mid dedupes it.
      const key = p.mid ?? `${p.payload}@${at.getTime()}`;
      touch(p.userId, at).taps.add(key);
    }
  }

  // DM logs also cover comments found by polling (never sent as a webhook)
  // and give a username and campaign name for people who only sent DMs.
  for (const log of input.dmLogs) {
    if (own.has(log.commenterId)) continue;
    const acc = touch(log.commenterId, log.createdAt);
    if (log.commenterName && !acc.username) acc.username = log.commenterName;
    if (log.campaignName) acc.campaigns.add(log.campaignName);
    if (log.commentId.startsWith("dm:")) {
      acc.dms.add(log.commentId.slice(3));
    } else if (!log.commentId.startsWith("reveal:")) {
      acc.comments.add(log.commentId);
    }
  }

  const rows: ContactRow[] = [];
  for (const [userId, acc] of people) {
    const linkClicks =
      input.clicksByRecipientHash.get(input.hashRecipientId(userId)) ?? 0;
    const total =
      acc.comments.size + acc.dms.size + acc.taps.size + linkClicks;
    rows.push({
      instagramUserId: userId,
      username: acc.username,
      comments: acc.comments.size,
      dms: acc.dms.size,
      buttonTaps: acc.taps.size,
      linkClicks,
      total,
      veryActive: total > VERY_ACTIVE_THRESHOLD,
      campaigns: [...acc.campaigns].sort(),
      firstSeen: acc.firstSeen,
      lastSeen: acc.lastSeen,
    });
  }

  return rows.sort(
    (a, b) => b.total - a.total || b.lastSeen.getTime() - a.lastSeen.getTime()
  );
}

function csvCell(value: string | number): string {
  let text = String(value);
  // Keep Excel from running a cell as a formula.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function day(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** CSV with a UTF-8 BOM so Excel opens accents and emoji correctly. */
export function contactsToCsv(rows: ContactRow[]): string {
  const header = [
    "Instagram username",
    "Profile link",
    "Total interactions",
    `Very active (more than ${VERY_ACTIVE_THRESHOLD})`,
    "Comments",
    "DMs they sent",
    "Button taps",
    "Link clicks",
    "Campaigns",
    "First interaction (UTC)",
    "Last interaction (UTC)",
    "Instagram user id",
  ];
  const lines = [header.map(csvCell).join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.username ? `@${r.username}` : "(unknown)",
        r.username ? `https://instagram.com/${r.username}` : "",
        r.total,
        r.veryActive ? "YES" : "",
        r.comments,
        r.dms,
        r.buttonTaps,
        r.linkClicks,
        r.campaigns.join(" | "),
        day(r.firstSeen),
        day(r.lastSeen),
        r.instagramUserId,
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}
