import type { ReactNode } from "react";

export type NoteBlock =
  | { type: "heading"; level: 1 | 2 | 3; text: string }
  | { type: "paragraph"; text: string }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: string[] };

const BULLET_RE = /^(?:[•*-])\s+(.+)$/;
const ORDERED_RE = /^\d+\.\s+(.+)$/;
const HEADING_RE = /^(#{1,3})\s+(.+)$/;

export function parseNoteBlocks(raw: string): NoteBlock[] {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  const blocks: NoteBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!.trim();
    if (!line) {
      i++;
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if (heading) {
      const level = Math.min(3, heading[1]!.length) as 1 | 2 | 3;
      blocks.push({ type: "heading", level, text: heading[2]!.trim() });
      i++;
      continue;
    }

    if (BULLET_RE.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const m = BULLET_RE.exec(lines[i]!.trim());
        if (!m) break;
        items.push(m[1]!.trim());
        i++;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    if (ORDERED_RE.test(line)) {
      const items: string[] = [];
      while (i < lines.length) {
        const m = ORDERED_RE.exec(lines[i]!.trim());
        if (!m) break;
        items.push(m[1]!.trim());
        i++;
      }
      blocks.push({ type: "ol", items });
      continue;
    }

    const nextLine = lines[i + 1]?.trim() ?? "";
    if (
      blocks.length === 0 &&
      line.length <= 80 &&
      !line.endsWith(".") &&
      (BULLET_RE.test(nextLine) || ORDERED_RE.test(nextLine) || HEADING_RE.test(nextLine))
    ) {
      blocks.push({ type: "heading", level: 2, text: line });
      i++;
      continue;
    }

    const paraLines: string[] = [line];
    i++;
    while (i < lines.length) {
      const peek = lines[i]!.trim();
      if (!peek || BULLET_RE.test(peek) || ORDERED_RE.test(peek) || HEADING_RE.test(peek)) break;
      paraLines.push(peek);
      i++;
    }
    blocks.push({ type: "paragraph", text: paraLines.join(" ") });
  }

  return blocks;
}

function renderInline(text: string, emphasizeLeadIn = false): ReactNode[] {
  const hasExplicitBold = /\*\*[^*]+\*\*/.test(text);
  if (emphasizeLeadIn && !hasExplicitBold) {
    const leadMatch = /^([^:]{2,38}):\s+(.+)$/.exec(text);
    if (leadMatch && !leadMatch[1]!.includes("http")) {
      return [
        <strong key="lead" className="rd-note-lead">{leadMatch[1]}:</strong>,
        " ",
        ...renderInline(leadMatch[2]!, false),
      ];
    }
  }

  const nodes: ReactNode[] = [];
  const tokenRe = new RegExp("(\\*\\*[^*]+\\*\\*|\\*[^*]+\\*|`[^`]+`)", "g");
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(<em key={key++}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(<code key={key++}>{token.slice(1, -1)}</code>);
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

export function truncateNoteBlocks(blocks: readonly NoteBlock[], maxItems = 4): { blocks: NoteBlock[]; truncated: boolean } {
  const out: NoteBlock[] = [];
  let used = 0;
  let truncated = false;

  for (const block of blocks) {
    if (used >= maxItems) {
      truncated = true;
      break;
    }
    if (block.type === "ul" || block.type === "ol") {
      const remaining = Math.max(1, maxItems - used);
      if (block.items.length > remaining) {
        out.push({ ...block, items: block.items.slice(0, remaining) });
        used += remaining;
        truncated = true;
        break;
      }
      out.push(block);
      used += block.items.length;
    } else {
      out.push(block);
      used += 1;
    }
  }

  return { blocks: out, truncated };
}

export function NoteMarkdown({ body, collapsed = false }: { body: string; collapsed?: boolean }) {
  const allBlocks = parseNoteBlocks(body);
  const { blocks } = collapsed ? truncateNoteBlocks(allBlocks, 4) : { blocks: allBlocks };

  return (
    <div className="rd-note-md">
      {blocks.map((block, idx) => {
        if (block.type === "heading") {
          return block.level === 3 ? (
            <h4 key={idx} className="rd-note-h3">{renderInline(block.text)}</h4>
          ) : (
            <h3 key={idx} className="rd-note-h2">{renderInline(block.text)}</h3>
          );
        }
        if (block.type === "ul") {
          return (
            <ul key={idx} className="rd-note-list">
              {block.items.map((item, j) => (
                <li key={j}>{renderInline(item, true)}</li>
              ))}
            </ul>
          );
        }
        if (block.type === "ol") {
          return (
            <ol key={idx} className="rd-note-list rd-note-ordered">
              {block.items.map((item, j) => (
                <li key={j}>{renderInline(item, true)}</li>
              ))}
            </ol>
          );
        }
        return <p key={idx} className="rd-note-p">{renderInline(block.text)}</p>;
      })}
    </div>
  );
}
