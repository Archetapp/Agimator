// Agimator docs: code tabs, platform switcher, copy buttons, scrollspy, mobile nav and ⌘K search.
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

  // Scrollspy: highlight the section being read and open its group in the sidebar.
  const links = new Map([...document.querySelectorAll(".sidebar a[data-section]")].map((a) => [a.dataset.section, a]));
  const sections = [...document.querySelectorAll(".section[id]")].filter((s) => links.has(s.id));
  let active = null;
  const spy = () => {
    const line = Math.min(window.innerHeight * 0.3, 260);
    let current = null;
    for (const s of sections) {
      if (s.getBoundingClientRect().top - line <= 0) current = s;
      else break;
    }
    if (current === active) return;
    active = current;
    links.forEach((a) => a.classList.remove("is-active"));
    document.querySelectorAll(".nav-sub > li.is-open").forEach((li) => li.classList.remove("is-open"));
    if (!current) return;
    const link = links.get(current.id);
    link.classList.add("is-active");
    link.closest(".nav-sub > li")?.classList.add("is-open");
    const sidebar = document.querySelector(".sidebar");
    const r = link.getBoundingClientRect();
    const sr = sidebar.getBoundingClientRect();
    if (r.top < sr.top + 40 || r.bottom > sr.bottom - 40) sidebar.scrollTop += r.top - sr.top - sr.height / 3;
  };
  let pending = false;
  window.addEventListener(
    "scroll",
    () => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        spy();
      });
    },
    { passive: true },
  );
  spy();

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
        location.href = link.href;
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
