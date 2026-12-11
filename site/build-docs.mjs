#!/usr/bin/env node
/**
 * Publishes docs/CAPABILITIES.md on agimator.com, as:
 *   /docs                    static HTML (readable without JavaScript, by people, crawlers and agents)
 *   /docs/capabilities.md    the raw Markdown, for agents
 *   /llms.txt                an index pointing agents at the above
 * docs/CAPABILITIES.md stays the only source; run by `npm run site:build`.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "site", "dist");
const SOURCE = "docs/CAPABILITIES.md";
const GITHUB = "https://github.com/Archetapp/Agimator";
const SITE = "https://agimator.com";

const escapeHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function slugify(text) {
  return text
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

/** Repo-relative links (../spec/format.md) point at GitHub; the page's own file points at /docs. */
function resolveHref(href) {
  if (/^(https?:|mailto:|#)/i.test(href)) return href;
  const [path, hash = ""] = href.split("#");
  const repoPath = posix.normalize(posix.join(posix.dirname(SOURCE), path));
  if (repoPath === SOURCE) return `/docs${hash ? `#${hash}` : ""}`;
  return `${GITHUB}/blob/main/${repoPath}${hash ? `#${hash}` : ""}`;
}

function inline(text) {
  const codes = [];
  let s = text.replace(/`([^`]+)`/g, (_, code) => {
    codes.push(`<code>${escapeHtml(code.replace(/\\\|/g, "|"))}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  s = escapeHtml(s.replace(/\\\|/g, "|"));
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
    const url = resolveHref(href.replace(/&amp;/g, "&"));
    const external = /^https?:/.test(url) && !url.startsWith(SITE);
    return `<a href="${escapeHtml(url)}"${external ? ' target="_blank" rel="noreferrer"' : ""}>${label}</a>`;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[Number(i)]);
}

const LIST_ITEM = /^(\s*)([-*]|\d+\.)\s+(.*)$/;

function splitRow(line) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim());
}

/** Renders a run of list lines (nested by indentation) starting at `i`; returns [html, next index]. */
function renderList(lines, i) {
  const first = LIST_ITEM.exec(lines[i]);
  const indent = first[1].length;
  const ordered = /\d/.test(first[2]);
  const start = ordered ? Number.parseInt(first[2], 10) : 1;
  let html = ordered ? `<ol${start !== 1 ? ` start="${start}"` : ""}>` : "<ul>";
  while (i < lines.length) {
    const m = LIST_ITEM.exec(lines[i]);
    if (!m || m[1].length < indent) break;
    if (m[1].length > indent) {
      const [nested, next] = renderList(lines, i);
      html = html.replace(/<\/li>$/, `${nested}</li>`);
      i = next;
      continue;
    }
    html += `<li>${inline(m[3])}</li>`;
    i += 1;
  }
  return [`${html}${ordered ? "</ol>" : "</ul>"}`, i];
}

