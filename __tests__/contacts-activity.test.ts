import { describe, it, expect } from "vitest";
import { buildContactActivity, contactsToCsv } from "../lib/contacts/activity";

const ACCOUNT = "1399";
const at = (m: number) => new Date(Date.UTC(2026, 11, 15, 12, m));
const comment = (id: string, from: string, username: string) => ({
  object: "instagram",
  entry: [{ id: ACCOUNT, changes: [{ field: "comments", value: { id, text: "REPLY", from: { id: from, username }, media: { id: "m1" } } }] }],
});
const dm = (mid: string, from: string, echo = false) => ({
  object: "instagram",
  entry: [{ id: ACCOUNT, messaging: [{ sender: { id: from }, recipient: { id: ACCOUNT }, message: { mid, text: "hi", ...(echo ? { is_echo: true } : {}) } }] }],
});
const tap = (mid: string, from: string) => ({
  object: "instagram",
  entry: [{ id: ACCOUNT, messaging: [{ sender: { id: from }, recipient: { id: ACCOUNT }, postback: { mid, payload: "followcheck:a" } }] }],
});

function build(events: unknown[], extra: Partial<Parameters<typeof buildContactActivity>[0]> = {}) {
  return buildContactActivity({
    accountInstagramIds: [ACCOUNT],
    webhookEvents: events.map((payload, i) => ({ payload, createdAt: at(i) })),
    dmLogs: [],
    clicksByRecipientHash: new Map(),
    hashRecipientId: (id) => `h-${id}`,
    ...extra,
  });
}

describe("buildContactActivity", () => {
  it("counts each kind of touchpoint per person and dedupes repeats", () => {
    const rows = build([
      comment("c1", "u1", "ana"),
      comment("c1", "u1", "ana"), // redelivered
      dm("d1", "u1"),
      tap("t1", "u1"),
      tap("t1", "u1"), // redelivered
      dm("d2", ACCOUNT, true), // our own echo
    ], { clicksByRecipientHash: new Map([["h-u1", 2]]) });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ username: "ana", comments: 1, dms: 1, buttonTaps: 1, linkClicks: 2, total: 5, veryActive: false });
  });

  it("flags more than 5 interactions as very active and sorts them first", () => {
    const events = [comment("x", "u2", "quiet")];
    for (let i = 0; i < 6; i++) events.push(comment(`c${i}`, "u1", "busy"));
    const rows = build(events);
    expect(rows[0]).toMatchObject({ username: "busy", total: 6, veryActive: true });
    expect(rows[1]).toMatchObject({ username: "quiet", veryActive: false });
  });

  it("uses DM logs for polled comments, DM-only usernames and campaigns", () => {
    const rows = build([dm("d1", "u3")], {
      dmLogs: [
        { commenterId: "u3", commenterName: "dmonly", commentId: "dm:d1", campaignName: "REPLY", createdAt: at(30) },
        { commenterId: "u3", commenterName: "dmonly", commentId: "reveal:u3", campaignName: "REPLY", createdAt: at(31) },
        { commenterId: "u3", commenterName: null, commentId: "c9", campaignName: "HELLO", createdAt: at(32) },
      ],
    });
    expect(rows[0]).toMatchObject({ username: "dmonly", dms: 1, comments: 1, total: 2, campaigns: ["HELLO", "REPLY"] });
  });

  it("ignores events for other accounts", () => {
    const other = { object: "instagram", entry: [{ id: "999", changes: [{ field: "comments", value: { id: "c", from: { id: "u9" }, media: { id: "m" } } }] }] };
    expect(build([other])).toEqual([]);
  });
});

describe("contactsToCsv", () => {
  it("writes a BOM, a header and escapes risky cells", () => {
    const csv = contactsToCsv(build([comment("c1", "u1", "ana")]));
    expect(csv.startsWith("\uFEFFInstagram username,")).toBe(true);
    expect(csv).toContain("@ana,https://instagram.com/ana,1,,1,0,0,0,,2026-12-15,2026-12-15,u1");
  });
});
