# BTTB fork notes

This fork runs the @behindthetennisbusiness Instagram DMs.

## How it deploys
- Web app: Vercel deploys every commit to main (about 1 minute).
- Worker (Oracle VM bttb-worker): cron runs ~/auto-update.sh every 2 minutes. When main has a new commit it pulls it, reinstalls packages only if package files or the Prisma schema changed, and restarts the worker with pm2. Log: ~/auto-update.log.

## Fork changes (keep them if upstream is ever merged)
| Commit | File | Change |
|---|---|---|
| de093a7 | lib/queue/dm-worker.ts | Follow gate never sends the link without a confirmed follow. |
| 8068191 | lib/meta/client.ts | Accounts subscribe to messaging_postbacks and messaging_seen (button taps). |
| 36c4bc7 | lib/queue/dm-worker.ts | Welcome campaigns without a link send the follow-up only when the person replies. |
| 323388b | lib/queue/dm-worker.ts | Link DM can hold two texts split by a line [AFTER FOLLOW]: the top text goes to people who already follow, the bottom text to people who just tapped the follow prompt button. |
| b8edc40 | lib/queue/dm-worker.ts | Fix: the [AFTER FOLLOW] text only goes after the "I'm following" tap (not after "Send it to me"). Follow prompt can hold two texts split by a line [STILL NOT FOLLOWING]: the top text is the first ask, the bottom text goes out when the re-checks (20 s + 40 s) still find no follow. |
| 2743270, a30e7f8 | app/api/cron/health-alert/route.ts, vercel.json | Daily check (13:00 UTC = 8 AM ET): if the database, Redis, worker or queue fails, an alert email goes to the panel email. First healthy run sends a one-time "alerts are on" email. |
| a7a79d1, 1484cdf, 253d893, 1fd4d32 | lib/contacts/activity.ts, app/api/contacts/export/route.ts, __tests__/contacts-activity.test.ts, app/(dashboard)/logs/page.tsx | "Download contacts (Excel)" button on DM Logs: CSV with one row per person, counts of comments, DMs they sent, button taps and link clicks; more than 5 = Very active. Built from stored webhooks + DM logs + tracked link clicks. |

## Rules
- Never commit secrets (.env files stay out of GitHub).
- Every code change: type check and tests (dm-worker, contacts-activity) pass before committing.

## BTTB PDF delivery (approved December 17, 2026)

For BTTB, adding a resource link in the campaign builder uses the PDF template.
Enter its keyword, resource name, short benefit, follow-up question, link and
button label. New PDF campaigns save paused. Bulk imports can provide the same
fields. REPLY and WEBSITE have their approved campaign copy. AN-02 remains
paused and has no automatic or specific Reel target.

The worker confirms a follow before delivering any PDF, records the first
delivery for each Instagram recipient and campaign, and rotates the four
return messages across resources. A second comment after delivery can resend
the link, and repeat resends for the same campaign are grouped for three
minutes. A fresh follow confirmation tap starts a single 10-second verification
window. Every distinct resource can schedule one follow-up, due after 10
minutes. Incoming DMs and manual outbound replies suppress that follow-up.
HELLO's thank-you is queued with no delay.

For private review in Neon, use `PdfMessage` rows whose `automationId` is set.
`userId` is the Instagram-scoped account ID, `occurredAt` is the time of the
response, and `responseText` and `domain` hold the response and recognized
website. WEBSITE accepts .com, .org, .co, .net, .io, .us, and .tennis hosts,
including links to Instagram profiles. Treat these records as private.
