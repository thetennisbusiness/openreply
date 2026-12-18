import { describe, expect, it, vi } from "vitest";
import { pdfResourceKey, sharedWebsiteDomain } from "@/lib/campaigns/pdf-copy";
import { parseConversationEvents } from "@/lib/meta/webhook";
import { confirmedPdfFollow } from "@/lib/queue/pdf-delivery";

describe("BTTB WEBSITE reply domains", () => {
  it.each([
    ["mytennis.com", "mytennis.com"],
    ["mytennis.org", "mytennis.org"],
    ["mytennis.co", "mytennis.co"],
    ["www.mytennis.co", "www.mytennis.co"],
    ["https://mytennis.net/book", "mytennis.net"],
    ["https://mytennis.io", "mytennis.io"],
    ["(https://MyTennis.US/book).", "mytennis.us"],
    ["mytennis.tennis", "mytennis.tennis"],
    ["instagram.com/myacademy", "instagram.com"],
    ["It is https://mytennis.org/book?ref=coach@gmail.com", "mytennis.org"],
    ["coach@gmail.com and mytennis.co", "mytennis.co"],
  ])("extracts %s", (text, domain) => {
    expect(sharedWebsiteDomain(text)).toBe(domain);
  });

  it.each([
    "Thanks, this was helpful", "coach@gmail.com", "coach@mytennis.org",
    "contact@mytennis.co", "@mytennis", ".com", "gmail.com.invalid",
    "mailto:coach@gmail.com", "https://mytennis.com@fake.invalid",
    "https://bad-.com", "instagram.com@other.com", "file://mytennis.com",
  ])("ignores %s", (text) => {
    expect(sharedWebsiteDomain(text)).toBeNull();
  });
});

describe("PDF follow verification", () => {
  it("accepts a confirmed follower on the first lookup", async () => {
    const check = vi.fn().mockResolvedValue(true);
    expect(await confirmedPdfFollow({ check, startedAt: Date.now(), retry: true })).toBe(true);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("rechecks one time in the original window and fails closed", async () => {
    const check = vi.fn().mockResolvedValue(null);
    expect(await confirmedPdfFollow({ check, startedAt: Date.now() - 5100, retry: true })).toBe(false);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("skips lookup for an expired tap", async () => {
    const check = vi.fn().mockResolvedValue(true);
    expect(await confirmedPdfFollow({ check, startedAt: Date.now() - 10_001, retry: true })).toBe(false);
    expect(check).not.toHaveBeenCalled();
  });
});

it("uses the same resource key for different sharing links to the same Drive PDF", () => {
  expect(pdfResourceKey("https://drive.google.com/file/d/123/view?usp=sharing"))
    .toBe(pdfResourceKey("https://drive.google.com/open?id=123"));
});

it("records attachments and outbound echoes without treating button taps as replies", () => {
  const timestamp = Date.now();
  const events = parseConversationEvents({
    object: "instagram",
    entry: [{
      id: "bttb",
      time: timestamp,
      messaging: [
        { sender: { id: "visitor" }, timestamp, message: { mid: "voice", attachments: [{ type: "audio" }] } },
        { sender: { id: "bttb" }, recipient: { id: "visitor" }, timestamp, message: { mid: "echo", is_echo: true } },
        { sender: { id: "visitor" }, timestamp, message: { mid: "quick", quick_reply: { payload: "pdf:button" } } },
      ],
    }],
  });
  expect(events.map(({ senderId, messageId, isEcho, occurredAt }) => ({ senderId, messageId, isEcho, occurredAt }))).toEqual([
    { senderId: "visitor", messageId: "voice", isEcho: false, occurredAt: timestamp },
    { senderId: "visitor", messageId: "echo", isEcho: true, occurredAt: timestamp },
  ]);
});
