// The theory markdown subset promised by docs/PYTHON_COURSE.md: "#"/"##"
// headings, paragraphs, "-" and numbered lists, fenced code, inline code,
// bold and italic. Nothing else is interpreted, so raw HTML stays text.

const FENCE = /^```(\w*)\s*$/;
const CLOSE_FENCE = /^```\s*$/;
const HEADING = /^(#{1,2})\s+(.*)$/;
const BULLET = /^-\s+(.*)$/;
const NUMBERED = /^\d+\.\s+(.*)$/;

export function parseMarkdown(source) {
  const lines = String(source ?? "").replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let at = 0;
  while (at < lines.length) {
    const line = lines[at];
    if (!line.trim()) {
      at++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      at++;
      const body = [];
      while (at < lines.length && !CLOSE_FENCE.test(lines[at])) body.push(lines[at++]);
      if (at < lines.length) at++;
      // Blank lines before the closing fence belong to the program: a text
      // fence ending with an empty line keeps that newline.
      blocks.push({ type: "code", lang: fence[1] || "text", code: body.join("\n") });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1].length, text: heading[2].trim() });
      at++;
      continue;
    }
    const bullet = BULLET.exec(line);
    if (bullet) {
      const items = [];
      while (at < lines.length) {
        const item = BULLET.exec(lines[at]);
        if (!item) break;
        items.push(item[1]);
        at++;
      }
      blocks.push({ type: "list", ordered: false, items });
      continue;
    }
    const numbered = NUMBERED.exec(line);
    if (numbered) {
      const items = [];
      while (at < lines.length) {
        const item = NUMBERED.exec(lines[at]);
        if (!item) break;
        items.push(item[1]);
        at++;
      }
      blocks.push({ type: "list", ordered: true, items });
      continue;
    }
    const paragraph = [line];
    at++;
    while (at < lines.length && lines[at].trim() && !FENCE.test(lines[at]) && !HEADING.test(lines[at]) && !BULLET.test(lines[at]) && !NUMBERED.test(lines[at])) {
      paragraph.push(lines[at++]);
    }
    blocks.push({ type: "paragraph", text: paragraph.join("\n") });
  }
  return blocks;
}

// Code spans win over emphasis at the same position; emphasis cannot start or
// end with whitespace, so "2 * 2 * 2" stays multiplication.
const INLINE = /`([^`]+)`|\*\*([^*]+?)\*\*|\*([^*\s](?:[^*]*[^*\s])?)\*/g;

export function parseInline(text) {
  const source = String(text ?? "");
  const tokens = [];
  let at = 0;
  for (const match of source.matchAll(INLINE)) {
    if (match.index > at) tokens.push({ type: "text", text: source.slice(at, match.index) });
    if (match[1] !== undefined) tokens.push({ type: "code", text: match[1] });
    else if (match[2] !== undefined) tokens.push({ type: "strong", text: match[2] });
    else tokens.push({ type: "em", text: match[3] });
    at = match.index + match[0].length;
  }
  if (at < source.length) tokens.push({ type: "text", text: source.slice(at) });
  return tokens;
}
