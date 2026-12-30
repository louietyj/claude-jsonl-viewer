// Renders a session's items the way claude.ai shows them: prose, user bubbles, collapsed
// "Ran a command, read 2 files ›" groups that open into steps, and cards for plans,
// questions and artifacts. From claude-history's transcript.js.
import { esc, ago, dateTime, base, plural, int, duration, modelName } from "./format.js";
import { icon } from "./icons.js";
import { md, highlight } from "./markdown.js";

// ------------------------------------------------------------ classification
const CARD_TOOLS = new Set(["AskUserQuestion", "TodoWrite", "ExitPlanMode", "Artifact"]);
const isPlan = (n) => /update_plan$/.test(n);
const isWrap = (n) => /wrap_up$/.test(n);
const isChapter = (n) => /mark_chapter$/.test(n);
const isStartSession = (n) => /ccd_session__start_session$/.test(n) || /hand_off_to_session$/.test(n);
const isCard = (b) => {
  const n = b.name || "";
  if (n === "Artifact") return (b.input?.action || "publish") === "publish" && !b.input?.asset;
  return CARD_TOOLS.has(n) || isWrap(n) || isChapter(n) || isStartSession(n);
};
const isSilent = (n) => isPlan(n) || /read_widget_context$/.test(n);

function mcpParts(name) {
  const m = /^mcp__(.+?)__(.+)$/.exec(name || "");
  if (!m) return null;
  return { server: m[1], tool: m[2] };
}

function serverLabel(server) {
  const s = server.toLowerCase();
  if (s.includes("browser") || s.includes("playwright") || s.includes("chrome")) return "the browser";
  if (s.includes("computer-use")) return "the computer";
  if (s.startsWith("ccd_")) return "Claude";
  if (s.includes("context7")) return "Context7";
  if (s.includes("telegram")) return "Telegram";
  if (/^[0-9a-f-]{20,}$/.test(s)) return "a connector";
  return server.replace(/[_-]+/g, " ");
}

const CCD = {
  ccd_session: "managed sessions", ccd_session_mgmt: "managed sessions", ccd_pr: "checked the pull request",
  ccd_sidebar: "organised the sidebar", ccd_view: "opened a pane", ccd_window: "arranged windows",
  ccd_settings: "checked app settings", ccd_host: "used the app", ccd_directory: "changed folders",
  ccd_connectors: "checked connectors", ccd_turn: "updated the task list",
};

function category(b) {
  const n = b.name || "";
  if (/^(Bash|PowerShell)$/.test(n)) return "cmd";
  if (/^(BashOutput|KillShell|KillBash|TaskOutput|TaskStop|Monitor)$/.test(n)) return "bg";
  if (n === "Read" || n === "NotebookRead") return "read";
  if (n === "Write") return "write";
  if (/Edit$/.test(n)) return "edit";
  if (n === "Grep" || n === "Glob") return "search";
  if (n === "WebSearch" || n === "web_search") return "websearch";
  if (n === "WebFetch" || n === "web_fetch") return "webfetch";
  if (n === "Agent" || n === "Task") return "agent";
  if (n === "Skill") return "skill";
  if (n === "ToolSearch") return "toolsearch";
  if (n === "SubagentHandback" || n === "StructuredOutput") return "handback";
  if (n.startsWith("mcp__")) return "mcp:" + mcpParts(n).server;
  return "other";
}

function phrase(cat, list) {
  const n = list.length;
  const uniq = (k) => new Set(list.map((b) => b.input?.[k] || b.id)).size;
  switch (cat) {
    case "cmd": return n === 1 ? "ran a command" : `ran ${n} commands`;
    case "bg": return n === 1 ? "checked a background task" : `checked ${n} background tasks`;
    case "read": { const u = uniq("file_path"); return u === 1 ? `read ${base(list[0].input?.file_path) || "a file"}` : `read ${u} files`; }
    case "write": { const u = uniq("file_path"); return u === 1 ? "created a file" : `created ${u} files`; }
    case "edit": { const u = uniq("file_path"); return u === 1 ? "edited a file" : `edited ${u} files`; }
    case "search": return n === 1 ? "searched code" : `searched code ${n} times`;
    case "websearch": return n === 1 ? "searched the web" : `searched the web ${n} times`;
    case "webfetch": return n === 1 ? "fetched a page" : `fetched ${n} pages`;
    case "agent": return n === 1 ? "ran an agent" : `ran ${n} agents`;
    case "skill": return n === 1 ? `ran skill /${list[0].input?.skill || list[0].input?.command || "skill"}` : `ran ${n} skills`;
    case "toolsearch": return "loaded tools";
    case "handback": return "handed back the result";
    case "other": return n === 1 ? `used ${list[0].name}` : `used ${n} tools`;
    default:
      if (cat.startsWith("mcp:")) {
        const srv = cat.slice(4);
        if (CCD[srv]) return srv === "ccd_session" || srv === "ccd_session_mgmt" ? (n === 1 ? "managed a session" : `managed sessions ${n} times`) : CCD[srv];
        return `used ${serverLabel(srv)}`;
      }
      return `used ${n} tools`;
  }
}

