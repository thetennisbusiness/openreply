export const PDF_FOLLOW_UP_MS = 10 * 60_000;
export const PDF_FOLLOW_CHECK_MS = 10_000;
// Collapse a burst after a successful resend, without delaying the first return.
export const PDF_RESEND_COOLDOWN_MS = 3 * 60_000;
export const BTTB_INSTAGRAM = "behindthetennisbusiness";

export const PDF_PUBLIC_REPLIES = [
  "Thanks so much for commenting! 😊 I just sent it to your DMs 💚",
  "Thank you! 😊 Check your DMs, it is waiting for you 💚",
  "Thanks for being here! 🎾 I just sent it to your messages",
  "Thank you so much! 😊 Head over to your DMs, it is already there 💚",
];

export const PDF_RETURN_MESSAGES = [
  "You again? 😊 I love that. It makes me so happy to know my content is bringing value to your tennis business. Here is your copy, just for you 💚",
  "Hey, welcome back! 😊 Seeing you here again makes my day. Thank you for trusting my content to help your business. Here it is for you 🎾",
  "There you are again! 💚 I love how closely you follow along. I hope this keeps bringing good ideas to your tennis business. Here is your copy.",
  "You are becoming one of my favorite familiar faces here 😊 Thank you for coming back. Here is your copy, with love from Ana Maria 💚",
];

export const PDF_REPLY_THANKS =
  "Thank you so much for telling me 😊 That really helps me understand what coaches are dealing with. Thank you for being here 💚";
export const WEBSITE_REPLY_THANKS =
  "Thank you so much for sharing it with me 😊 I really appreciate it. I'm collecting examples from coaches so I can understand the real challenges better and keep creating content that helps. Thank you for being here 💚";

export function standardPdfCopy({
  keyword,
  resourceName,
  benefit,
  question,
}: {
  keyword: string;
  resourceName: string;
  benefit: string;
  question: string;
}) {
  return {
    openingDmMessage: `Hey! 😊 Thanks for commenting ${keyword}. I'm Ana Maria, and I have ${resourceName} ready for you. Just tap the button below and I'll send it right over 💚`,
    dmMessage: `Thanks for being here! 😊 Here's ${resourceName}. ${benefit}\n[AFTER FOLLOW]\nWelcome, and thank you for following me! 💚 I'm so happy you're here. Here's your copy of ${resourceName}. ${benefit}`,
    followPromptMessage: "Almost there 😊 I just couldn't see your follow yet. Please follow @behindthetennisbusiness, then tap 'I'm following' below. Your copy is ready for you 💚",
    followUpMessage: `Hey! 😊 Did you get a chance to open it? ${question} 💚`,
    openingDmEnabled: true,
    openingDmButtonLabel: "Send it to me",
    requireFollow: true,
    followPromptButtonLabel: "I'm following",
    followUpEnabled: true,
    followUpDelayMinutes: PDF_FOLLOW_UP_MS / 60_000,
    publicReplyEnabled: true,
    publicReplyMessage: PDF_PUBLIC_REPLIES[0],
    publicReplyMessages: PDF_PUBLIC_REPLIES,
    facebookMessage: null,
  };
}

/**
 * Accept standalone HTTP(S) links and bare domains. Consume whole tokens so
 * domains inside addresses, handles, URL credentials and other TLDs can't
 * accidentally match. Validate syntax only: never fetch links sent by users.
 */
export function sharedWebsiteDomain(text: string): string | null {
  for (const token of text.split(/[\s<>"“”‘’()[\]{};,]+/)) {
    const candidate = token.replace(/^[.!?:]+|[.!?:]+$/g, "");
    if (!candidate || candidate.includes("\\")) continue;
    const host = /^(?:https?:\/\/)?([^/?:#]+)(?::[0-9]+)?(?:[/?#].*)?$/i.exec(candidate)?.[1];
    if (!host || host.length > 253) continue;
    if (/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|org|co|net|io|us|tennis)$/i.test(host)) {
      return host.toLowerCase();
    }
  }
  return null;
}

export function pdfResourceKey(destinationUrl: string): string {
  const url = new URL(destinationUrl);
  if (url.hostname === "drive.google.com") {
    const file = /^\/file\/d\/([^/]+)/.exec(url.pathname)?.[1] ?? url.searchParams.get("id");
    if (file) return `drive:${file}`;
  }
  url.hash = "";
  url.searchParams.sort();
  return url.href;
}
