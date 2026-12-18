BEGIN;

-- CreateEnum
CREATE TYPE "PdfMode" AS ENUM ('STANDARD', 'REPLY', 'WEBSITE');

-- AlterTable
ALTER TABLE "Automation" ADD COLUMN     "pdfBenefit" TEXT,
ADD COLUMN     "pdfMode" "PdfMode",
ADD COLUMN     "pdfPublicReplyCursor" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "pdfQuestion" TEXT,
ADD COLUMN     "pdfResourceName" TEXT;

-- CreateTable
CREATE TABLE "PdfRecipient" (
    "instagramAccountId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "returnCount" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PdfRecipient_pkey" PRIMARY KEY ("instagramAccountId","userId")
);

-- CreateTable
CREATE TABLE "PdfDelivery" (
    "automationId" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "resourceKey" TEXT NOT NULL,
    "requestId" TEXT,
    "requestedAt" TIMESTAMP(3),
    "firstDeliveredAt" TIMESTAMP(3),
    "lastDeliveredAt" TIMESTAMP(3),
    "lastResentAt" TIMESTAMP(3),
    "followUpAt" TIMESTAMP(3),
    "followUpSentAt" TIMESTAMP(3),
    "thankedAt" TIMESTAMP(3),

    CONSTRAINT "PdfDelivery_pkey" PRIMARY KEY ("automationId","userId")
);

-- CreateTable
CREATE TABLE "PdfMessage" (
    "instagramAccountId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "isEcho" BOOLEAN NOT NULL,
    "automationId" TEXT,
    "responseText" TEXT,
    "domain" TEXT,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "PdfMessage_pkey" PRIMARY KEY ("instagramAccountId","messageId")
);

-- CreateTable
CREATE TABLE "PdfOutbound" (
    "instagramAccountId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,

    CONSTRAINT "PdfOutbound_pkey" PRIMARY KEY ("instagramAccountId","messageId")
);

-- CreateIndex
CREATE INDEX "PdfDelivery_instagramAccountId_userId_lastDeliveredAt_idx" ON "PdfDelivery"("instagramAccountId", "userId", "lastDeliveredAt");

-- CreateIndex
CREATE INDEX "PdfDelivery_followUpAt_idx" ON "PdfDelivery"("followUpAt");

-- CreateIndex
CREATE INDEX "PdfMessage_instagramAccountId_userId_occurredAt_idx" ON "PdfMessage"("instagramAccountId", "userId", "occurredAt");

-- CreateIndex
CREATE INDEX "PdfMessage_automationId_occurredAt_idx" ON "PdfMessage"("automationId", "occurredAt");

