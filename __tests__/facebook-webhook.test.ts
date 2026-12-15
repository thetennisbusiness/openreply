import { describe, it, expect } from "vitest";
import {
  parseFacebookCommentEvents,
  parseFacebookMessageEvents,
  personalizeFacebookText,
  isFacebookPagePayload,
} from "../lib/facebook/webhook";

const PAGE = "153";
const feed = (value: Record<string, unknown>) => ({
  object: "page",
  entry: [{ id: PAGE, changes: [{ field: "feed", value }] }],
});

describe("Facebook Page webhooks", () => {
  it("reads new comments and skips the Page's own replies and edits", () => {
    const add = feed({ item: "comment", verb: "add", comment_id: "c1", post_id: "p1", message: "REPLY please", from: { id: "u1", name: "Ana Coral" } });
    expect(parseFacebookCommentEvents(add)).toEqual([
      { pageId: PAGE, commentId: "c1", postId: "p1", text: "REPLY please", fromId: "u1", fromName: "Ana Coral" },
    ]);
    expect(parseFacebookCommentEvents(feed({ item: "comment", verb: "add", comment_id: "c2", from: { id: PAGE } }))).toEqual([]);
    expect(parseFacebookCommentEvents(feed({ item: "comment", verb: "edited", comment_id: "c3", from: { id: "u1" } }))).toEqual([]);
    expect(parseFacebookCommentEvents(feed({ item: "reaction", verb: "add", from: { id: "u1" } }))).toEqual([]);
  });

  it("reads Messenger texts and skips echoes", () => {
    const msg = (message: Record<string, unknown>, sender = "u9") => ({
      object: "page",
      entry: [{ id: PAGE, messaging: [{ sender: { id: sender }, recipient: { id: PAGE }, message }] }],
    });
    expect(parseFacebookMessageEvents(msg({ mid: "m1", text: " hello " }))).toEqual([
      { pageId: PAGE, senderId: "u9", messageId: "m1", text: "hello" },
    ]);
    expect(parseFacebookMessageEvents(msg({ mid: "m2", text: "hi", is_echo: true }))).toEqual([]);
    expect(parseFacebookMessageEvents(msg({ mid: "m3", text: "hi" }, PAGE))).toEqual([]);
  });

  it("ignores Instagram payloads", () => {
    expect(isFacebookPagePayload({ object: "instagram", entry: [] })).toBe(false);
    expect(parseFacebookCommentEvents({ object: "instagram", entry: [] })).toEqual([]);
  });

  it("personalizes with the first name", () => {
    expect(personalizeFacebookText("Hi {username}!", "Ana Maria Coral")).toBe("Hi Ana!");
    expect(personalizeFacebookText("Hi {username}!")).toBe("Hi there!");
  });
});
