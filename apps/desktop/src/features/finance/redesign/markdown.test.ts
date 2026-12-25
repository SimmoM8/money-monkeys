import { describe, expect, it } from "vitest";
import { parseNoteBlocks, truncateNoteBlocks } from "./markdown";

describe("Accountant note Markdown parser", () => {
  it("parses existing live notes with opening title and bullet glyphs cleanly", () => {
    const raw = [
      "How the forecast is built (25 Dec)",
      "• Cash now: 2 753 kr across accounts.",
      "• Projected: after CSN on 28 Dec about 34 724 kr.",
    ].join("\n");
    expect(parseNoteBlocks(raw)).toEqual([
      { type: "heading", level: 2, text: "How the forecast is built (25 Dec)" },
      {
        type: "ul",
        items: [
          "Cash now: 2 753 kr across accounts.",
          "Projected: after CSN on 28 Dec about 34 724 kr.",
        ],
      },
    ]);
  });

  it("parses standard Markdown headings, bullet lists, ordered lists and paragraphs", () => {
    const raw = [
      "## Monthly check-in",
      "",
      "Things are **on track** this week.",
      "",
      "- **Groceries:** 1 400 kr",
      "- Transport: 320 kr",
      "",
      "1. Confirm CSN",
      "2. Pay rent",
    ].join("\n");
    expect(parseNoteBlocks(raw)).toEqual([
      { type: "heading", level: 2, text: "Monthly check-in" },
      { type: "paragraph", text: "Things are **on track** this week." },
      { type: "ul", items: ["**Groceries:** 1 400 kr", "Transport: 320 kr"] },
      { type: "ol", items: ["Confirm CSN", "Pay rent"] },
    ]);
  });

  it("truncates long notes cleanly on item boundaries without mid-sentence slicing", () => {
    const blocks = parseNoteBlocks([
      "## Summary",
      "- Item 1",
      "- Item 2",
      "- Item 3",
      "- Item 4",
      "- Item 5",
    ].join("\n"));
    const preview = truncateNoteBlocks(blocks, 4);
    expect(preview.truncated).toBe(true);
    expect(preview.blocks).toEqual([
      { type: "heading", level: 2, text: "Summary" },
      { type: "ul", items: ["Item 1", "Item 2", "Item 3"] },
    ]);
  });
});