// Command descriptions are written as instructions ("Apply fixes"); the app shows
// them as what happened ("Applied fixes"). Unknown first words stay as written.
const IRREGULAR = { run: "Ran", rerun: "Reran", "re-run": "Re-ran", read: "Read", reread: "Reread", write: "Wrote", rewrite: "Rewrote", build: "Built", rebuild: "Rebuilt", find: "Found", make: "Made", get: "Got", set: "Set", put: "Put", take: "Took", send: "Sent", begin: "Began", undo: "Undid", split: "Split", cut: "Cut", keep: "Kept", lose: "Lost", feed: "Fed" };
const REGULAR = new Set("add apply check fix update remove delete install create render test list inspect verify search extract copy move rename open close start stop kill launch compile convert generate download fetch query count show print push pull commit merge deploy publish clean sync dump scan measure compare capture screenshot rasterize export import look locate retry wait enable disable configure tail grep diff validate parse crop resize save load upload restore reset revert stage mark use try confirm review probe trace map patch format lint bump tag pin unpin archive unarchive close reopen collect gather summarize decode encode decompress unzip zip clone fork prune watch poll ping call invoke trigger kick refresh reload restart serve preview print sort filter dedupe split join".split(" "));
function pastTense(text) {
  const m = /^([A-Za-z-]+)(.*)$/s.exec(text || "");
  if (!m) return text;
  const w = m[1].toLowerCase();
  if (IRREGULAR[w]) return IRREGULAR[w] + m[2];
  if (!REGULAR.has(w)) return text;
  let p;
  if (w.endsWith("e")) p = w + "d";
  else if (/[^aeiou]y$/.test(w)) p = w.slice(0, -1) + "ied";
  else if (/^(stop|ping|pin|unpin|tag|drop|grep|plan|zip|unzip|map|patch|ship)$/.test(w) && !w.endsWith("ch")) p = /(p|g|n)$/.test(w) && !/patch|ping/.test(w) ? w + w.slice(-1) + "ed" : w + "ed";
  else p = w + "ed";
  return p.charAt(0).toUpperCase() + p.slice(1) + m[2];
}

