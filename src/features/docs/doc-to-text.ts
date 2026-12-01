/**
 * Turns a docs page (its <article>) into plain Markdown text for the "Copy page" button, so a reader can paste the
 * whole page into ChatGPT or Claude. The text is read from the page itself at the moment of the click, so it always
 * matches what the page shows.
 *
 * Headings become #, ## and ###, lists become "- " and "1. ", tables become Markdown tables, <pre> becomes a fenced
 * code block, <strong> becomes **bold** and <code> becomes `code`. Anything before the <h1> (the "Integrations"
 * badge) is left out, and a "Source:" line with the page's link goes right under the title.
 */

/**
 * Put this attribute on an element to copy other text in its place, for example a placeholder instead of a secret
 * URL. An empty value leaves the element out of the copy. The page still shows the element as it is.
 */
export const COPY_TEXT_ATTRIBUTE = "data-copy-text";

const BLOCK_TAGS = new Set([
  "address", "article", "aside", "blockquote", "details", "div", "dl", "figure", "footer", "h1", "h2", "h3", "h4",
  "h5", "h6", "header", "hr", "li", "main", "nav", "ol", "p", "pre", "section", "summary", "table", "ul",
]);

/** Never part of the readable text. */
const SKIPPED_TAGS = new Set([
  "button", "iframe", "input", "noscript", "script", "select", "style", "svg", "template", "textarea",
]);

type BlockContext = { inListItem: boolean };

function isSkipped(element: Element): boolean {
  return (
    SKIPPED_TAGS.has(element.localName) ||
    element.hasAttribute("hidden") ||
    element.getAttribute("aria-hidden") === "true"
  );
}

function isElement(node: Node): node is Element {
  return node.nodeType === Node.ELEMENT_NODE;
}

function isBlock(element: Element): boolean {
  return BLOCK_TAGS.has(element.localName);
}

