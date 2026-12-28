// Small application kit: DOM helper, router with transitions, command palette, notifications,
// settings, tables, charts and motion. No dependencies.
import { reducedMotion } from "./scene.js";
export { reducedMotion };

const SVG = "http://www.w3.org/2000/svg";
export function h(tag, attrs, ...kids) {
  const svg = /^(svg|g|path|rect|circle|line|text|title|polyline)$/.test(tag);
  const n = svg ? document.createElementNS(SVG, tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k === "class") n.setAttribute("class", v);
    else if (k === "value" || k === "checked") n[k] = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  n.append(...kids.flat(9).filter((c) => c !== null && c !== undefined && c !== false));
  return n;
}

const ICONS = {
  home: "M3 11l9-7 9 7v9h-6v-6H9v6H3z",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  list: "M4 6h16M4 12h16M4 18h16",
  chart: "M4 20V4M4 20h16M8 16v-5M12 16V8M16 16v-3",
  cube: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9",
  search: "M11 4a7 7 0 100 14 7 7 0 000-14zM20 20l-4-4",
  bell: "M6 16V10a6 6 0 1112 0v6l2 2H4zM10 21h4",
  gear: "M12 9a3 3 0 100 6 3 3 0 000-6zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2",
  star: "M12 3l2.7 5.8 6.3.8-4.6 4.4 1.2 6.2L12 17l-5.6 3.2 1.2-6.2L3 9.6l6.3-.8z",
  menu: "M4 7h16M4 12h16M4 17h16",
  pin: "M12 21s7-6.2 7-11.5A7 7 0 005 9.5C5 14.8 12 21 12 21zM12 7.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5z",
  image: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 8h.01",
  edit: "M4 20h4L19 9l-4-4L4 16zM13 7l4 4",
  info: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 11v6M12 7h.01",
  layers: "M12 3l9 5-9 5-9-5zM3 13l9 5 9-5",
  plus: "M12 5v14M5 12h14",
  user: "M12 4a4 4 0 100 8 4 4 0 000-8zM4 21c1-4.5 5-6 8-6s7 1.5 8 6",
  down: "M12 4v12M6 11l6 6 6-6M5 20h14",
};
export const icon = (name) =>
  h("svg", { viewBox: "0 0 24 24", class: "ic", "aria-hidden": "true" }, h("path", { d: ICONS[name] || ICONS.info }));

export const store = {
  get(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      toast("This browser is not allowing storage, so nothing was saved.");
      return false;
    }
  },
};

export function toast(message) {
  let host = document.querySelector(".toasts");
  if (!host) document.body.append((host = h("div", { class: "toasts", role: "status", "aria-live": "polite" })));
  const t = h("div", { class: "toast" }, message);
  host.append(t);
  setTimeout(() => t.classList.add("out"), 3200);
  setTimeout(() => t.remove(), 3600);
}

