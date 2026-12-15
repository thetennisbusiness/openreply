/**
 * Facebook Page Graph API calls (BTTB fork). The connected account's Unified
 * login token is a business system user token; the Page token comes from it.
 */
import { getMetaGraphApiVersion } from "@/lib/env";

function base() {
  return `https://graph.facebook.com/${getMetaGraphApiVersion()}`;
}

async function call<T>(response: Response): Promise<T> {
  const data = (await response.json().catch(() => ({}))) as T & {
    error?: { message?: string; code?: number };
  };
  if (!response.ok || data.error) {
    throw new Error(
      `Facebook API error${data.error?.code ? ` ${data.error.code}` : ""}: ${
        data.error?.message ?? response.statusText
      }`
    );
  }
  return data;
}

export interface FacebookPage {
  id: string;
  name: string;
  accessToken: string;
}

/** Pages the login granted, each with its own Page access token. */
export async function getGrantedPages(systemToken: string): Promise<FacebookPage[]> {
  const url = new URL(`${base()}/me/accounts`);
  url.searchParams.set("fields", "id,name,access_token");
  url.searchParams.set("access_token", systemToken);
  const data = await call<{ data?: { id: string; name: string; access_token?: string }[] }>(
    await fetch(url.toString())
  );
  return (data.data ?? [])
    .filter((p) => p.access_token)
    .map((p) => ({ id: p.id, name: p.name, accessToken: p.access_token as string }));
}

export const PAGE_WEBHOOK_FIELDS = ["feed", "messages", "messaging_postbacks"];

export async function subscribePageToWebhooks(page: FacebookPage): Promise<void> {
  const body = new URLSearchParams({
    subscribed_fields: PAGE_WEBHOOK_FIELDS.join(","),
    access_token: page.accessToken,
  });
  await call(await fetch(`${base()}/${page.id}/subscribed_apps`, { method: "POST", body }));
}

export async function getPageSubscribedFields(page: FacebookPage): Promise<string[]> {
  const url = new URL(`${base()}/${page.id}/subscribed_apps`);
  url.searchParams.set("access_token", page.accessToken);
  const data = await call<{ data?: { subscribed_fields?: string[] }[] }>(
    await fetch(url.toString())
  );
  return data.data?.[0]?.subscribed_fields ?? [];
}

/** Public reply under the comment, posted as the Page. */
export async function replyToFacebookComment(
  page: FacebookPage,
  commentId: string,
  message: string
): Promise<void> {
  const body = new URLSearchParams({ message, access_token: page.accessToken });
  await call(await fetch(`${base()}/${commentId}/comments`, { method: "POST", body }));
}

/** Messenger message to whoever wrote the comment (one per comment). */
export async function sendFacebookPrivateReply(
  page: FacebookPage,
  commentId: string,
  text: string
): Promise<void> {
  await sendPageMessage(page, { comment_id: commentId }, text);
}

/** Messenger reply inside the 24 h window after the person messaged the Page. */
export async function sendFacebookMessage(
  page: FacebookPage,
  recipientId: string,
  text: string
): Promise<void> {
  await sendPageMessage(page, { id: recipientId }, text);
}

async function sendPageMessage(
  page: FacebookPage,
  recipient: Record<string, string>,
  text: string
) {
  const url = new URL(`${base()}/${page.id}/messages`);
  url.searchParams.set("access_token", page.accessToken);
  await call(
    await fetch(url.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recipient,
        messaging_type: "RESPONSE",
        message: { text },
      }),
    })
  );
}
