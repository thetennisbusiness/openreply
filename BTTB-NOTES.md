# BTTB fork notes

This fork runs @behindthetennisbusiness DMs.

- Web app: Vercel deploys every commit to main.
- Worker (Oracle VM bttb-worker): cron runs ~/auto-update.sh every 2 minutes. When main has a new commit it pulls it, reinstalls packages only if package files or the Prisma schema changed, and restarts the worker with pm2. Log: ~/auto-update.log.

Fork changes:
- Follow gate never sends the link without a confirmed follow.
- Accounts subscribe to messaging_postbacks and messaging_seen (button taps).
- Welcome campaigns without a link send the follow-up only when the person replies.
