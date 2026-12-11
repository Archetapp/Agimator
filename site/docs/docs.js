// Agimator docs: code tabs, platform switcher, copy buttons, continuous scrolling across pages with a scrollspy,
// mobile nav and ⌘K search.
// The pages are static HTML built by tools/bba/docs-site.ts; this script only adds behavior.
(() => {
  const root = document.documentElement;
  const store = {
    get: (key) => {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    set: (key, value) => {
      try {
        localStorage.setItem(key, value);
      } catch {}
    },
  };

  // Theme
  document.querySelector(".theme-button")?.addEventListener("click", () => {
    const next = root.dataset.theme === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    store.set("agimator-docs-theme", next);
  });

  // Code tabs: a tab picks its pane; a platform tab also sets the platform for every group on the site.
  const selectTab = (code, index) => {
    code.querySelectorAll(".code-tab").forEach((t) => t.classList.toggle("is-active", t.dataset.index === index));
    code.querySelectorAll(".code-pane").forEach((p) => p.classList.toggle("is-active", p.dataset.index === index));
  };
  const applyPlatform = (platform) => {
    root.dataset.platform = platform;
    const picker = document.querySelector(".platform-picker select");
    if (picker) picker.value = platform;
    document.querySelectorAll(".code").forEach((code) => {
      const tab = code.querySelector(`.code-tab[data-platform="${platform}"]`);
      if (tab) selectTab(code, tab.dataset.index);
    });
  };
  document.addEventListener("click", (event) => {
    const tab = event.target.closest(".code-tab");
    if (!tab) return;
    const platform = tab.dataset.platform;
    if (platform) {
      const top = tab.getBoundingClientRect().top;
      store.set("agimator-docs-platform", platform);
      applyPlatform(platform);
      // Keep the clicked tab where it was even if groups above changed height.
      window.scrollBy(0, tab.getBoundingClientRect().top - top);
    } else selectTab(tab.closest(".code"), tab.dataset.index);
  });
  document.querySelector(".platform-picker select")?.addEventListener("change", (event) => {
    store.set("agimator-docs-platform", event.target.value);
    applyPlatform(event.target.value);
  });
  applyPlatform(root.dataset.platform || "web");

  // Copy
  document.addEventListener("click", async (event) => {
    const button = event.target.closest(".code-copy");
    if (!button) return;
    const pane = button.closest(".code").querySelector(".code-pane.is-active");
    try {
      await navigator.clipboard.writeText(pane.innerText.replace(/\n$/, ""));
      button.textContent = "Copied";
    } catch {
      button.textContent = "Press ⌘C";
    }
    setTimeout(() => (button.textContent = "Copy"), 1400);
  });

  // Mobile navigation
  const menu = document.querySelector(".menu-button");
  const setNav = (open) => {
    document.body.classList.toggle("nav-open", open);
    menu?.setAttribute("aria-expanded", String(open));
  };
  menu?.addEventListener("click", () => setNav(!document.body.classList.contains("nav-open")));
  document.querySelector(".sidebar")?.addEventListener("click", (event) => {
    if (event.target.closest("a")) setNav(false);
  });
  // A tap on the backdrop (anywhere outside the open drawer) closes it.
  document.addEventListener("click", (event) => {
    if (document.body.classList.contains("nav-open") && !event.target.closest(".sidebar, .menu-button")) setNav(false);
  });

  // Continuous reading, like Stripe's API reference. Every page is real HTML, but as the reader nears the end (or the
  // start) of what is loaded, the next (or previous) page is fetched and joined on, so the whole reference scrolls as
  // one document. The address bar, the title and the sidebar follow the section being read, and links to anything
  // already loaded scroll to it instead of reloading.
  const content = document.querySelector(".content");
  const sidebar = document.querySelector(".sidebar");
  const order = [...sidebar.querySelectorAll(".nav-page")].map((a) => ({ slug: a.dataset.page, url: a.getAttribute("href") }));
  const pageLinks = new Map([...sidebar.querySelectorAll(".nav-page")].map((a) => [a.dataset.page, a]));
  const links = new Map([...sidebar.querySelectorAll("a[data-section]")].map((a) => [`${a.dataset.page}#${a.dataset.section}`, a]));
  const articles = new Map([...content.querySelectorAll(".doc-page")].map((a) => [a.dataset.slug, a]));
  const loading = new Set();
  const failed = new Set();
  let sections = [];
  const collect = () => {
    sections = [...content.querySelectorAll(".doc-page > .section")];
  };
  collect();
  root.classList.add("is-continuous");

  // The address bar only follows the reader once they scroll themselves, so a permalink they opened or clicked stays
  // in the address bar until they move on.
  let userScrolled = false;
  const touched = (event) => {
    if (event.type !== "keydown" || !/input|textarea|select/i.test(event.target.tagName)) userScrolled = true;
  };
  ["wheel", "touchmove", "keydown", "mousedown"].forEach((type) => window.addEventListener(type, touched, { passive: true }));

  /** The docs page a path names ("" is the introduction), or null for anything else. */
  const slugOf = (path) => {
    const p = path.replace(/\/+$/, "");
    if (p === "/docs") return "";
    return p.startsWith("/docs/") && !/\.\w+$/.test(p) ? p.slice(6) : null;
  };
  const neighbor = (slug, delta) => order[order.findIndex((e) => e.slug === slug) + delta];

  let activeKey = null;
  let activeSlug = articles.keys().next().value;
  let activeLink = null;
  const spy = () => {
    if (!sections.length) return;
    const line = Math.min(window.innerHeight * 0.3, 260);
    let current = sections[0];
    for (const s of sections) {
      if (s.getBoundingClientRect().top - line <= 0) current = s;
      else break;
    }
    const article = current.closest(".doc-page");
    const slug = article.dataset.slug;
    const key = `${slug}#${current.id}`;
    if (key === activeKey) return;
    activeKey = key;
    if (slug !== activeSlug) {
      activeSlug = slug;
      pageLinks.forEach((a, s) => {
        a.parentElement.classList.toggle("is-current", s === slug);
        if (s === slug) a.setAttribute("aria-current", "page");
        else a.removeAttribute("aria-current");
      });
      document.title = article.dataset.title;
    }
    activeLink?.classList.remove("is-active");
    sidebar.querySelectorAll(".nav-sub > li.is-open").forEach((li) => li.classList.remove("is-open"));
    activeLink = links.get(key) ?? null;
    activeLink?.classList.add("is-active");
    activeLink?.closest(".nav-sub > li")?.classList.add("is-open");
    const shown = activeLink ?? pageLinks.get(slug);
    if (shown) {
      const r = shown.getBoundingClientRect();
      const sr = sidebar.getBoundingClientRect();
      if (r.top < sr.top + 40 || r.bottom > sr.bottom - 40) sidebar.scrollTop += r.top - sr.top - sr.height / 3;
    }
    if (userScrolled) {
      const url = current.classList.contains("level-1") ? article.dataset.url : `${article.dataset.url}#${current.id}`;
      if (url !== location.pathname + location.hash) history.replaceState(history.state, "", url);
    }
  };

  const fetchPage = async (entry) => {
    loading.add(entry.slug);
    try {
      const response = await fetch(entry.url, { headers: { Accept: "text/html" } });
      if (!response.ok) throw new Error(String(response.status));
      const article = new DOMParser().parseFromString(await response.text(), "text/html").querySelector(".doc-page");
      if (!article) throw new Error("no article");
      return document.adoptNode(article);
    } catch {
      failed.add(entry.slug);
      return null;
    } finally {
      loading.delete(entry.slug);
    }
  };
  const canLoad = (entry) => entry && !articles.has(entry.slug) && !loading.has(entry.slug) && !failed.has(entry.slug);
  const added = (article) => {
    articles.set(article.dataset.slug, article);
    applyPlatform(root.dataset.platform || "web");
    collect();
    requestAnimationFrame(extend);
  };
  async function extend() {
    const all = content.querySelectorAll(".doc-page");
    const below = document.documentElement.scrollHeight - window.scrollY - window.innerHeight;
    const next = neighbor(all[all.length - 1].dataset.slug, 1);
    if (below < window.innerHeight * 1.5 && canLoad(next)) {
      const article = await fetchPage(next);
      if (article && !articles.has(next.slug)) {
        [...content.querySelectorAll(".doc-page")].pop().after(article);
        added(article);
      }
    }
    const prev = neighbor(all[0].dataset.slug, -1);
    if (userScrolled && window.scrollY < window.innerHeight && canLoad(prev)) {
      const article = await fetchPage(prev);
      if (article && !articles.has(prev.slug)) {
        // Insert above without moving what the reader is looking at (html has overflow-anchor: none, so this is the
        // only correction, on every browser).
        const height = document.documentElement.scrollHeight;
        content.querySelector(".doc-page").before(article);
        window.scrollBy(0, document.documentElement.scrollHeight - height);
        added(article);
      }
    }
  }

  /** Opens every collapsed field list around an element so it can be shown. */
  const reveal = (el) => {
    for (let d = el.closest("details"); d; d = d.parentElement?.closest("details")) d.open = true;
  };
  /** Shows a docs URL: scrolls to it if its page is loaded, otherwise loads it. Returns false for other URLs. */
  const go = (href, push) => {
    const url = new URL(href, location.href);
    const slug = url.origin === location.origin ? slugOf(url.pathname) : null;
    if (slug === null) return false;
    const article = articles.get(slug);
    if (!article) {
      location.href = url.href;
      return true;
    }
    const id = decodeURIComponent(url.hash.slice(1));
    const target = (id && article.querySelector(`[id="${CSS.escape(id)}"]`)) || article;
    reveal(target);
    userScrolled = false;
    target.scrollIntoView();
    const clean = `${article.dataset.url}${target === article ? "" : url.hash}`;
    if (push) history.pushState(null, "", clean);
    else history.replaceState(null, "", clean);
    spy();
    return true;
  };
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const a = event.target.closest("a[href]");
    if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
    const raw = a.getAttribute("href");
    // An in-page link (#id) belongs to the page its article came from, not to whatever the address bar shows.
    const base = raw.startsWith("#") ? new URL(a.closest(".doc-page")?.dataset.url ?? location.pathname, location.href) : location.href;
    if (go(new URL(raw, base).href, true)) event.preventDefault();
  });
  window.addEventListener("popstate", () => {
    if (!go(location.href, false)) location.reload();
  });
  if (location.hash) {
    const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (target?.closest("details:not([open])")) {
      reveal(target);
      target.scrollIntoView();
    }
  }

  let pending = false;
  window.addEventListener(
    "scroll",
    () => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        spy();
        extend();
      });
    },
    { passive: true },
  );
  spy();
  extend();

  // Search
  const overlay = document.querySelector(".search");
  const input = overlay.querySelector(".search-input");
  const list = overlay.querySelector(".search-results");
  let index = null;
  let results = [];
  let selected = 0;
  const KIND_RANK = { page: 0, tool: 1, command: 1, field: 2, section: 3 };
  const escape = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  const score = (entry, q) => {
    const title = entry.title.toLowerCase();
    if (title === q) return 0;
    if (title.startsWith(q)) return 1;
    const last = title.split(/[.\s/]/).pop();
    if (last.startsWith(q)) return 2;
    if (title.includes(q)) return 3;
    const words = q.split(/\s+/);
    if (words.every((w) => title.includes(w) || entry.page.toLowerCase().includes(w))) return 4;
    return -1;
  };
  const render = () => {
    const q = input.value.trim().toLowerCase();
    if (!index) return;
    results = q
      ? index
          .map((e) => [e, score(e, q)])
          .filter(([, s]) => s >= 0)
          .sort((a, b) => a[1] - b[1] || KIND_RANK[a[0].kind] - KIND_RANK[b[0].kind] || a[0].title.length - b[0].title.length)
          .slice(0, 40)
          .map(([e]) => e)
      : index.filter((e) => e.kind === "page");
    selected = 0;
    list.innerHTML = results.length
      ? results
          .map(
            (e, i) =>
              `<li class="${i === 0 ? "is-selected" : ""}" role="option"><a href="${e.url}"><span class="search-kind">${e.kind}</span><span class="search-title${
                e.kind === "page" || e.kind === "section" ? " is-prose" : ""
              }">${escape(e.title)}</span><span class="search-page">${escape(e.page)}</span></a></li>`,
          )
          .join("")
      : `<li class="search-empty">No results for “${escape(input.value)}”</li>`;
  };
  const move = (delta) => {
    const items = list.querySelectorAll("li[role=option]");
    if (!items.length) return;
    items[selected]?.classList.remove("is-selected");
    selected = (selected + delta + items.length) % items.length;
    items[selected].classList.add("is-selected");
    items[selected].scrollIntoView({ block: "nearest" });
  };
  const open = async () => {
    overlay.hidden = false;
    input.value = "";
    input.focus();
    if (!index) {
      list.innerHTML = `<li class="search-empty">Loading…</li>`;
      index = await fetch("/docs/search.json").then((r) => r.json());
    }
    render();
  };
  const close = () => {
    overlay.hidden = true;
  };
  document.querySelector(".search-button")?.addEventListener("click", open);
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) close();
    if (event.target.closest("a")) close();
  });
  input.addEventListener("input", render);
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") move(1);
    else if (event.key === "ArrowUp") move(-1);
    else if (event.key === "Enter") {
      const link = list.querySelectorAll("li[role=option] a")[selected];
      if (link) {
        close();
        if (!go(link.href, true)) location.href = link.href;
      }
    } else return;
    event.preventDefault();
  });
  document.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      overlay.hidden ? open() : close();
    } else if (event.key === "/" && overlay.hidden && !/input|textarea|select/i.test(document.activeElement.tagName)) {
      event.preventDefault();
      open();
    } else if (event.key === "Escape" && !overlay.hidden) close();
  });
})();
