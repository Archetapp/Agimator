import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Icon } from "./icons.js";
import { copyTextToClipboard, toast } from "./store.js";

export type TableAlign = "left" | "center" | "right" | null;

export type MarkdownBlock =
  | { type: "heading"; level: number; text: string }
  | { type: "code"; lang: string; code: string }
  | { type: "table"; headers: string[]; aligns: TableAlign[]; rows: string[][] }
  | { type: "blockquote"; blocks: MarkdownBlock[] }
  | { type: "hr" }
  | { type: "list"; ordered: boolean; start: number; items: Array<{ text: string; checked?: boolean; indent: number }> }
  | { type: "paragraph"; text: string };

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("-") || !trimmed.includes("|")) return false;
  const cells = splitTableRow(trimmed);
  if (cells.length === 0) return false;
  return cells.every((cell) => /^:?-{3,}:?$/.test(cell.trim()));
}

function splitTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === "\\" && s[i + 1] === "|") {
      cur += "|";
      i += 1;
    } else if (s[i] === "|") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += s[i]!;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseAligns(separatorLine: string): TableAlign[] {
  return splitTableRow(separatorLine).map((cell) => {
    const t = cell.trim();
    const left = t.startsWith(":");
    const right = t.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    if (left) return "left";
    return null;
  });
}

function isFenceStart(line: string): { marker: string; lang: string } | null {
  const match = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
  if (!match) return null;
  return { marker: match[1]!, lang: match[2]!.trim() };
}

function isHr(line: string): boolean {
  return /^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(line);
}

function matchUnordered(line: string): { indent: number; text: string; checked?: boolean } | null {
  const match = line.match(/^(\s*)[-*+•]\s+(.*)$/);
  if (!match) return null;
  const indent = match[1]!.length;
  const body = match[2]!;
  const task = body.match(/^\[([ xX])\]\s+(.*)$/);
  if (task) return { indent, checked: task[1]!.toLowerCase() === "x", text: task[2]! };
  return { indent, text: body };
}

function matchOrdered(line: string): { indent: number; num: number; text: string } | null {
  const match = line.match(/^(\s*)(\d+)[.)]\s+(.*)$/);
  if (!match) return null;
  return { indent: match[1]!.length, num: Number(match[2]!), text: match[3]! };
}

function isBlockStarter(lines: string[], idx: number): boolean {
  const line = lines[idx]!;
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (isFenceStart(line)) return true;
  if (/^\s*#{1,6}\s+/.test(line)) return true;
  if (isHr(line)) return true;
  if (/^\s*>\s?/.test(line)) return true;
  if (matchUnordered(line) || matchOrdered(line)) return true;
  if (trimmed.includes("|") && idx + 1 < lines.length && isTableSeparator(lines[idx + 1]!)) return true;
  return false;
}

/** Parses full GitHub-Flavored Markdown (tables, fenced code, lists, task lists, blockquotes, headings, hr, paragraphs). */
export function parseMarkdownBlocks(input: string): MarkdownBlock[] {
  const lines = input.replace(/\r\n?/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // 1. Fenced code block
    const fence = isFenceStart(line);
    if (fence) {
      const closeRe = new RegExp(`^\\s*${fence.marker[0]!}{${fence.marker.length},}\\s*$`);
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !closeRe.test(lines[i]!)) {
        codeLines.push(lines[i]!);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: "code", lang: fence.lang, code: codeLines.join("\n") });
      continue;
    }

    // 2. ATX Heading (# to ######)
    const heading = line.match(/^\s*(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1]!.length, text: heading[2]! });
      i += 1;
      continue;
    }

    // 3. Horizontal rule
    if (isHr(line)) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    // 4. GFM Table
    if (trimmed.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]!)) {
      const headers = splitTableRow(line);
      const aligns = parseAligns(lines[i + 1]!);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length) {
        const rowLine = lines[i]!;
        if (!rowLine.trim() || !rowLine.includes("|")) break;
        const cells = splitTableRow(rowLine);
        while (cells.length < headers.length) cells.push("");
        rows.push(cells.slice(0, headers.length));
        i += 1;
      }
      blocks.push({ type: "table", headers, aligns, rows });
      continue;
    }

    // 5. Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i]!)) {
        quoteLines.push(lines[i]!.replace(/^\s*>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "blockquote", blocks: parseMarkdownBlocks(quoteLines.join("\n")) });
      continue;
    }

    // 6. Unordered / Task List
    const ulFirst = matchUnordered(line);
    if (ulFirst) {
      const items: Array<{ text: string; checked?: boolean; indent: number }> = [];
      while (i < lines.length) {
        const ul = matchUnordered(lines[i]!);
        if (!ul) break;
        items.push(ul);
        i += 1;
      }
      blocks.push({ type: "list", ordered: false, start: 1, items });
      continue;
    }

    // 7. Ordered List
    const olFirst = matchOrdered(line);
    if (olFirst) {
      const items: Array<{ text: string; checked?: boolean; indent: number }> = [];
      const start = olFirst.num;
      while (i < lines.length) {
        const ol = matchOrdered(lines[i]!);
        if (!ol) break;
        items.push({ indent: ol.indent, text: ol.text });
        i += 1;
      }
      blocks.push({ type: "list", ordered: true, start, items });
      continue;
    }

    // 8. Paragraph (collect contiguous non-block-starting lines)
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length && !isBlockStarter(lines, i)) {
      paraLines.push(lines[i]!);
      i += 1;
    }
    blocks.push({ type: "paragraph", text: paraLines.join("\n") });
  }

  return blocks;
}

function safeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^(https?:|mailto:|#)/i.test(trimmed)) return trimmed;
  return null;
}

interface InlineContext {
  docNames: Set<string>;
  onSelectDoc?: (name: string) => void;
}

function renderInline(text: string, ctx: InlineContext, keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  // Matches: escaped char, inline code (``..`` or `..`), image ![alt](url), link [label](url),
  // bold+italic ***..***, bold **..** or __..__, strikethrough ~~..~~, italic *..* or _.._
  const tokenRe =
    /\\([\\`*_{}[\]()#+\-.!|>~])|``([^`]+)``|`([^`\n]+)`|!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)|\*\*\*([^*\n]+)\*\*\*|___([^_\n]+)___|\*\*([^*\n]+)\*\*|__([^_\n]+)__|~~([^~\n]+)~~|\*([^*\n]+)\*|(?<![\w])_([^_\n]+)_(?![\w])/g;

  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let seq = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIdx) {
      out.push(<span key={`${keyPrefix}-t${seq++}`}>{text.slice(lastIdx, match.index)}</span>);
    }
    const key = `${keyPrefix}-m${seq++}`;
    if (match[1] !== undefined) {
      out.push(<span key={key}>{match[1]}</span>);
    } else if (match[2] !== undefined || match[3] !== undefined) {
      const inner = (match[2] ?? match[3])!;
      if (ctx.docNames.has(inner) && ctx.onSelectDoc) {
        out.push(
          <button
            key={key}
            type="button"
            className="dock-doc-chip"
            title={`Open ${inner} on canvas`}
            onClick={() => ctx.onSelectDoc!(inner)}
          >
            {inner}
          </button>,
        );
      } else {
        out.push(<code key={key} className="dock-inline-code">{inner}</code>);
      }
    } else if (match[4] !== undefined && match[5] !== undefined) {
      const href = safeHref(match[5]);
      if (href) {
        out.push(<img key={key} className="dock-md-img" src={href} alt={match[4]} />);
      } else {
        out.push(<span key={key}>{match[0]}</span>);
      }
    } else if (match[6] !== undefined && match[7] !== undefined) {
      const href = safeHref(match[7]);
      if (href) {
        out.push(
          <a key={key} className="dock-md-link" href={href} target="_blank" rel="noreferrer">
            {renderInline(match[6], ctx, `${key}-a`)}
          </a>,
        );
      } else {
        out.push(<span key={key}>{match[6]}</span>);
      }
    } else if (match[8] !== undefined || match[9] !== undefined) {
      const inner = (match[8] ?? match[9])!;
      out.push(<strong key={key}><em>{renderInline(inner, ctx, `${key}-bi`)}</em></strong>);
    } else if (match[10] !== undefined || match[11] !== undefined) {
      const inner = (match[10] ?? match[11])!;
      if (ctx.docNames.has(inner) && ctx.onSelectDoc) {
        out.push(
          <button
            key={key}
            type="button"
            className="dock-doc-chip"
            title={`Open ${inner} on canvas`}
            onClick={() => ctx.onSelectDoc!(inner)}
          >
            {inner}
          </button>,
        );
      } else {
        out.push(<strong key={key}>{renderInline(inner, ctx, `${key}-b`)}</strong>);
      }
    } else if (match[12] !== undefined) {
      out.push(<del key={key}>{renderInline(match[12], ctx, `${key}-s`)}</del>);
    } else if (match[13] !== undefined || match[14] !== undefined) {
      const inner = (match[13] ?? match[14])!;
      out.push(<em key={key}>{renderInline(inner, ctx, `${key}-i`)}</em>);
    }
    lastIdx = tokenRe.lastIndex;
  }

  if (lastIdx < text.length) {
    out.push(<span key={`${keyPrefix}-end`}>{text.slice(lastIdx)}</span>);
  }
  return out;
}

function renderMultilineInline(text: string, ctx: InlineContext, keyPrefix: string): ReactNode[] {
  const lines = text.split("\n");
  if (lines.length === 1) return renderInline(text, ctx, keyPrefix);
  const out: ReactNode[] = [];
  lines.forEach((line, idx) => {
    if (idx > 0) out.push(<br key={`${keyPrefix}-br${idx}`} />);
    out.push(...renderInline(line.replace(/  $/, ""), ctx, `${keyPrefix}-l${idx}`));
  });
  return out;
}

const PROSE_CODE_LANGS = new Set(["text", "txt", "plain", "plaintext", "markdown", "md", "prompt"]);

export function isProseCodeLang(lang: string): boolean {
  const normalized = lang.trim().toLowerCase().split(/\s+/)[0] ?? "";
  return PROSE_CODE_LANGS.has(normalized);
}

/** Compact copy-to-clipboard button with inline checkmark feedback. */
export function CopyTextButton({
  text,
  className = "dock-md-copy-btn",
  label = "Copy",
  copiedLabel = "Copied",
  title = "Copy to clipboard",
  onCopy,
}: {
  text: string;
  className?: string;
  label?: string;
  copiedLabel?: string;
  title?: string;
  onCopy?: (value: string) => Promise<boolean> | boolean;
}): ReactElement {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    const ok = onCopy ? await onCopy(text) : await copyTextToClipboard(text);
    if (ok) {
      setCopied(true);
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setCopied(false);
      }, 1800);
    } else {
      toast("Couldn't copy to clipboard", "error");
    }
  };

  return (
    <button
      type="button"
      className={`${className}${copied ? " copied" : ""}`}
      title={copied ? copiedLabel : title}
      aria-label={copied ? copiedLabel : title}
      onClick={() => void handleCopy()}
    >
      <Icon name={copied ? "check" : "copy"} size={11} />
      <span>{copied ? copiedLabel : label}</span>
    </button>
  );
}

function CodeBlock({ lang, code }: { lang: string; code: string }): ReactElement {
  const wrap = isProseCodeLang(lang);
  return (
    <div className={`dock-md-codeblock${wrap ? " wrap" : ""}`}>
      <div className="dock-md-codehead">
        <span className="dock-md-codelang">{lang}</span>
        <CopyTextButton text={code} className="dock-md-copy-btn" title="Copy code block" />
      </div>
      <pre><code>{code}</code></pre>
    </div>
  );
}

function renderBlocks(blocks: MarkdownBlock[], ctx: InlineContext, keyPrefix: string): ReactNode[] {
  return blocks.map((block, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (block.type) {
      case "heading": {
        const lvl = Math.min(6, Math.max(1, block.level));
        return (
          <div key={key} className={`dock-heading-line h${lvl}`}>
            {renderInline(block.text, ctx, `${key}-h`)}
          </div>
        );
      }
      case "code":
        return <CodeBlock key={key} lang={block.lang} code={block.code} />;
      case "hr":
        return <hr key={key} className="dock-md-hr" />;
      case "blockquote":
        return (
          <blockquote key={key} className="dock-md-quote">
            {renderBlocks(block.blocks, ctx, `${key}-q`)}
          </blockquote>
        );
      case "table":
        return (
          <div key={key} className="dock-md-table-wrap">
            <table className="dock-md-table">
              <thead>
                <tr>
                  {block.headers.map((header, cIdx) => (
                    <th key={cIdx} style={block.aligns[cIdx] ? { textAlign: block.aligns[cIdx]! } : undefined}>
                      {renderInline(header, ctx, `${key}-th${cIdx}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} style={block.aligns[cIdx] ? { textAlign: block.aligns[cIdx]! } : undefined}>
                        {renderInline(cell, ctx, `${key}-td${rIdx}-${cIdx}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      case "list":
        return (
          <div key={key} className={`dock-md-list${block.ordered ? " ordered" : ""}`}>
            {block.items.map((item, iIdx) => {
              const depth = Math.min(3, Math.floor(item.indent / 2));
              return (
                <div key={iIdx} className="dock-bullet-line" style={depth > 0 ? { paddingLeft: depth * 12 } : undefined}>
                  {item.checked !== undefined ? (
                    <span className={`dock-md-check${item.checked ? " on" : ""}`} aria-hidden="true">
                      {item.checked ? "✓" : ""}
                    </span>
                  ) : block.ordered ? (
                    <span className="dock-md-num">{block.start + iIdx}.</span>
                  ) : (
                    <span className="dock-bullet-dot" />
                  )}
                  <span className="dock-md-li-body">{renderInline(item.text, ctx, `${key}-li${iIdx}`)}</span>
                </div>
              );
            })}
          </div>
        );
      case "paragraph":
        return (
          <div key={key} className="dock-p-line">
            {renderMultilineInline(block.text, ctx, `${key}-p`)}
          </div>
        );
    }
  });
}

/** Full GitHub-Flavored Markdown renderer for Agimator Studio Agent Dock messages. */
export function MarkdownView({
  text,
  docNames,
  onSelectDoc,
}: {
  text: string;
  docNames: Set<string>;
  onSelectDoc?: (name: string) => void;
}): ReactElement {
  const blocks = parseMarkdownBlocks(text);
  return <div className="dock-rich">{renderBlocks(blocks, { docNames, onSelectDoc }, "md")}</div>;
}