export function download(name, content, type = "text/csv") {
  const a = h("a", { href: content instanceof Blob ? URL.createObjectURL(content) : URL.createObjectURL(new Blob([content], { type })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 500);
}
export const toCsv = (rows) =>
  rows.map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""').replace(/^([=+@])/, "'$1")}"`).join(",")).join("\n");

export async function loadJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

// ---------- motion
export function countUp(node, value, format = (v) => Math.round(v).toLocaleString("en-US")) {
  if (reducedMotion()) return void (node.textContent = format(value));
  const start = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - start) / 1100);
    node.textContent = format(value * (1 - Math.pow(1 - k, 4)));
    if (k < 1 && node.isConnected) requestAnimationFrame(step);
    else node.textContent = format(value);
  };
  node.textContent = format(0);
  requestAnimationFrame(step);
}

let observer;
export function reveal(root = document) {
  observer ||= new IntersectionObserver(
    (entries) =>
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        e.target.classList.add("in");
        observer.unobserve(e.target);
        if (e.target.dataset.count !== undefined) countUp(e.target, +e.target.dataset.count, formats[e.target.dataset.format || "int"]);
      }),
    { threshold: 0.12 }
  );
  root.querySelectorAll("[data-reveal]:not(.in), [data-count]:not(.in)").forEach((n, i) => {
    n.style.setProperty("--delay", (i % 6) * 60 + "ms");
    observer.observe(n);
  });
}
export const formats = {
  int: (v) => Math.round(v).toLocaleString("en-US"),
  pct: (v) => Math.round(v) + "%",
  pct1: (v) => v.toFixed(1) + "%",
  dec2: (v) => v.toFixed(2),
  dec3: (v) => v.toFixed(3),
  signed: (v) => (v > 0 ? "+" : "") + v.toFixed(2),
  money: (v) => "$" + Math.round(v).toLocaleString("en-US"),
};
export const stat = (label, value, format = "int", note) =>
  h("div", { class: "stat", "data-reveal": "" }, h("span", { class: "stat-label" }, label),
    h("strong", { "data-count": value, "data-format": format }, formats[format](value)), note && h("span", { class: "stat-note" }, note));

export const card = (title, ...kids) =>
  h("section", { class: "card", "data-reveal": "" }, title && h("h2", null, title), ...kids);
export const pageHead = (title, sub, ...actions) =>
  h("div", { class: "page-head" }, h("div", null, h("h1", null, title), sub && h("p", null, sub)), h("div", { class: "page-actions" }, actions));
export const empty = (title, text, action) =>
  h("div", { class: "empty" }, h("h3", null, title), h("p", null, text), action);
export function segmented(options, value, onChange, label) {
  const group = h("div", { class: "segmented", role: "group", "aria-label": label });
  for (const [val, text] of options) {
    const b = h("button", { type: "button", "aria-pressed": String(val === value) }, text);
    b.onclick = () => {
      group.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      onChange(val);
    };
    group.append(b);
  }
  return group;
}
export const field = (label, control) => {
  control.id ||= "f" + Math.random().toString(36).slice(2, 8);
  return h("div", { class: "field" }, h("label", { for: control.id }, label), control);
};

// ---------- charts
export function lineChart({ series, labels, height = 280, format = (v) => v.toFixed(2), band, zero }) {
  const W = 760, H = height, L = 52, B = 30, T = 12, R = 24;
  const values = series.flatMap((s) => s.values).concat(band ? [...band.low, ...band.high] : []).filter((v) => v != null);
  let lo = Math.min(...values), hi = Math.max(...values);
  if (zero) (lo = Math.min(lo, 0)), (hi = Math.max(hi, 0));
  const pad = (hi - lo || 1) * 0.08;
  lo -= pad;
  hi += pad;
  const x = (i) => L + (i * (W - L - R)) / Math.max(1, labels.length - 1);
  const y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B);
  const svg = h("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img", "aria-label": series.map((s) => s.name).join(" and ") });
  for (let i = 0; i <= 4; i++) {
    const v = lo + ((hi - lo) * i) / 4;
    svg.append(h("line", { class: "gridline", x1: L, x2: W - R, y1: y(v), y2: y(v) }), h("text", { x: L - 8, y: y(v) + 4, "text-anchor": "end" }, format(v)));
  }
  const every = Math.ceil(labels.length / 8);
  labels.forEach((l, i) => i % every === 0 && svg.append(h("text", { x: x(i), y: H - 8, "text-anchor": "middle" }, String(l))));
  if (band) {
    const d = band.high.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join("") + band.low.map((v, i) => `L${x(i)},${y(v)}`).reverse().join("") + "Z";
    svg.append(h("path", { d, class: "band", fill: series[0].color }));
  }
  for (const s of series) {
    let pen = false;
    const d = s.values.map((v, i) => (v == null ? ((pen = false), "") : `${pen ? "L" : ((pen = true), "M")}${x(i)},${y(v)}`)).join("");
    svg.append(h("path", { d, class: "draw" + (s.dash ? " dash" : ""), stroke: s.color, pathLength: s.dash ? null : 1 }));
    s.values.forEach((v, i) => v != null && svg.append(h("circle", { cx: x(i), cy: y(v), r: 3.5, fill: s.color, class: "dot" }, h("title", null, `${s.name}, ${labels[i]}: ${format(v)}`))));
  }
  return h("div", { class: "scroll" }, svg);
}

export function barList(rows, { format = formats.int, max, onClick } = {}) {
  const top = max ?? Math.max(...rows.map((r) => r.value), 0);
  return h("div", { class: "bars" }, rows.map((r, i) =>
    h(onClick ? "button" : "div", { class: "bar", type: onClick ? "button" : null, onclick: onClick && (() => onClick(r)) },
      h("span", { class: "bar-name" }, r.name),
      h("span", { class: "bar-track" }, h("i", { style: `--w:${top ? (100 * r.value) / top : 0}%;--i:${i};${r.color ? `background:${r.color}` : ""}` })),
      h("span", { class: "bar-value" }, format(r.value)))));
}

export function columns(rows, { height = 180, format = formats.int } = {}) {
  const top = Math.max(...rows.map((r) => r.value), 1e-9);
  return h("div", { class: "scroll" }, h("div", { class: "cols", style: `height:${height}px` }, rows.map((r, i) =>
    h("div", { class: "col", title: `${r.name}: ${format(r.value)}` },
      h("i", { style: `--h:${(100 * r.value) / top}%;--i:${i};${r.color ? `background:${r.color}` : ""}` }), h("span", null, r.name)))));
}

// ---------- data table with search, sort, paging and export
export function dataTable({ cols, rows, pageSize = 20, onRow, csvName, searchLabel = "Search", filters = [], sort: first }) {
  let query = "", sort = first || null, page = 0;
  const body = h("tbody"), info = h("span", { class: "muted", "aria-live": "polite" });
  const prev = h("button", { type: "button", onclick: () => (page--, draw()) }, "Previous");
  const next = h("button", { type: "button", onclick: () => (page++, draw()) }, "Next");
  const head = h("tr", null, cols.map((c, i) =>
    h("th", { class: c.num ? "num" : null }, h("button", { type: "button", class: "th", onclick: () => {
      sort = { i, dir: sort?.i === i ? -sort.dir : c.num ? -1 : 1 };
      page = 0;
      draw();
    } }, c.label))));
  const current = () => {
    let out = rows.filter((r) => filters.every((f) => f.test(r)) &&
      (!query || cols.some((c) => String(c.get(r)).toLowerCase().includes(query))));
    if (sort) {
      const get = cols[sort.i].get;
      out = [...out].sort((a, b) => sort.dir * (typeof get(a) === "number" ? get(a) - get(b) : String(get(a)).localeCompare(String(get(b)))));
    }
    return out;
  };
  function draw() {
    const list = current();
    const pages = Math.max(1, Math.ceil(list.length / pageSize));
    page = Math.max(0, Math.min(page, pages - 1));
    head.querySelectorAll("th").forEach((th, i) => th.setAttribute("aria-sort", sort?.i === i ? (sort.dir > 0 ? "ascending" : "descending") : "none"));
    body.replaceChildren(...list.slice(page * pageSize, (page + 1) * pageSize).map((r, k) =>
      h("tr", { class: onRow ? "click" : null, style: `--i:${k}`, tabindex: onRow ? 0 : null,
        onclick: onRow && ((e) => !e.target.closest("button,a") && onRow(r)), onkeydown: onRow && ((e) => e.key === "Enter" && onRow(r)) },
        cols.map((c) => h("td", { class: [c.num && "num", c.cls?.(r)].filter(Boolean).join(" ") || null }, c.render ? c.render(r) : String(c.get(r)))))));
    if (!list.length) body.append(h("tr", null, h("td", { colspan: cols.length }, "Nothing matches. Clear the search or filters.")));
    info.textContent = `${list.length.toLocaleString("en-US")} results, page ${page + 1} of ${pages}`;
    prev.disabled = page === 0;
    next.disabled = page >= pages - 1;
  }
  const search = h("input", { type: "search", placeholder: searchLabel, "aria-label": searchLabel, oninput: (e) => ((query = e.target.value.trim().toLowerCase()), (page = 0), draw()) });
  draw();
  const node = h("div", { class: "table" },
    h("div", { class: "toolbar" }, search, ...filters.map((f) => f.control).filter(Boolean),
      csvName && h("button", { type: "button", onclick: () => download(csvName, toCsv([cols.map((c) => c.label), ...current().map((r) => cols.map((c) => c.get(r)))])) }, icon("down"), "Export CSV")),
    h("div", { class: "scroll" }, h("table", null, h("thead", null, head), body)),
    h("div", { class: "pager" }, info, h("span", null, prev, next)));
  node.redraw = () => ((page = 0), draw());
  return node;
}

// ---------- application shell
export function createApp({ name, mark, home = "index.html", nav, routes, search, notes = [], settings, prefix }) {
  const prefs = store.get(prefix + ".prefs", {});
  const applyPrefs = () => {
    document.documentElement.dataset.theme = prefs.theme || "default";
    document.documentElement.dataset.motion = prefs.motion || "on";
    document.documentElement.dataset.density = prefs.density || "comfortable";
  };
  applyPrefs();
  const main = h("main", { id: "main", tabindex: -1 });
  new MutationObserver(() => reveal(main)).observe(main, { childList: true, subtree: true }); // cards added after a fetch
  const links = new Map();
  const side = h("aside", { class: "side", id: "side" },
    h("a", { class: "brand", href: home }, mark(), h("span", null, name)),
    h("nav", { "aria-label": "Workspace" }, nav.map((n) => n.group ? h("p", { class: "group" }, n.group) :
      (links.set(n.path, h("a", { href: "#/" + n.path }, icon(n.icon), h("span", null, n.label))), links.get(n.path)))));
  const scrim = h("div", { class: "scrim", onclick: () => toggle(false) });
  const toggle = (open) => {
    document.body.classList.toggle("nav-open", open);
    burger.setAttribute("aria-expanded", String(open));
  };
  const burger = h("button", { class: "burger", type: "button", "aria-label": "Menu", "aria-expanded": "false", "aria-controls": "side", onclick: () => toggle(!document.body.classList.contains("nav-open")) }, icon("menu"));

  // command palette
  const input = h("input", { type: "text", placeholder: "Search pages and records", "aria-label": "Search", autocomplete: "off" });
  const list = h("div", { class: "results", role: "listbox" });
  const palette = h("dialog", { class: "palette", "aria-label": "Search" }, input, list);
  let active = 0, items = [];
  const commands = () => [
    ...nav.filter((n) => n.path !== undefined).map((n) => ({ label: n.label, hint: "Page", run: () => (location.hash = "#/" + n.path) })),
    ...(search?.() || []),
  ];
  const paint = () => {
    const q = input.value.trim().toLowerCase();
    items = commands().filter((c) => !q || c.label.toLowerCase().includes(q)).slice(0, 12);
    active = Math.min(active, Math.max(0, items.length - 1));
    list.replaceChildren(...(items.length ? items.map((c, i) =>
      h("button", { type: "button", role: "option", "aria-selected": String(i === active), onclick: () => run(c) }, h("span", null, c.label), h("small", null, c.hint))) :
      [h("p", { class: "muted" }, "No matches.")]));
  };
  const run = (c) => (palette.close(), c.run());
  const openPalette = () => {
    input.value = "";
    active = 0;
    paint();
    palette.showModal();
  };
  input.oninput = () => ((active = 0), paint());
  input.onkeydown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + items.length) % (items.length || 1);
      paint();
    } else if (e.key === "Enter" && items[active]) run(items[active]);
  };
  palette.onclick = (e) => e.target === palette && palette.close();
  addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      palette.open ? palette.close() : openPalette();
    }
  });

  // notifications: notes about the data and releases
  const seen = () => store.get(prefix + ".seen", 0);
  const badge = h("span", { class: "badge" });
  const drawer = h("dialog", { class: "drawer", "aria-label": "Notifications" },
    h("div", { class: "drawer-head" }, h("h2", null, "Data notes"), h("button", { type: "button", onclick: () => drawer.close() }, "Close")),
    notes.map((n) => h("article", null, h("h3", null, n.title), h("p", null, n.text), n.path && h("a", { href: "#/" + n.path, onclick: () => drawer.close() }, "Open"))));
  drawer.onclick = (e) => e.target === drawer && drawer.close();
  const paintBadge = () => {
    const unread = Math.max(0, notes.length - seen());
    badge.textContent = unread;
    badge.hidden = !unread;
  };
  paintBadge();

  const top = h("header", { class: "top" }, burger,
    h("button", { type: "button", class: "searchbtn", onclick: openPalette }, icon("search"), h("span", null, "Search"), h("kbd", null, "Ctrl K")),
    h("button", { type: "button", class: "iconbtn", "aria-label": "Notifications", onclick: () => (drawer.showModal(), store.set(prefix + ".seen", notes.length), paintBadge()) }, icon("bell"), badge),
    h("a", { class: "iconbtn", href: "#/settings", "aria-label": "Settings" }, icon("gear")));
  document.body.append(h("a", { class: "skip", href: "#main", onclick: (e) => (e.preventDefault(), main.focus()) }, "Skip to content"), side, scrim, h("div", { class: "frame" }, top, main), palette, drawer);

  function settingsView(root) {
    const set = (k, v) => ((prefs[k] = v), store.set(prefix + ".prefs", prefs), applyPrefs());
    root.append(pageHead("Settings", "Preferences are saved on this device."),
      card("Appearance",
        h("div", { class: "setting" }, h("div", null, h("h3", null, "Theme"), h("p", null, "Colour scheme of the workspace.")), segmented([["default", "Default"], ["alt", "Alternate"]], prefs.theme || "default", (v) => set("theme", v), "Theme")),
        h("div", { class: "setting" }, h("div", null, h("h3", null, "Motion"), h("p", null, "Transitions, counters and camera movement.")), segmented([["on", "On"], ["off", "Reduced"]], prefs.motion || "on", (v) => set("motion", v), "Motion")),
        h("div", { class: "setting" }, h("div", null, h("h3", null, "Density"), h("p", null, "Spacing of tables and lists.")), segmented([["comfortable", "Comfortable"], ["compact", "Compact"]], prefs.density || "comfortable", (v) => set("density", v), "Density"))),
      card("Your data",
        h("div", { class: "setting" }, h("div", null, h("h3", null, "Export"), h("p", null, "Everything this site has saved on this device, as JSON.")),
          h("button", { type: "button", onclick: () => download(prefix + "-data.json", JSON.stringify(Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith(prefix + ".")).map((k) => [k, store.get(k)])), null, 2), "application/json") }, "Download")),
        h("div", { class: "setting" }, h("div", null, h("h3", null, "Clear"), h("p", null, "Removes saved items and preferences from this browser.")),
          h("button", { type: "button", class: "danger", onclick: () => {
            if (!confirm("Remove everything saved on this device for this site?")) return;
            Object.keys(localStorage).filter((k) => k.startsWith(prefix + ".")).forEach((k) => localStorage.removeItem(k));
            location.reload();
          } }, "Clear saved data"))));
    settings?.(root);
  }

  let cleanup = null, first = true;
  async function render() {
    const [path = "", ...params] = location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
    const view = path === "settings" ? settingsView : routes[path || nav.find((n) => n.path !== undefined).path];
    toggle(false);
    const draw = async () => {
      cleanup?.();
      cleanup = null;
      const root = h("div", { class: "page" });
      main.replaceChildren(root);
      links.forEach((a, key) => a.toggleAttribute("aria-current", key === (path || nav.find((n) => n.path !== undefined).path)));
      try {
        if (!view) root.append(empty("Page not found", "That address does not match any page.", h("a", { class: "btn primary", href: "#/" }, "Go to overview")));
        else cleanup = await view(root, params);
      } catch (e) {
        console.error(e);
        root.replaceChildren(empty("This page could not be shown", "Reload the page. If it keeps happening, the data files may be missing.", h("button", { onclick: () => location.reload() }, "Reload")));
      }
      reveal(root);
      scrollTo({ top: 0, behavior: "instant" });
      document.title = `${root.querySelector("h1")?.textContent || "Workspace"} · ${name}`;
    };
    if (document.startViewTransition && !first && !reducedMotion()) document.startViewTransition(draw);
    else await draw();
    if (!first) main.focus({ preventScroll: true });
    first = false;
  }
  addEventListener("hashchange", render);
  render();
  return { rerender: render };
}
