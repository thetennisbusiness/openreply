import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, send } = vi.hoisted(() => {
  const db = {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    pdfMessage: {
      findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn(),
    },
    pdfDelivery: {
      findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn(),
    },
    pdfOutbound: { count: vi.fn(), createMany: vi.fn() },
  };
  return { db, send: vi.fn() };
});

vi.mock("@/lib/db/client", () => ({ prisma: db }));
vi.mock("@/lib/instagram/provider", () => ({
  createInstagramContext: vi.fn(async () => ({})),
  hasInstagramCredentials: () => true,
  sendDirectMessage: send,
}));

import { processPdfFollowUp, processPdfResponse } from "@/lib/queue/pdf-delivery";

const automation = {
  id: "website",
  pdfMode: "WEBSITE",
  isActive: true,
  instagramAccount: {},
  followUpMessage: "Website follow-up",
};
const message = {
  pdfMessage: true,
  accountConnectionId: "connection",
  instagramAccountId: "instagram",
  senderId: "visitor",
  messageId: "inbound",
};
const followUp = {
  accountConnectionId: "connection",
  instagramAccountId: "instagram",
  userId: "visitor",
  automationId: automation.id,
};
const firstDeliveredAt = new Date(Date.now() - 600_000);

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation(async (fn) => fn(db));
  db.pdfMessage.findUnique.mockResolvedValue({ occurredAt: new Date(), processedAt: null });
  db.pdfDelivery.findFirst.mockResolvedValue({
    automationId: automation.id, thankedAt: null, automation,
  });
  db.pdfDelivery.findUnique.mockResolvedValue({
    firstDeliveredAt, followUpAt: new Date(), automation,
  });
  db.pdfMessage.findMany.mockResolvedValue([]);
  send.mockResolvedValue({ message_id: "outbound" });
});

describe("WEBSITE responses", () => {
  it("cancels the follow-up and saves a plain reply privately", async () => {
    expect(await processPdfResponse({ ...message, messageText: "Thank you!" }, new Set())).toBe(true);
    expect(db.pdfDelivery.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { followUpAt: null } }));
    expect(db.pdfMessage.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ responseText: "Thank you!", domain: null, automationId: "website" }),
    }));
    expect(send).not.toHaveBeenCalled();
  });

  it.each(["mytennis.com", "mytennis.org", "mytennis.co", "instagram.com/myacademy"])(
    "thanks a valid %s once, even if it arrived after a plain reply",
    async (domain) => {
      await processPdfResponse({ ...message, messageText: "Thanks!" }, new Set());
      await processPdfResponse({ ...message, messageId: "url", messageText: domain }, new Set());
      expect(send).toHaveBeenCalledTimes(1);
      expect(db.pdfDelivery.update).toHaveBeenCalledWith(expect.objectContaining({
        data: { thankedAt: expect.any(Date) },
      }));
      db.pdfDelivery.findFirst.mockResolvedValue({
        automationId: automation.id, thankedAt: new Date(), automation,
      });
      await processPdfResponse({ ...message, messageId: "duplicate-url", messageText: domain }, new Set());
      expect(send).toHaveBeenCalledTimes(1);
    },
  );
});

describe("PDF follow-ups", () => {
  it("uses recorded inbound messages even before their queue jobs run", async () => {
    db.pdfMessage.findMany.mockResolvedValue([{ isEcho: false, messageId: "answer" }]);
    await processPdfFollowUp(followUp);
    expect(send).not.toHaveBeenCalled();
  });

  it("suppresses the follow-up for a manual outbound echo", async () => {
    db.pdfMessage.findMany.mockResolvedValue([{ isEcho: true, messageId: "manual" }]);
    db.pdfOutbound.count.mockResolvedValue(0);
    await processPdfFollowUp(followUp);
    expect(send).not.toHaveBeenCalled();
  });

  it("allows the follow-up when the only echo was an automation send", async () => {
    db.pdfMessage.findMany.mockResolvedValue([{ isEcho: true, messageId: "automatic" }]);
    db.pdfOutbound.count.mockResolvedValue(1);
    await processPdfFollowUp(followUp);
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ message: automation.followUpMessage }));
    expect(db.pdfDelivery.update).toHaveBeenCalledWith(expect.objectContaining({
      data: { followUpAt: null },
    }));
  });
});