function groupLabel(blocks, tools) {
  if (!tools.length) return thought(blocks[0]);
  if (tools.length === 1 && tools[0].input?.description && /^(Bash|PowerShell)$/.test(tools[0].name)) return pastTense(tools[0].input.description);
  const s = [...Map.groupBy(tools, category)].map(([c, list]) => phrase(c, list)).join(", ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ------------------------------------------------------------ step headers
/** [what happened, escaped HTML naming what it happened to] */
function stepHead(b) {
  const n = b.name || "";
  const inp = b.input || {};
  const code = (s) => `<code>${esc(String(s).split("\n")[0].slice(0, 160))}</code>`;
  if (n === "Bash" || n === "PowerShell") return inp.description ? [pastTense(inp.description), ""] : ["Ran", code(inp.command || "")];
  if (n === "Read") return ["Read", esc(base(inp.file_path)) + (inp.offset ? ` from line ${esc(inp.offset)}` : "")];
  if (n === "Write") return ["Created", esc(base(inp.file_path))];
  if (n === "Edit" || n === "MultiEdit") return ["Edited", esc(base(inp.file_path))];
  if (n === "NotebookEdit") return ["Edited notebook", esc(base(inp.notebook_path || inp.file_path))];
  if (n === "Grep") return ["Searched", code(inp.pattern || "") + (inp.path ? ` in ${esc(base(inp.path))}` : "")];
  if (n === "Glob") return ["Found files", code(inp.pattern || "")];
  if (n === "WebSearch" || n === "web_search") return ["Searched the web", esc(inp.query || "")];
  if (n === "WebFetch" || n === "web_fetch") return ["Fetched", esc(inp.url || "")];
  if (n === "Agent" || n === "Task") return [inp.description || "Ran an agent", esc(inp.subagent_type || "agent")];
  if (n === "Skill") return ["Ran skill", esc("/" + (inp.skill || inp.command || ""))];
  if (n === "ToolSearch") return ["Loaded tools", esc(inp.query || "")];
  if (n === "SubagentHandback" || n === "StructuredOutput") return ["Handed back the result", ""];
  if (n === "Artifact") return ["Artifact", esc(inp.action || "publish") + (inp.file_path ? " · " + esc(base(inp.file_path)) : "")];
  const m = mcpParts(n);
  if (m) {
    const desc = inp.action_summary || inp.description || inp.url || inp.query || inp.action || inp.text || "";
    return [`${serverLabel(m.server).replace(/^the /, "").replace(/^\w/, (c) => c.toUpperCase())} · ${m.tool.replace(/_/g, " ")}`, esc(String(desc).slice(0, 140))];
  }
  return [n, esc(inp.description || "")];
}

function langOf(path) {
  const ext = (String(path || "").split(".").pop() || "").toLowerCase();
  return { rs: "rust", js: "javascript", mjs: "javascript", ts: "typescript", tsx: "typescript", jsx: "javascript", py: "python", json: "json", md: "markdown", html: "xml", css: "css", toml: "ini", yml: "yaml", yaml: "yaml", ps1: "powershell", sh: "bash", sql: "sql", go: "go", java: "java", cs: "csharp", tex: "latex" }[ext] || "";
}

const SHOWN = 200_000; // more text than this in one box makes the page crawl

/** kind: "call" (boxed, as claude.ai shows a command), "out" or "out err". */
function preBox(kind, text, lang, prompt = "") {
  if (!text) return "";
  const shown = text.slice(0, SHOWN);
  const html = lang ? highlight(shown, lang) : esc(shown);
  const trunc = text.length > SHOWN ? `<div class="trunc">Showing the first ${int(SHOWN)} of ${int(text.length)} characters. Copy takes all of it.</div>` : "";
  return `<div class="io ${kind}">${prompt ? `<span class="prompt">${prompt}</span>` : ""}<pre>${html}</pre><button class="ibtn" data-copy-io title="Copy">${icon("copy", "xs")}</button></div>${trunc}`;
}

function diffHtml(patch) {
  let out = "";
  for (const h of patch || []) {
    out += `<div class="hunk">${esc(`@@ −${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`)}</div>`;
    for (const l of h.lines || []) {
      const c = l[0] === "+" ? "add" : l[0] === "-" ? "del" : "ctx";
      out += `<span class="ln ${c}">${esc(l)}</span>`;
    }
  }
  return `<div class="io"><div class="diff">${out}</div></div>`;
}

function simpleDiff(oldS, newS) {
  const a = String(oldS || "").split("\n").map((l) => `<span class="ln del">-${esc(l)}</span>`).join("");
  const b = String(newS || "").split("\n").map((l) => `<span class="ln add">+${esc(l)}</span>`).join("");
  return `<div class="io"><div class="diff">${a}${b}</div></div>`;
}

function imagesHtml(list) {
  if (!list || !list.length) return "";
  return `<div class="imgs">${list.map((s) => `<img src="${esc(s)}" data-zoom loading="lazy" alt="">`).join("")}</div>`;
}

/** What a box's Copy button copies: the whole text, even when the box shows only part of it. */
export function stepText(b, isCall) {
  const inp = b.input || {};
  if (isCall) return inp.command ?? inp.content ?? JSON.stringify(inp, null, 2);
  return b.result?.text || "";
}

export function stepDetail(b, ctx) {
  const n = b.name || "";
  const inp = b.input || {};
  const r = b.result || {};
  const err = !!r.error;
  let html = "";
  if (n === "Bash" || n === "PowerShell") {
    html += preBox("call", inp.command, n === "Bash" ? "bash" : "powershell", "$");
  } else if (n === "Edit" && !err) {
    html += r.patch?.length ? diffHtml(r.patch) : simpleDiff(inp.old_string, inp.new_string);
  } else if (n === "MultiEdit" && r.patch?.length) {
    html += diffHtml(r.patch);
  } else if (n === "Write") {
    html += r.patch?.length ? diffHtml(r.patch) : preBox("call", inp.content, langOf(inp.file_path));
  } else if (n === "Agent" || n === "Task") {
    html += `<div class="io call"><div class="prose">${md(inp.prompt || "")}</div></div>`;
    const agent = [...ctx.agents].find(([id, a]) => id === r.agentId || a.toolUseId === b.id);
    if (agent) html += `<button class="pill" data-agent="${esc(agent[0])}">${icon("bot", "sm")} Open agent transcript</button>`;
  } else {
    html += preBox("call", JSON.stringify(inp, null, 2), "json");
  }
  if (b.result) {
    const text = n === "Read" ? r.text.replace(/^\s*\d+[\t→]/gm, "") : r.text;
    if (!/^(Edit|MultiEdit|Write)$/.test(n) || err) html += preBox(err ? "out err" : "out", text, n === "Read" && !err ? langOf(inp.file_path) : "");
    html += imagesHtml(r.images);
    if (r.totalDurationMs || r.totalTokens) {
      html += `<div class="sysrow">${icon("clock", "xs")} ${duration(r.totalDurationMs)} · ${int(r.totalTokens)} tokens · ${plural(r.totalToolUseCount || 0, "tool use")}</div>`;
    }
  } else {
    html += `<div class="sysrow">${icon("alert", "xs")} No result recorded (interrupted or still running when the session ended)</div>`;
  }
  return html;
}

const thought = (b) => (b.ms ? `Thought for ${Math.max(1, Math.round(b.ms / 1000))}s` : "Thought for a moment");

function thumbsHtml(blocks) {
  const imgs = blocks.flatMap((b) => b.result?.images || []).slice(-3);
  return imgs.length ? `<span class="thumbs">${imgs.map((s) => `<img src="${esc(s)}" data-zoom loading="lazy" alt="">`).join("")}</span>` : "";
}

function stepHtml(b) {
  if (b.type === "thinking") {
    return `<div class="step"><button class="step-h"><span class="lbl">${thought(b)}</span>${icon("chevRight", "xs chev")}</button><div class="step-d" data-filled><div class="prose">${md(b.text)}</div></div></div>`;
  }
  const [verb, name] = stepHead(b);
  const state = !b.result ? "no result" : b.result.error ? "failed" : "";
  return `<div class="step" data-tool="${esc(b.id)}"><button class="step-h"><span class="lbl">${esc(verb)}${name ? ` <b>${name}</b>` : ""}</span>${countsHtml(lineCounts(b))}${state ? `<span class="state">${state}</span>` : ""}${icon("chevRight", "xs chev")}${thumbsHtml([b])}</button><div class="step-d"></div></div>`;
}

function groupHtml(blocks) {
  const tools = blocks.filter((b) => b.type === "tool");
  const failed = tools.filter((b) => b.result?.error).length;
  const label = esc(groupLabel(blocks, tools)) + (failed ? `, ${failed} failed` : "");
  const counts = countsHtml(sumCounts(tools.map(lineCounts)));
  return `<div class="steps"><button class="steps-h"><span class="lbl">${label}</span>${counts}${icon("chevRight", "xs chev")}${thumbsHtml(tools)}</button><div class="steps-body">${blocks.map(stepHtml).join("")}</div></div>`;
}

// ------------------------------------------------------------ cards
function taskCard(items, title = "Tasks") {
  if (!Array.isArray(items) || !items.length) return "";
  const lis = items.map((t) => {
    const st = t.status || "pending";
    const cls = st === "completed" ? "done" : st === "in_progress" ? "doing" : "";
    const tick = st === "completed" ? icon("check", "xs") : "";
    return `<li class="${cls}"><span class="tick">${tick}</span><span class="tx">${esc(t.content || t.activeForm || "")}</span></li>`;
  }).join("");
  const done = items.filter((t) => t.status === "completed").length;
  return `<div class="card"><div class="card-h">${icon("list", "sm")} ${esc(title)}<span style="margin-left:auto">${done}/${items.length}</span></div><ul class="tasklist">${lis}</ul></div>`;
}

function questionCard(b) {
  const qs = b.input?.questions || [];
  const answers = b.result?.answers || {};
  const resultText = b.result?.text || "";
  const body = qs.map((q) => {
    let picked = answers[q.question];
    if (!picked) {
      const m = resultText.match(new RegExp(`"${q.question.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"="([^"]*)"`));
      if (m) picked = m[1];
    }
    const opts = (q.options || []).map((o) => {
      const on = picked && (picked === o.label || String(picked).split(", ").includes(o.label));
      return `<div class="opt ${on ? "picked" : ""}">${on ? icon("check", "sm") : icon("chevRight", "sm")}<div><div>${esc(o.label)}</div>${o.description ? `<div class="od">${esc(o.description)}</div>` : ""}</div></div>`;
    }).join("");
    const known = (q.options || []).some((o) => picked && (picked === o.label || String(picked).split(", ").includes(o.label)));
    const other = picked && !known ? `<div class="answer">${esc(picked)}</div>` : "";
    return `<div class="q"><div class="qh">${esc(q.header || "Question")}</div><div class="qt">${esc(q.question)}</div>${opts}${other}</div>`;
  }).join("");
  const status = b.result ? (b.result.error ? "Not answered" : "Answered") : "Waiting for an answer";
  return `<div class="card qcard"><div class="card-h">${icon("help", "sm")} ${status}</div>${body}</div>`;
}

function artifactCard(b, ctx) {
  const inp = b.input || {};
  const r = b.result || {};
  const url = (r.text || "").match(/https:\/\/claude\.ai\/(?:code\/)?artifact\/[\w-]+/)?.[0] || inp.url || "";
  const known = (ctx?.artifacts || []).find((a) => (url && a.url === url) || (inp.file_path && a.path && base(a.path) === base(inp.file_path)));
  const title = inp.title || known?.title || (r.text || "").match(/"title"\s*:\s*"([^"]+)"/)?.[1] || base(inp.file_path || "") || "Artifact";
  const state = r.error ? "Failed" : inp.url ? "Updated" : "Published";
  return `<button class="artifact-chip" ${url ? `data-href="${esc(url)}"` : ""}>${icon("copy", "sm")}<span>${esc(title)}</span><span class="t2">${state}</span>${icon("chevRight", "sm")}</button>`;
}

function wrapCard(b) {
  const inp = b.input || {};
  const btns = (inp.actions || []).map((a, i) => `<span class="pill ${i === 0 ? "primary" : ""}">${esc(a.label || a.action || "")}</span>`).join("");
  return `<div class="wrapbox"><div class="recap">${esc(inp.recap || "")}</div>${inp.ask ? `<div class="ask">${esc(inp.ask)}</div>` : ""}${btns ? `<div class="btns">${btns}</div>` : ""}</div>`;
}

function sessionCard(b) {
  const inp = b.input || {};
  const t = inp.title || "New session";
  const kind = /hand_off/.test(b.name) ? "Handed off to a new session" : inp.initiation === "offer" ? "Offered a new session" : "Started a session";
  return `<div class="card"><div class="card-row"><span class="card-ico">${icon("side", "sm")}</span><div class="grow"><div class="t1">${esc(t)}</div><div class="t2">${kind}</div></div></div></div>`;
}

function planModeCard(b) {
  return `<div class="card"><div class="card-h">${icon("list", "sm")} Plan</div><div class="prose" style="padding:4px 16px 12px;font-size:14.5px">${md(b.input?.plan || "")}</div></div>`;
}

function cardHtml(b, ctx) {
  const n = b.name || "";
  if (n === "AskUserQuestion") return questionCard(b);
  if (n === "TodoWrite") return taskCard(b.input?.todos, "To-dos");
  if (n === "ExitPlanMode") return planModeCard(b);
  if (n === "Artifact") return artifactCard(b, ctx);
  if (isWrap(n)) return wrapCard(b);
  if (isChapter(n)) return `<div class="divider"><span class="dt">${esc(b.input?.title || "Chapter")}${b.input?.summary ? `<small>${esc(b.input.summary)}</small>` : ""}</span></div>`;
  if (isStartSession(n)) return sessionCard(b);
  return "";
}

// ------------------------------------------------------------ turns
/** Split items into turns: each starts at a user prompt. */
export function toTurns(items) {
  const turns = [];
  let cur = null;
  for (const it of items) {
    if (it.kind === "user") {
      cur = { user: it, flow: [] };
      turns.push(cur);
      continue;
    }
    if (!cur) {
      cur = { user: null, flow: [] };
      turns.push(cur);
    }
    cur.flow.push(it);
  }
  return turns;
}

function applyPlan(plan, inp) {
  if (Array.isArray(inp.items)) return inp.items.map((x) => ({ ...x }));
  if (!plan) return plan;
  const p = plan.map((x) => ({ ...x }));
  if (inp.advance) {
    const i = p.findIndex((x) => x.status === "in_progress");
    if (i >= 0) {
      p[i].status = "completed";
      const j = p.findIndex((x, k) => k > i && x.status === "pending");
      if (j >= 0) p[j].status = "in_progress";
    }
  }
  for (const d of inp.done || []) if (p[d - 1]) p[d - 1].status = "completed";
  if (inp.start && p[inp.start - 1]) p[inp.start - 1].status = "in_progress";
  return p;
}

function userHtml(u) {
  const text = u.text || "";
  const isCmd = /^[/!]\S/.test(text);
  const long = text.length > 1400;
  const imgs = u.images && u.images.length ? `<div class="imgs">${u.images.map((s) => `<img src="${esc(s)}" data-zoom alt="">`).join("")}</div>` : "";
  let body = esc(text).replace(/https?:\/\/(?:(?!&(?:quot|#39|lt|gt);)[^\s<>])+/g, (url) => `<a data-href="${url}">${url}</a>`);
  if (isCmd) body = body.replace(/^([/!]\S+)/, `<span class="cmd">$1</span>`);
  const bubble = text ? `<div class="bubble ${long ? "clamped" : ""}">${body}</div>${long ? `<button class="expand" data-expand>Show more</button>` : ""}` : "";
  const queued = u.origin === "queued" ? "Sent while Claude was working · " : "";
  return `<div class="msg-user">${imgs}${bubble}<div class="foot"><span title="${esc(dateTime(u.ts))}">${queued}${esc(ago(u.ts))}</span>${text ? `<button class="ibtn" data-copy-user title="Copy">${icon("copy", "sm")}</button>` : ""}</div></div>`;
}

function systemHtml(it) {
  switch (it.subtype) {
    case "task": return `<div class="sysrow">${icon("bell", "xs")} ${esc(it.text)}</div>`;
    case "interrupted": return `<div class="sysrow">${icon("x", "xs")} Interrupted by you</div>`;
    case "api_error": return `<div class="sysrow err">${icon("alert", "xs")} ${esc(it.text)}</div>`;
    case "command_output": return `<div class="cmdout"><div class="sysrow" style="margin:0 0 4px">${icon("terminal", "xs")} Command output</div><div class="sysrow" style="margin:0"><pre>${esc(it.text.slice(0, 6000))}</pre></div></div>`;
    case "goal": return `<div class="sysrow">${icon("check", "xs")} ${esc(it.text)}${it.detail ? ` · ${esc(it.detail)}` : ""}</div>`;
    case "summary": return `<div class="sysrow">${icon("book", "xs")} ${esc(it.text)}</div>`;
    case "info": return `<div class="sysrow">${icon("alert", "xs")} ${esc(it.text)}</div>`;
    default: return it.text ? `<div class="sysrow">${esc(it.text)}</div>` : "";
  }
}

/** Lines a call added and removed. */
function lineCounts(b) {
  if (b.result?.error) return [0, 0];
  const lines = (b.result?.patch || []).flatMap((h) => h.lines || []);
  if (!lines.length && b.name === "Write") return [String(b.input?.content || "").replace(/\n$/, "").split("\n").length, 0];
  return [lines.filter((l) => l[0] === "+").length, lines.filter((l) => l[0] === "-").length];
}

function countsHtml([added, removed]) {
  return (added ? `<span class="plus">+${int(added)}</span>` : "") + (removed ? `<span class="minus">−${int(removed)}</span>` : "");
}

const sumCounts = (counts) => counts.reduce(([a, r], [x, y]) => [a + x, r + y], [0, 0]);

/** The files a turn wrote, as claude.ai lists them at its end. */
function filesCard(turn) {
  const files = new Map();
  for (const b of turn.flow.flatMap((it) => it.blocks || [])) {
    const path = b.input?.file_path;
    if (!path || !/^(Write|Edit|MultiEdit)$/.test(b.name) || !b.result || b.result.error) continue;
    const f = files.get(path) || { created: b.name === "Write" && !b.result.patch?.length, counts: [0, 0] };
    f.counts = sumCounts([f.counts, lineCounts(b)]);
    files.set(path, f);
  }
  if (!files.size) return "";
  const all = [...files.values()];
  const verb = all.every((f) => f.created) ? "Created" : all.some((f) => f.created) ? "Changed" : "Edited";
  const rows = [...files].map(([path, f]) => `<div class="file" title="${esc(path)}">${icon("code", "xs")}<span>${esc(base(path))}</span>${countsHtml(f.counts)}</div>`).join("");
  return `<div class="card files"><div class="card-h">${verb} ${plural(files.size, "file")}${countsHtml(sumCounts(all.map((f) => f.counts)))}</div>${rows}</div>`;
}

export function turnHtml(turn, ctx) {
  let html = turn.user ? userHtml(turn.user) : "";
  let pending = []; // blocks waiting to be grouped
  let lastTs = turn.user?.ts || 0;
  let model = "";
  const texts = [];
  let planTouched = false;
  let wrapHtml = "";

  const flush = () => {
    if (pending.length) html += groupHtml(pending);
    pending = [];
  };

  for (const it of turn.flow) {
    if (it.ts) lastTs = Math.max(lastTs, it.ts);
    if (it.kind === "assistant") {
      model = it.model || model;
      for (const b of it.blocks || []) {
        if (b.type === "text") {
          flush();
          texts.push(b.text);
          html += `<div class="prose">${md(b.text)}</div>`;
        } else if (b.type === "thinking") {
          if (b.text.trim()) pending.push(b);
        } else if (b.type === "tool") {
          ctx.tools[b.id] = b;
          const n = b.name || "";
          if (isPlan(n)) {
            ctx.plan = applyPlan(ctx.plan, b.input || {});
            planTouched = true;
            continue;
          }
          if (isSilent(n)) continue;
          if (isWrap(n)) {
            flush();
            if (ctx.plan) ctx.plan = ctx.plan.map((x) => ({ ...x, status: "completed" }));
            wrapHtml = cardHtml(b);
            continue;
          }
          if (isCard(b)) {
            let card = "";
            try {
              card = cardHtml(b, ctx);
            } catch {
              // Claude sometimes calls a tool with malformed input. Show that as an ordinary step.
            }
            if (card) {
              flush();
              html += card;
              continue;
            }
          }
          pending.push(b);
        }
      }
    } else if (it.kind === "system") {
      flush();
      html += systemHtml(it);
    } else if (it.kind === "divider") {
      flush();
      html += `<div class="divider"><span class="dt">${esc(it.text)}${it.detail ? `<small>${esc(it.detail)}</small>` : ""}</span></div>`;
    } else if (it.kind === "compact") {
      flush();
      html += `<details class="compact"><summary>${icon("archive", "sm")} Summary of the earlier conversation</summary><div class="prose">${md(it.text)}</div></details>`;
    }
  }
  flush();
  html += filesCard(turn);
  if (planTouched && ctx.plan) html += taskCard(ctx.plan);
  html += wrapHtml;
  if (turn.flow.some((x) => x.kind === "assistant")) {
    const tid = ctx.turnTexts.push(texts.join("\n\n")) - 1;
    const about = [dateTime(lastTs), model && modelName(model)].filter(Boolean).join(" · ");
    html += `<div class="foot"><button class="ibtn" data-copy-turn="${tid}" title="Copy">${icon("copy", "sm")}</button><span title="${esc(about)}">${esc(ago(lastTs))}</span></div>`;
  }
  return `<div class="turn">${html}</div>`;
}

/** State shared by the turns of one conversation. */
export const newCtx = ({ agents = new Map(), info = {} }) => ({
  tools: {},
  turnTexts: [],
  plan: null,
  agents,
  artifacts: info.artifacts || [],
});