function renderMarkdown(markdown) {
  const lines = markdown.replace(/<!--[\s\S]*?-->/g, "").split("\n");
  const toc = [];
  let title = "";
  let html = "";
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const text = heading[2].trim();
      if (level === 1) title = text;
      const id = slugify(text);
      if (level === 2) toc.push({ id, text });
      html += level === 1 ? `<h1>${inline(text)}</h1>` : `<h${level} id="${id}"><a class="docs-anchor" href="#${id}">${inline(text)}</a></h${level}>`;
      i += 1;
    } else if (/^-{3,}\s*$/.test(line)) {
      html += "<hr />";
      i += 1;
    } else if (/^\s*>/.test(line)) {
      const quoted = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quoted.push(lines[i++].replace(/^\s*>\s?/, ""));
      html += `<blockquote><p>${inline(quoted.join(" "))}</p></blockquote>`;
    } else if (line.trim().startsWith("|") && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] ?? "")) {
      const head = splitRow(line);
      i += 2;
      let body = "";
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        body += `<tr>${splitRow(lines[i++]).map((cell) => `<td>${inline(cell)}</td>`).join("")}</tr>`;
      }
      html += `<div class="docs-table"><table><thead><tr>${head.map((cell) => `<th>${inline(cell)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>`;
    } else if (LIST_ITEM.test(line)) {
      const [list, next] = renderList(lines, i);
      html += list;
      i = next;
    } else {
      const para = [lines[i++].trim()];
      while (i < lines.length && lines[i].trim() && !/^(#|>|\||-{3,}\s*$)/.test(lines[i].trim()) && !LIST_ITEM.test(lines[i])) para.push(lines[i++].trim());
      html += `<p>${inline(para.join(" "))}</p>`;
    }
  }
  return { title, toc, html };
}

function page({ title, toc, html }) {
  const description = "What Agimator supports on Web, iOS, macOS, Android, Flutter and React Native, the tools AI agents get over MCP, and what is shipped vs planned.";
  return `<!doctype html>
<html lang="en" data-theme="light">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(title)} — Agimator Docs</title>
    <meta name="description" content="${escapeHtml(description)}" />
    <link rel="canonical" href="${SITE}/docs" />
    <link rel="alternate" type="text/markdown" href="/docs/capabilities.md" title="Markdown for agents" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <meta property="og:type" content="article" />
    <meta property="og:site_name" content="Agimator" />
    <meta property="og:url" content="${SITE}/docs" />
    <meta property="og:title" content="${escapeHtml(title)} — Agimator" />
    <meta property="og:description" content="${escapeHtml(description)}" />
    <meta property="og:image" content="https://www.agimator.com/api/og" />
    <link rel="stylesheet" href="/style.css" />
    <script>
      try {
        var saved = localStorage.getItem("agimator-docs-theme");
        var dark = saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
        document.documentElement.dataset.theme = dark ? "dark" : "light";
      } catch (e) {}
    </script>
  </head>
  <body>
    <header class="nav">
      <div class="wrap nav-inner">
        <a href="/" class="brand"><img src="/favicon.svg" width="24" height="24" alt="" /><span>Agimator</span></a>
        <nav class="nav-links" aria-label="Main">
          <a href="/#why">Why</a>
          <a href="/#studio">Studio &amp; MCP</a>
          <a href="/explore">Explore</a>
          <a href="/docs" aria-current="page">Docs</a>
          <a href="/#roadmap">Roadmap</a>
        </nav>
        <div class="nav-right">
          <button type="button" class="btn btn-sm btn-ghost" id="theme-toggle" title="Toggle Light / Dark theme">Dark</button>
          <a href="/studio/" class="btn btn-sm btn-primary">Open Studio</a>
        </div>
      </div>
    </header>
    <main class="wrap docs-layout">
      <aside class="docs-toc" aria-label="On this page">
        <div class="docs-toc-title">On this page</div>
        <ol>${toc.map(({ id, text }) => `<li><a href="#${id}">${inline(text.replace(/^\d+\.\s*/, ""))}</a></li>`).join("")}</ol>
        <div class="docs-toc-links">
          <a href="/docs/capabilities.md">View as Markdown</a>
          <a href="${GITHUB}/edit/main/${SOURCE}" target="_blank" rel="noreferrer">Edit on GitHub ↗</a>
        </div>
      </aside>
      <article class="docs-body">${html}</article>
    </main>
    <footer class="footer">
      <div class="wrap footer-inner">
        <span>Agimator · MIT License</span>
        <div class="footer-links">
          <a href="/">Home</a>
          <a href="/docs">Docs</a>
          <a href="/studio/">Studio</a>
          <a href="${GITHUB}" target="_blank" rel="noreferrer">GitHub ↗</a>
        </div>
      </div>
    </footer>
    <script>
      (function () {
        var button = document.getElementById("theme-toggle");
        var sync = function () { button.textContent = document.documentElement.dataset.theme === "dark" ? "Light" : "Dark"; };
        sync();
        button.addEventListener("click", function () {
          var next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
          document.documentElement.dataset.theme = next;
          try { localStorage.setItem("agimator-docs-theme", next); } catch (e) {}
          sync();
        });
      })();
    </script>
  </body>
</html>
`;
}

const LLMS_TXT = `# Agimator

> Agent-first declarative 2D, 2.5D and 3D animation and interactive component engine. One plain-JSON .agim file renders natively on Web (TypeScript), Apple (Swift), Android (Kotlin), Flutter and React Native. Ships an MCP server (\`npx agimator mcp\`) for AI coding agents.

## Docs

- [Capabilities and platform support](${SITE}/docs/capabilities.md): what Agimator supports on each platform, every MCP tool and editor command area, and what is shipped vs planned. Read this before claiming a feature is missing.
- [Format spec](${GITHUB}/blob/main/spec/format.md): documents, timelines, values, easing, emitters
- [Components spec](${GITHUB}/blob/main/spec/components.md): parts, layout, states, transitions, triggers, bindings, accessibility
- [Scene3D spec](${GITHUB}/blob/main/spec/scene3d.md): 3D scene graph, PBR materials, rigs, glTF
- [Theme and bundle spec](${GITHUB}/blob/main/spec/bundle.md): tokens, material tokens, bundle
- [Onboarding](${GITHUB}/blob/main/docs/ONBOARDING.md): install, Studio, MCP setup, platform integration
`;

const markdown = readFileSync(join(ROOT, SOURCE), "utf8");
mkdirSync(join(OUT, "docs"), { recursive: true });
writeFileSync(join(OUT, "docs", "index.html"), page(renderMarkdown(markdown)));
writeFileSync(join(OUT, "docs", "capabilities.md"), markdown);
writeFileSync(join(OUT, "llms.txt"), LLMS_TXT);
console.log("docs: wrote site/dist/docs/index.html, site/dist/docs/capabilities.md, site/dist/llms.txt");
