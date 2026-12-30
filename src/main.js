import { buildPage, isTranscriptFile, slotOf, fromBase64 } from "./page.js";
import { isZip, unzip } from "./zip.js";
import { parseFiles } from "./parse.js";
import { toTurns, turnHtml, newCtx, stepDetail, stepText } from "./render.js";
import { esc, int, plural, duration, dateTime, modelName } from "./format.js";
import { icon } from "./icons.js";

/* global __CSS__ */

const state = { sessions: [], current: null, ctx: null };

document.head.appendChild(document.createElement("style")).textContent = __CSS__;
document.getElementById("boot")?.remove();
const slot = document.getElementById("transcript");
document.body.insertAdjacentHTML("beforeend", `
  <div id="app">
    <header id="bar" hidden>
      <button id="title"><span></span>${icon("chevDown", "xs")}</button>
      <div class="grow"></div>
      <button class="ibtn" id="open" title="Open another transcript">${icon("folder", "sm")}</button>
      <button class="ibtn" id="info" title="Session details">${icon("panelRight", "sm")}</button>
    </header>
    <main id="thread"></main>
  </div>
  <input type="file" id="picker" multiple hidden accept=".jsonl,.zip,.json,.txt,.html">
  <div id="menu" hidden></div>
  <dialog id="sheet"><header><span></span><button class="ibtn" data-close title="Close">${icon("x", "sm")}</button></header><div id="sheet-body"></div></dialog>
  <dialog id="zoom"><img alt=""></dialog>
  <div id="toast" role="status" hidden></div>`);

const $ = (id) => document.getElementById(id);
const thread = $("thread");

function toast(text) {
  $("toast").textContent = text;
  $("toast").hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => ($("toast").hidden = true), 2000);
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied");
  } catch {
    toast("The browser blocked copying");
  }
}

// ------------------------------------------------------------ opening files

/** Everything transcript-like among the given files, looking inside zips and exported pages. */
async function collect(entries) {
  const files = new Map();
  for (let [path, bytes] of entries) {
    if (/\.html?$/i.test(path)) bytes = slotOf(new TextDecoder().decode(bytes)) || new Uint8Array();
    if (isZip(bytes)) for (const [p, b] of await unzip(bytes, isTranscriptFile)) files.set(p, b);
    else if (isTranscriptFile(path)) files.set(path, bytes);
  }
  return files;
}

async function load(entries) {
  try {
    const files = await collect(entries);
    const sessions = parseFiles(files).filter((s) => s.items.length);
    if (!sessions.length) throw new Error("No Claude Code messages in there. Open a .jsonl transcript, or a zip that holds one.");
    for (const s of sessions) s.files = files;
    state.sessions = [...sessions, ...state.sessions];
    show(sessions[0]);
  } catch (e) {
    if (state.current) toast(e.message);
    else start(e.message);
  }
}

async function loadFiles(list) {
  await load(await Promise.all([...list].map(async (f) => [f.webkitRelativePath || f.name, new Uint8Array(await f.arrayBuffer())])));
}

function start(error) {
  $("bar").hidden = true;
  thread.innerHTML = `<div id="start"><div class="drop">
    <h1>Claude JSONL viewer</h1>
    <p>Drop a Claude Code transcript here: a <code>.jsonl</code> file, or a zip with its subagents and tool results.</p>
    ${error ? `<p class="error">${esc(error)}</p>` : ""}
    <button class="pill primary" data-open>Choose a file</button>
    <p>It is read in your browser and never uploaded.</p>
  </div></div>`;
}

$("picker").onchange = async (e) => {
  await loadFiles(e.target.files);
  e.target.value = "";
};
const pick = () => $("picker").click();
$("open").onclick = pick;

let dragDepth = 0;
const dragging = (on) => document.body.classList.toggle("dragging", on);
addEventListener("dragenter", (e) => { if (e.dataTransfer?.types.includes("Files")) { dragDepth++; dragging(true); } });
addEventListener("dragleave", () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) dragging(false); });
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  dragging(false);
  if (e.dataTransfer.files.length) loadFiles(e.dataTransfer.files);
});