/** Collapses runs of spaces and trims each line; keeps the line breaks that <br> made. */
function tidy(text: string): string {
  return text
    .split("\n")
    .map((line) => line.replace(/ {2,}/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Wraps text in a Markdown marker (** or *) but keeps its outer spaces outside the marker. */
function wrap(text: string, marker: string): string {
  const core = text.trim();
  if (!core) return text;
  const lead = text.startsWith(" ") ? " " : "";
  const trail = text.endsWith(" ") ? " " : "";
  return `${lead}${marker}${core}${marker}${trail}`;
}

function inlineCode(text: string): string {
  const code = text.replace(/\s+/g, " ").trim();
  if (!code) return "";
  const ticks = code.includes("`") ? "``" : "`";
  const pad = ticks.length > 1 ? " " : "";
  return `${ticks}${pad}${code}${pad}${ticks}`;
}

function isSpan(node: Node): boolean {
  return isElement(node) && node.localName === "span" && !isSkipped(node);
}

function isBlankText(node: Node): boolean {
  return node.nodeType === Node.TEXT_NODE && !(node.textContent ?? "").trim();
}

/**
 * Inline Markdown for a run of sibling nodes. Two side-by-side <span> boxes (a name and its meaning, as in the
 * field lists) are joined with " — " so their words don't run together.
 */
function inlineNodes(nodes: readonly Node[]): string {
  let text = "";
  let previousWasSpan = false;
  for (const node of nodes) {
    if (isBlankText(node)) {
      text += inline(node);
      continue;
    }
    const span = isSpan(node);
    const part = inline(node);
    if (span && previousWasSpan && part.trim()) text += " — ";
    text += part;
    if (part.trim()) previousWasSpan = span;
  }
  return text;
}

function inline(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? "").replace(/\s+/g, " ");
  if (!isElement(node) || isSkipped(node)) return "";

  const replacement = node.getAttribute(COPY_TEXT_ATTRIBUTE);
  const tag = node.localName;

  if (tag === "code" || tag === "kbd" || tag === "samp") return inlineCode(replacement ?? node.textContent ?? "");
  if (replacement !== null) return replacement;
  if (tag === "br") return "\n";

  const text = inlineNodes(Array.from(node.childNodes));
  if (tag === "strong" || tag === "b") return wrap(text, "**");
  if (tag === "em" || tag === "i") return wrap(text, "*");
  if (tag === "a") {
    const href = (node as HTMLAnchorElement).href;
    const label = text.trim();
    if (!label || !href || node.getAttribute("href")?.startsWith("#")) return text;
    return `[${label}](${href})`;
  }
  return text;
}

function indent(text: string, spaces: number): string {
  const pad = " ".repeat(spaces);
  return text
    .split("\n")
    .map((line, index) => (index === 0 || !line ? line : `${pad}${line}`))
    .join("\n");
}

function list(element: Element, ordered: boolean): string {
  const items: string[] = [];
  let number = 0;
  for (const item of Array.from(element.children)) {
    if (item.localName !== "li" || isSkipped(item)) continue;
    number += 1;
    let parts = blocks(item, { inListItem: true });
    // The steps show their number in a badge of their own; the "1. " marker already carries it.
    if (ordered && parts.length > 1 && parts[0] === String(number)) parts = parts.slice(1);
    if (parts.length === 0) continue;
    const marker = ordered ? `${number}. ` : "- ";
    items.push(`${marker}${indent(parts.join("\n"), marker.length)}`);
  }
  return items.join("\n");
}

function tableCell(cell: Element): string {
  return tidy(inlineNodes(Array.from(cell.childNodes))).replace(/\n/g, " ").replace(/\|/g, "\\|");
}

function table(element: HTMLTableElement): string {
  const rows = Array.from(element.rows)
    .filter((row) => !isSkipped(row))
    .map((row) => Array.from(row.cells).map(tableCell));
  if (rows.length === 0) return "";
  const columns = Math.max(...rows.map((row) => row.length));
  const line = (cells: string[]) =>
    `| ${Array.from({ length: columns }, (_, index) => cells[index] ?? "").join(" | ")} |`;
  const [header, ...body] = rows;
  return [line(header), `| ${Array.from({ length: columns }, () => "---").join(" | ")} |`, ...body.map(line)].join("\n");
}

function codeBlock(element: Element): string {
  const code = (element.textContent ?? "").replace(/^\n+|\s+$/g, "");
  if (!code) return "";
  const fence = code.includes("```") ? "~~~" : "```";
  return `${fence}\n${code}\n${fence}`;
}

function block(element: Element, context: BlockContext): string[] {
  const replacement = element.getAttribute(COPY_TEXT_ATTRIBUTE);
  if (replacement !== null) return replacement ? [replacement] : [];

  const tag = element.localName;
  const headingLevel = /^h([1-6])$/.exec(tag)?.[1];
  if (headingLevel) {
    const text = tidy(inlineNodes(Array.from(element.childNodes)));
    if (!text) return [];
    return [context.inListItem ? `**${text}**` : `${"#".repeat(Number(headingLevel))} ${text}`];
  }

  switch (tag) {
    case "p":
    case "summary": {
      const text = tidy(inlineNodes(Array.from(element.childNodes)));
      return text ? [text] : [];
    }
    case "ul":
    case "ol": {
      const text = list(element, tag === "ol");
      return text ? [text] : [];
    }
    case "pre": {
      const text = codeBlock(element);
      return text ? [text] : [];
    }
    case "table": {
      const text = table(element as HTMLTableElement);
      return text ? [text] : [];
    }
    case "hr":
      return ["---"];
    default:
      return blocks(element, context);
  }
}

/** The Markdown blocks inside an element: block children on their own, loose text and inline elements joined up. */
function blocks(element: Element, context: BlockContext): string[] {
  const out: string[] = [];
  let run: Node[] = [];
  const flush = () => {
    const text = tidy(inlineNodes(run));
    if (text) out.push(text);
    run = [];
  };

  for (const child of Array.from(element.childNodes)) {
    if (isElement(child) && isSkipped(child)) continue;
    if (isElement(child) && isBlock(child)) {
      flush();
      out.push(...block(child, context));
    } else {
      run.push(child);
    }
  }
  flush();
  return out;
}

/** The whole doc as Markdown: the title, a "Source:" line with the page link, then the page text. */
export function docToText(article: Element, sourceUrl: string): string {
  const parts = blocks(article, { inListItem: false });
  const source = `Source: ${sourceUrl}`;
  const titleIndex = parts.findIndex((part) => part.startsWith("# "));
  const ordered = titleIndex === -1
    ? [source, ...parts]
    : [parts[titleIndex], source, ...parts.slice(titleIndex + 1)];
  return `${ordered.join("\n\n")}\n`;
}