-- AddForeignKey
ALTER TABLE "PdfRecipient" ADD CONSTRAINT "PdfRecipient_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdfDelivery" ADD CONSTRAINT "PdfDelivery_instagramAccountId_userId_fkey" FOREIGN KEY ("instagramAccountId", "userId") REFERENCES "PdfRecipient"("instagramAccountId", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdfDelivery" ADD CONSTRAINT "PdfDelivery_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "Automation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdfMessage" ADD CONSTRAINT "PdfMessage_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdfMessage" ADD CONSTRAINT "PdfMessage_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "Automation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdfOutbound" ADD CONSTRAINT "PdfOutbound_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- BTTB's approved December 17 campaign copy. Match the production campaigns
-- explicitly so unrelated workspaces and automation activation are unaffected.
UPDATE "Automation"
SET "pdfMode" = 'REPLY',
    "pdfResourceName" = 'The 5-Minute Reply',
    "openingDmEnabled" = true,
    "openingDmMessage" = $copy$Hey! 😊 Thanks for commenting REPLY. I'm Ana Maria, and I have The 5-Minute Reply ready for you. Just tap the button below and I'll send it right over 💚$copy$,
    "openingDmButtonLabel" = 'Send it to me',
    "dmMessage" = $copy$Thanks for being here! 😊 Here's The 5-Minute Reply, made with care for tennis coaches like you. I hope it makes those tricky messages much easier 🎾
[AFTER FOLLOW]
Welcome, and thank you for following me! 💚 I'm so happy you're here. Here's your copy of The 5-Minute Reply. Enjoy!$copy$,
    "linkButtonLabel" = 'Open my copy',
    "requireFollow" = true,
    "followPromptMessage" = $copy$Almost there 😊 I just couldn't see your follow yet. Please tap Follow on my profile, then come back and tap 'I'm following' again. Your copy is ready for you 💚$copy$,
    "followPromptButtonLabel" = $copy$I'm following$copy$,
    "followUpEnabled" = true,
    "followUpDelayMinutes" = 10,
    "followUpMessage" = $copy$Hey! 😊 Did you get a chance to open it? I'd love to hear which message feels most useful for you. And if you want a hand with one of your replies, just tell me 💚$copy$,
    "facebookMessage" = $copy$Hey! 😊 Thanks for asking for The 5-Minute Reply. Sorry for the extra step: I send it on Instagram so I can make sure you are following along there. Please follow @behindthetennisbusiness and send me REPLY in a DM, and I will send it right over 💚$copy$
WHERE id = 'cmxowjjg9000007l57h1549pu';

UPDATE "Automation"
SET "pdfMode" = 'WEBSITE',
    "pdfResourceName" = 'Can Players Find You Online?',
    "openingDmEnabled" = true,
    "openingDmMessage" = $copy$Hey! 😊 Thanks for commenting WEBSITE. I'm Ana Maria, and I have your free checklist ready for you. Just tap the button below and I'll send it right over 💚$copy$,
    "openingDmButtonLabel" = 'Send it to me',
    "dmMessage" = $copy$Hey! 😊 Thanks for commenting WEBSITE. Here is your free checklist. Please do the three tests now, while you are thinking about it. I'd love to hear how it goes 💚
[AFTER FOLLOW]
Welcome, and thank you for following me! 💚 Here is your free checklist. Please do the three tests now, while you are thinking about it. I'd love to hear how it goes 💚$copy$,
    "requireFollow" = true,
    "followPromptMessage" = $copy$Almost there 😊 I just couldn't see your follow yet. Please follow @behindthetennisbusiness, then tap 'I'm following' below. Your checklist is ready for you 💚$copy$,
    "followPromptButtonLabel" = $copy$I'm following$copy$,
    "followUpEnabled" = true,
    "followUpDelayMinutes" = 10,
    "followUpMessage" = $copy$Hey! 😊 Did you get a chance to check it out? I'd love to hear how your results came out. If you feel comfortable, you can also share your website with me. And if you don't have one yet, your business Instagram works too. No pressure at all. Seeing how coaches show up online helps me understand what you are dealing with and create more useful content for you 💚$copy$,
    "facebookMessage" = NULL,
    "isActive" = false
WHERE id IN ('cmxs3msio000008johsqf1yjg', 'cmxsbzudc000008jp9a8zlf52');

-- The worker can attach paused next-reel campaigns. AN-02 must be bound
-- explicitly after Ana Maria authorizes it.
UPDATE "Automation"
SET "pendingNextReel" = false, "postId" = NULL, "postUrl" = NULL, "matchAnyPost" = false
WHERE id = 'cmxs3msio000008johsqf1yjg';

UPDATE "Automation"
SET "publicReplyEnabled" = true,
    "publicReplyMessage" = 'Thanks so much for commenting! 😊 I just sent it to your DMs 💚',
    "publicReplyMessages" = ARRAY[
      'Thanks so much for commenting! 😊 I just sent it to your DMs 💚',
      'Thank you! 😊 Check your DMs, it is waiting for you 💚',
      'Thanks for being here! 🎾 I just sent it to your messages',
      'Thank you so much! 😊 Head over to your DMs, it is already there 💚'
    ]
WHERE id IN ('cmxowjjg9000007l57h1549pu', 'cmxs3msio000008johsqf1yjg', 'cmxsbzudc000008jp9a8zlf52');

UPDATE "Automation" SET "followUpDelayMinutes" = 0
WHERE id = 'cmxo4gauu000008l5qj8rqvuz';

-- An old "reveal:" log proves the PDF was delivered. Ordinary comment and
-- dm: logs don't distinguish an opening/prompt from a delivered link.
INSERT INTO "PdfRecipient" ("instagramAccountId", "userId")
SELECT DISTINCT d."instagramAccountId", d."commenterId"
FROM "DmLog" d JOIN "Automation" a ON a.id = d."automationId"
WHERE a."pdfMode" IS NOT NULL AND d.status = 'SENT' AND d."commentId" LIKE 'reveal:%'
ON CONFLICT DO NOTHING;

INSERT INTO "PdfDelivery" (
  "automationId", "instagramAccountId", "userId", "resourceKey", "firstDeliveredAt", "lastDeliveredAt"
)
SELECT d."automationId", d."instagramAccountId", d."commenterId",
       'drive:' || substring(t."destinationUrl" from '/file/d/([^/?#]+)'),
       COALESCE(d."dmSentAt", d."createdAt"), COALESCE(d."dmSentAt", d."createdAt")
FROM "DmLog" d
JOIN "Automation" a ON a.id = d."automationId"
JOIN "TrackedLink" t ON t."automationId" = a.id
WHERE a."pdfMode" IS NOT NULL AND d.status = 'SENT' AND d."commentId" LIKE 'reveal:%'
  AND t."destinationUrl" ~ '^https://drive\.google\.com/file/d/[^/?#]+'
ON CONFLICT DO NOTHING;

COMMIT;