// ------------------------------------------------------------ the conversation

function show(session) {
  state.current = session;
  state.ctx = newCtx(session);
  $("bar").hidden = false;
  $("title").firstElementChild.textContent = session.title;
  document.title = session.title;
  thread.innerHTML = `<div class="column"></div>`;
  thread.scrollTop = 0;
  const column = thread.firstElementChild;
  const turns = toTurns(session.items);
  let next = 0;
  // In batches, so a long session shows its start at once.
  const batch = () => {
    if (state.current !== session || !column.isConnected) return;
    const html = turns.slice(next, (next += 25)).map((t) => turnHtml(t, state.ctx)).join("");
    column.insertAdjacentHTML("beforeend", html);
    if (next < turns.length) setTimeout(batch);
  };
  batch();
}

function openStep(step, ctx, open = !step.classList.contains("open")) {
  const detail = step.querySelector(".step-d");
  const block = ctx.tools[step.dataset.tool];
  if (block && !("filled" in detail.dataset)) {
    detail.innerHTML = stepDetail(block, ctx);
    detail.dataset.filled = "";
  }
  step.classList.toggle("open", open);
}

function onClick(e, ctx) {
  const at = (selector) => e.target.closest(selector);
  let el;
  if (at("[data-open]")) return pick();
  if ((el = at("[data-href]"))) {
    if (/^https?:/i.test(el.dataset.href)) window.open(el.dataset.href, "_blank", "noopener");
    return;
  }
  if ((el = at("img[data-zoom]"))) {
    $("zoom").firstElementChild.src = el.src;
    return $("zoom").showModal();
  }
  if ((el = at("[data-copy]"))) return copy(el.closest(".codeblock").querySelector("pre").textContent);
  if ((el = at("[data-copy-io]"))) {
    const box = el.closest(".io");
    return copy(stepText(ctx.tools[el.closest(".step").dataset.tool], box.classList.contains("call")));
  }
  if ((el = at("[data-copy-turn]"))) return copy(ctx.turnTexts[el.dataset.copyTurn]);
  if ((el = at("[data-copy-user]"))) return copy(el.closest(".msg-user").querySelector(".bubble").textContent);
  if ((el = at("[data-expand]"))) {
    el.textContent = el.previousElementSibling.classList.toggle("clamped") ? "Show more" : "Show less";
    return;
  }
  if ((el = at("[data-agent]"))) return showAgent(el.dataset.agent);
  if ((el = at(".step-h"))) return openStep(el.parentElement, ctx);
  if ((el = at(".steps-h"))) el.parentElement.classList.toggle("open");
}
thread.onclick = (e) => onClick(e, state.ctx);

// ------------------------------------------------------------ sheet: agents and session details

function openSheet(title, html, ctx) {
  $("sheet").querySelector("header span").textContent = title;
  $("sheet-body").innerHTML = html;
  $("sheet-body").onclick = (e) => onClick(e, ctx);
  if (!$("sheet").open) $("sheet").showModal();
  $("sheet-body").scrollTop = 0;
}
$("sheet").onclick = (e) => { if (e.target === $("sheet") || e.target.closest("[data-close]")) $("sheet").close(); };
$("zoom").onclick = () => $("zoom").close();

function showAgent(id) {
  const agent = state.current.agents.get(id);
  const ctx = newCtx(state.current);
  openSheet(agent.description || "Agent", toTurns(agent.items).map((t) => turnHtml(t, ctx)).join(""), ctx);
}

