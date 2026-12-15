import { NextRequest, NextResponse } from "next/server";
import nodemailer from "nodemailer";
import { prisma } from "@/lib/db/client";
import { getDMQueue, getRedisConnection } from "@/lib/queue/client";
import { getWorkerHealth } from "@/lib/ops/worker-health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// BTTB: daily check (vercel.json cron). If anything is down, above all the
// Oracle worker, which Oracle may stop after 7 idle days, email the panel
// owner (ALLOWED_EMAILS) through the same Gmail SMTP used for sign-in links.
// Add ?test=1 to send a test email even when everything is fine.
export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET || process.env.NEXTAUTH_SECRET;
  if (request.headers.get("authorization") !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  const problems: string[] = [];
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    problems.push("The database (Neon) is not answering.");
  }
  try {
    const pong = await getRedisConnection().ping();
    if (pong !== "PONG") problems.push("The queue (Redis Cloud) is not answering.");
  } catch {
    problems.push("The queue (Redis Cloud) is not answering.");
  }
  try {
    const worker = await getWorkerHealth();
    if (!worker.healthy) {
      problems.push(
        "The worker on Oracle is not running, so no DMs are being sent. Oracle may have stopped the machine (bttb-worker)."
      );
    }
  } catch {
    problems.push("Could not check the worker on Oracle.");
  }
  try {
    const counts = await getDMQueue().getJobCounts("waiting", "active");
    if ((counts.waiting ?? 0) >= 25 && (counts.active ?? 0) === 0) {
      problems.push(`${counts.waiting} messages are waiting and none are being sent.`);
    }
  } catch {
    // Redis problem already reported above.
  }

  // The first healthy run ever sends one "alerts are on" email, so the setup
  // can be confirmed from the Vercel "Run" button without any secret.
  let isTest = request.nextUrl.searchParams.get("test") === "1";
  if (problems.length === 0 && !isTest) {
    try {
      const first = await getRedisConnection().set("health_alert:welcome_sent", "1", "NX");
      if (first === "OK") isTest = true;
    } catch {
      // ignore
    }
  }
  if (problems.length === 0 && !isTest) {
    return NextResponse.json({ success: true, healthy: true, emailed: false });
  }

  const to = (process.env.ALLOWED_EMAILS ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  const server = process.env.EMAIL_SERVER;
  if (!server || to.length === 0) {
    return NextResponse.json({ success: false, healthy: problems.length === 0, error: "No EMAIL_SERVER or ALLOWED_EMAILS" }, { status: 500 });
  }

  const panel = process.env.NEXTAUTH_URL ?? "";
  const subject = problems.length
    ? "Alert: your Instagram DM system needs attention"
    : "Your Instagram DM system alerts are on";
  const text = problems.length
    ? [
        "Your DM system found a problem today:",
        "",
        ...problems.map((p) => `- ${p}`),
        "",
        `Check the panel: ${panel}/api/health`,
        "Then ask Claude: Lee MI-SISTEMA.md y vuelve a encender el worker.",
      ].join("\n")
    : `Alerts are on. Everything is working today. From now on you will get an email only if something stops.\n\nPanel: ${panel}`;

  await nodemailer.createTransport(server).sendMail({
    from: process.env.EMAIL_FROM ?? to[0],
    to: to.join(", "),
    subject,
    text,
  });

  return NextResponse.json({ success: true, healthy: problems.length === 0, emailed: true });
}
