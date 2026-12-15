/**
 * GET /api/facebook/setup (signed in): finds the Facebook Page granted at
 * login and subscribes it to the app's webhooks (comments + Messenger).
 * Safe to call again; it only re-subscribes. BTTB fork.
 */
import { NextResponse } from "next/server";
import { getCurrentWorkspaceId } from "@/lib/auth";
import { getFacebookPageOwners } from "@/lib/facebook/process";
import { getPageSubscribedFields, subscribePageToWebhooks } from "@/lib/facebook/client";

export const dynamic = "force-dynamic";

export async function GET() {
  const workspaceId = await getCurrentWorkspaceId();
  if (!workspaceId) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  const owners = (await getFacebookPageOwners()).filter((o) => o.workspaceId === workspaceId);
  if (!owners.length) {
    return NextResponse.json({
      success: false,
      error: "No Facebook Page is granted. Reconnect the account in Settings and select the Page.",
    });
  }
  const pages = [];
  for (const owner of owners) {
    try {
      await subscribePageToWebhooks(owner.page);
      pages.push({ name: owner.page.name, subscribedFields: await getPageSubscribedFields(owner.page) });
    } catch (error) {
      pages.push({ name: owner.page.name, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return NextResponse.json({ success: true, pages });
}