$("info").onclick = () => {
  const { id, info, agents } = state.current;
  const rows = [
    ["Started", dateTime(info.first)],
    ["Last activity", dateTime(info.last)],
    ["Spans", duration(info.last - info.first)],
    ["Prompts", int(info.prompts)],
    ["Tool calls", int(info.toolCalls)],
    ["Cost", info.cost ? `$${info.cost.toFixed(2)}, as recorded by Claude Code` : ""],
    ["Folder", info.cwd],
    ["Branch", info.branch],
    ["Claude Code", info.version],
    ["Session", id],
  ].filter(([, v]) => v);
  const links = (list, name) => list.map((l) => `<div class="info-row"><a data-href="${esc(l.url)}">${esc(name(l))}</a></div>`).join("");
  const section = (title, html) => (html ? `<h2>${title}</h2>${html}` : "");
  openSheet("Session details", `<dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`
    + section("Tokens", info.models.filter((m) => m.input + m.output + m.cacheRead).map((m) => `<div class="info-row">${esc(modelName(m.model))}: ${int(m.input)} in, ${int(m.output)} out, ${int(m.cacheRead)} cache read, ${int(m.cacheWrite)} cache write</div>`).join(""))
    + section("Artifacts", links(info.artifacts, (a) => a.title || a.url))
    + section("Pull requests", links(info.prs, (p) => (p.number ? `${p.repo || ""}#${p.number}` : p.url)))
    + section("Agents", [...agents].map(([key, a]) => `<button class="info-row" data-agent="${esc(key)}">${esc(a.description || a.type || key)}&nbsp;›</button>`).join(""))
    + section("Files written", info.files.map((f) => `<div class="info-row">${esc(f.path)}</div>`).join("")), state.ctx);
};

// ------------------------------------------------------------ menu

function toMarkdown({ title, items }) {
  const out = [`# ${title}`];
  for (const it of items) {
    if (it.kind === "user" && it.text) out.push("## You", it.text);
    const text = (it.blocks || []).filter((b) => b.type === "text").map((b) => b.text);
    if (text.length) out.push("## Claude", ...text);
  }
  return out.join("\n\n") + "\n";
}

async function saveHtml() {
  const { title, files } = state.current;
  const url = URL.createObjectURL(new Blob([await buildPage(files, title)], { type: "text/html" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `${title.replace(/[^\p{L}\p{N}.-]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "transcript"}.html` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60e3);
}

function setAll(open) {
  for (const group of thread.querySelectorAll(".steps")) group.classList.toggle("open", open);
  if (!open) for (const step of thread.querySelectorAll(".step.open")) step.classList.remove("open");
}

const THEMES = { system: "light", light: "dark", dark: "system" };
const theme = () => document.documentElement.dataset.theme || "system";
function setTheme(name) {
  if (name === "light" || name === "dark") document.documentElement.dataset.theme = name;
  else delete document.documentElement.dataset.theme;
  try { localStorage.setItem("theme", name); } catch { /* storage can be off */ }
}
try { setTheme(localStorage.getItem("theme")); } catch { /* storage can be off */ }

function openMenu() {
  const items = [
    ...(state.sessions.length > 1 ? [...state.sessions.map((s) => [s === state.current ? "check" : "file", s.title, () => show(s)]), null] : []),
    ["folder", "Open another transcript…", pick],
    ["download", "Save as HTML", saveHtml],
    ["copy", "Copy as Markdown", () => copy(toMarkdown(state.current))],
    null,
    ["list", "Open all steps", () => setAll(true)],
    ["list", "Close all steps", () => setAll(false)],
    ["eye", `Theme: ${theme()}`, () => { setTheme(THEMES[theme()]); toast(`Theme: ${theme()}`); }],
  ];
  const menu = $("menu");
  menu.innerHTML = items.map((it, i) => (it ? `<button data-i="${i}">${icon(it[0], "sm")}<span>${esc(it[1])}</span></button>` : "<hr>")).join("");
  const r = $("title").getBoundingClientRect();
  menu.style.left = `${r.left}px`;
  menu.style.top = `${r.bottom + 4}px`;
  menu.hidden = false;
  menu.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    menu.hidden = true;
    items[b.dataset.i][2]();
  };
}
$("title").onclick = () => ($("menu").hidden ? openMenu() : ($("menu").hidden = true));
addEventListener("pointerdown", (e) => { if (!e.target.closest("#menu, #title")) $("menu").hidden = true; });
addEventListener("keydown", (e) => { if (e.key === "Escape") $("menu").hidden = true; });

// ------------------------------------------------------------ boot

const embedded = slot.textContent.trim();
slot.textContent = "";
if (embedded) load([["transcript.zip", fromBase64(embedded)]]);
else start();
