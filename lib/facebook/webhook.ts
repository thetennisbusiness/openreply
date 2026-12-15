/**
 * Facebook Page webhooks (object "page"): new comments on Page posts and
 * Messenger messages sent to the Page. BTTB fork.
 */

export interface FacebookCommentEvent {
  pageId: string;
  commentId: string;
  postId?: string;
  text: string;
  fromId: string;
  fromName?: string;
}

export interface FacebookMessageEvent {
  pageId: string;
  senderId: string;
  messageId: string;
  text: string;
}

interface PagePayload {
  object?: string;
  entry?: Array<{
    id?: string;
    changes?: Array<{
      field?: string;
      value?: {
        item?: string;
        verb?: string;
        comment_id?: string;
        post_id?: string;
        message?: string;
        from?: { id?: string; name?: string };
      };
    }>;
    messaging?: Array<{
      sender?: { id?: string };
      recipient?: { id?: string };
      message?: { mid?: string; text?: string; is_echo?: boolean };
    }>;
  }>;
}

export function isFacebookPagePayload(payload: unknown): boolean {
  return (
    typeof payload === "object" &&
    payload !== null &&
    (payload as PagePayload).object === "page"
  );
}

export function parseFacebookCommentEvents(payload: unknown): FacebookCommentEvent[] {
  const events: FacebookCommentEvent[] = [];
  if (!isFacebookPagePayload(payload)) return events;
  for (const entry of (payload as PagePayload).entry ?? []) {
    const pageId = entry.id;
    if (!pageId) continue;
    for (const change of entry.changes ?? []) {
      const v = change.value;
      if (change.field !== "feed" || v?.item !== "comment" || v.verb !== "add") continue;
      const fromId = v.from?.id;
      // The Page's own comments (our public replies) never trigger anything.
      if (!v.comment_id || !fromId || fromId === pageId) continue;
      events.push({
        pageId,
        commentId: v.comment_id,
        postId: v.post_id,
        text: v.message ?? "",
        fromId,
        fromName: v.from?.name,
      });
    }
  }
  return events;
}

export function parseFacebookMessageEvents(payload: unknown): FacebookMessageEvent[] {
  const events: FacebookMessageEvent[] = [];
  if (!isFacebookPagePayload(payload)) return events;
  for (const entry of (payload as PagePayload).entry ?? []) {
    const pageId = entry.id;
    if (!pageId) continue;
    for (const m of entry.messaging ?? []) {
      const text = m.message?.text?.trim();
      const senderId = m.sender?.id;
      if (!m.message || m.message.is_echo || !text || !m.message.mid) continue;
      if (!senderId || senderId === pageId) continue;
      events.push({ pageId, senderId, messageId: m.message.mid, text });
    }
  }
  return events;
}

/** {username} becomes the person's first name, or "there" when unknown. */
export function personalizeFacebookText(text: string, fullName?: string): string {
  const first = fullName?.trim().split(/\s+/)[0] || "there";
  return text.replace(/\{username\}/g, first);
}
