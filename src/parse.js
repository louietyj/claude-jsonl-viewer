// Turns transcript files into what the renderer draws. Ported from claude-history's transcript.rs.
//
// Two JSONL formats come in:
//  - Claude Code's own (~/.claude/projects/<project>/<session>.jsonl), with subagents in <session>/subagents/
//    and large tool outputs in <session>/tool-results/
//  - claude.ai's session event log: the same messages with snake_case fields and subagents inline

const base = (p) => String(p || "").split(/[\\/]/).filter(Boolean).pop() || "";

/** Event-log records as Claude Code records. */
function normalize(e) {
  if (e.type !== "user" && e.type !== "assistant" && e.type !== "system") return e;
  return {
    ...e,
    timestamp: e.timestamp || e.created_at,
    isMeta: e.isMeta || e.isSynthetic,
    toolUseResult: e.toolUseResult ?? e.tool_use_result,
    thinkingDurationMs: e.thinkingDurationMs ?? e.thinking_duration_ms,
    compactMetadata: e.compactMetadata ?? e.compact_metadata,
  };
}

function parseLines(text) {
  const out = [];
  for (const line of text.split("\n")) {
    if (line.length < 10) continue;
    try {
      out.push(normalize(JSON.parse(line)));
    } catch {
      // A session still being written can end mid-line.
    }
  }
  return out;
}

const between = (s, a, b) => {
  const i = s.indexOf(a);
  const j = i < 0 ? -1 : s.indexOf(b, i + a.length);
  return j < 0 ? "" : s.slice(i + a.length, j).trim();
};
const tag = (s, name) => between(s, `<${name}>`, `</${name}>`);

const NOT_TYPED = [
  "<local-command-", "<task-notification>", "Caveat:", "[SYSTEM NOTIFICATION", "<side-sessions-event>",
  "<ci-monitor-event>", "<bash-stdout>", "<bash-stderr>", "[Request interrupted",
];

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#34": '"', "#39": "'" };

/** The messages inside a Claude Duet <wake> envelope. */
function wakeMessages(t) {
  return [...t.matchAll(/<message\b[^>]*>([\s\S]*?)<\/message>/g)].map(([, body]) => {
    const text = body.replace(/&(amp|lt|gt|quot|#34|#39);/g, (_, e) => ENTITIES[e]).trim();
    try {
      return JSON.parse(text).text || text;
    } catch {
      return text;
    }
  }).join("\n\n");
}

/** What the person typed, or "" when the text only carries harness content. */
export function cleanPrompt(raw) {
  let t = raw.trim();
  if (NOT_TYPED.some((p) => t.startsWith(p))) return "";
  if (t.startsWith("<wake ")) return wakeMessages(t) || t;
  if (t.includes("<command-name>")) {
    const name = tag(t, "command-name").replace(/^\/?/, "/");
    return `${name} ${tag(t, "command-args")}`.trim();
  }
  if (t.includes("<bash-input>")) return `! ${tag(t, "bash-input")}`;
  t = t.replace(/<(system-reminder|session-context)\b[\s\S]*?(<\/\1>|$)/g, "");
  return t.trim();
}

const COMPACTION = "This session is being continued from a previous conversation";

function imageSrc(block) {
  const src = block.source || {};
  if (src.type === "base64" && src.data) return `data:${src.media_type || "image/png"};base64,${src.data}`;
  return src.type === "url" ? src.url : null;
}

function resultPayload(content) {
  if (typeof content === "string") return { text: content, images: [] };
  const blocks = Array.isArray(content) ? content : [];
  return {
    text: blocks.filter((b) => b.type === "text").map((b) => b.text).join("\n"),
    images: blocks.filter((b) => b.type === "image").map(imageSrc).filter(Boolean),
  };
}

function taskSummary(t) {
  const status = tag(t, "status");
  return tag(t, "summary") || (status ? `Background task ${status}` : "Background task update");
}

const RESULT_KEYS = ["agentId", "totalDurationMs", "totalTokens", "totalToolUseCount", "answers"];

class Transcript {
  constructor(outputs) {
    this.outputs = outputs;
    this.items = [];
    this.tools = new Map(); // tool_use id -> block
    this.messages = new Map(); // message id -> item, since one reply spans several records
    this.usage = new Map(); // message id -> its latest usage
    this.files = new Map();
    this.artifacts = new Map();
    this.prs = new Map();
    this.titles = {};
    this.info = { prompts: 0, toolCalls: 0, added: 0, removed: 0, cost: null, first: 0, last: 0, version: "", cwd: "", branch: "" };
  }

  system(subtype, ts, text, extra) {
    if (text) this.items.push({ kind: "system", subtype, ts, text, ...extra });
  }

  add(r) {
    const ts = Date.parse(r.timestamp) || 0;
    if (ts) {
      this.info.first = Math.min(this.info.first || ts, ts);
      this.info.last = Math.max(this.info.last, ts);
    }
    switch (r.type) {
      case "user": return this.user(r, ts);
      case "assistant": return this.assistant(r, ts);
      case "system": return this.systemRecord(r, ts);
      case "attachment": return this.attachment(r, ts);
      case "summary": this.titles.summary = r.summary; return this.system("summary", ts, r.summary);
      case "custom-title": this.titles.custom = r.customTitle; return;
      case "ai-title": this.titles.ai = r.aiTitle; return;
      case "cost-state": this.info.cost = r.totalCostUSD ?? this.info.cost; return;
      case "result": this.info.cost = r.total_cost_usd ?? this.info.cost; return;
      case "pr-link": if (r.prUrl) this.prs.set(r.prUrl, { url: r.prUrl, number: r.prNumber, repo: r.prRepository }); return;
      case "frame-link": if (r.frameUrl) this.artifacts.set(r.frameUrl, { url: r.frameUrl, title: r.title, path: r.path }); return;
    }
  }

  user(r, ts) {
    const { info } = this;
    info.cwd ||= r.cwd || "";
    info.version = r.version || info.version;
    if (r.gitBranch && r.gitBranch !== "HEAD") info.branch = r.gitBranch;
    let content = r.message?.content;
    if (typeof content === "string") content = [{ type: "text", text: content }];
    if (!Array.isArray(content)) return;
    const text = content
      .map((b) => (b.type === "text" ? b.text : b.type === "document" ? `📎 ${b.title || "Attached document"}` : null))
      .filter((t) => t !== null)
      .join("\n");
    if (r.isCompactSummary || text.startsWith(COMPACTION)) {
      this.items.push({ kind: "compact", ts, text });
      return;
    }
    for (const b of content) if (b.type === "tool_result") this.toolResult(b, r);
    if (!r.isMeta) this.prompt(text, content.filter((b) => b.type === "image").map(imageSrc).filter(Boolean), ts, "typed");
  }

  prompt(raw, images, ts, origin) {
    const t = raw.trimStart();
    if (t.startsWith("<task-notification>")) return this.system("task", ts, taskSummary(t));
    if (t.startsWith("[Request interrupted")) return this.system("interrupted", ts, "Interrupted by you");
    if (t.startsWith("<local-command-std")) {
      return this.system("command_output", ts, t.replace(/<\/?local-command-std(out|err)>/g, "").trim());
    }
    const text = cleanPrompt(raw);
    if (!text && !images.length) return;
    if (text) this.info.prompts++;
    this.items.push({ kind: "user", ts, text, images, origin });
  }

  toolResult(b, r) {
    const block = this.tools.get(b.tool_use_id);
    if (!block) return;
    const { text, images } = resultPayload(b.content);
    const saved = text.includes("<persisted-output>") && /Full output saved to: (.+)/.exec(text);
    const full = saved && this.outputs.get(base(saved[1].trim()));
    const result = { text: full || text, images, error: !!b.is_error };
    const meta = r.toolUseResult;
    if (meta && typeof meta === "object" && !Array.isArray(meta)) {
      for (const k of RESULT_KEYS) if (meta[k] !== undefined) result[k] = meta[k];
      if (Array.isArray(meta.structuredPatch)) {
        result.patch = meta.structuredPatch;
        for (const line of meta.structuredPatch.flatMap((h) => h.lines || [])) {
          if (line[0] === "+") this.info.added++;
          else if (line[0] === "-") this.info.removed++;
        }
      }
    }
    block.result = result;
  }

  assistant(r, ts) {
    const msg = r.message || {};
    if (msg.model === "<synthetic>") return this.system("api_error", ts, resultPayload(msg.content).text.trim());
    const id = msg.id || r.uuid;
    if (msg.usage) this.usage.set(id, { model: msg.model, ...msg.usage });
    let item = this.messages.get(id);
    if (!item) {
      item = { kind: "assistant", ts, model: msg.model, blocks: [] };
      this.messages.set(id, item);
      this.items.push(item);
    }
    for (const b of Array.isArray(msg.content) ? msg.content : []) {
      if (b.type === "text") {
        if (b.text.trim()) item.blocks.push({ type: "text", text: b.text });
      } else if (b.type === "thinking" || b.type === "redacted_thinking") {
        item.blocks.push({ type: "thinking", text: b.thinking || "", ms: r.thinkingDurationMs });
      } else if (b.type === "tool_use" || b.type === "server_tool_use") {
        const block = { type: "tool", id: b.id, name: b.name || "", input: b.input || {} };
        item.blocks.push(block);
        this.tools.set(b.id, block);
        this.info.toolCalls++;
        const path = block.input.file_path;
        if (path && /^(Write|Edit|MultiEdit|NotebookEdit)$/.test(b.name) && !this.files.has(path)) {
          this.files.set(path, { path, created: b.name === "Write" });
        }
      } else if (/^web_(search|fetch)_tool_result$/.test(b.type)) {
        const block = this.tools.get(b.tool_use_id);
        if (block) block.result = { text: JSON.stringify(b.content, null, 2), images: [], error: false };
      }
    }
  }

  systemRecord(r, ts) {
    switch (r.subtype) {
      case "compact_boundary": {
        const { trigger = "", preTokens, pre_tokens = preTokens } = r.compactMetadata || {};
        const detail = [trigger, pre_tokens && `${pre_tokens.toLocaleString("en-US")} tokens before`].filter(Boolean).join(" · ");
        this.items.push({ kind: "divider", ts, text: "Conversation compacted", detail });
        return;
      }
      case "api_error": return this.system("api_error", ts, r.error?.formatted || r.error?.message || "API error");
      case "local_command": return this.system("command_output", ts, (r.content || "").replace(/<\/?local-command-std(out|err)>/g, "").trim());
      case "informational": return this.system("info", ts, r.content);
    }
  }

  attachment(r, ts) {
    const a = r.attachment || {};
    if (a.type === "queued_command") {
      const { text, images } = resultPayload(a.prompt);
      this.prompt(text, images, ts, "queued");
    } else if (a.type === "goal_status" && !a.sentinel) {
      this.system("goal", ts, a.met ? "Goal met" : "Goal not met yet", { detail: a.reason });
    }
  }

  models() {
    const out = new Map();
    for (const u of this.usage.values()) {
      const m = out.get(u.model) || { model: u.model, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
      m.input += u.input_tokens || 0;
      m.output += u.output_tokens || 0;
      m.cacheRead += u.cache_read_input_tokens || 0;
      m.cacheWrite += u.cache_creation_input_tokens || 0;
      out.set(u.model, m);
    }
    return [...out.values()];
  }
}

function firstLine(text) {
  const line = text.split("\n").find((l) => l.trim())?.trim() || "";
  return line.length > 60 ? line.slice(0, 60) + "…" : line;
}

function titleFrom(t, path) {
  const named = /^(.+?)__(session|cse)_\w+\.jsonl$/.exec(base(path)); // how the export bookmarklet names its files
  const prompt = t.items.find((i) => i.kind === "user" && i.text)?.text || "";
  return t.titles.custom || t.titles.ai || named?.[1].replace(/_+/g, " ").trim() || t.titles.summary || firstLine(prompt) || base(path);
}

/**
 * @param {Map<string, Uint8Array>} files paths and contents, as laid out under ~/.claude/projects/<project>/
 * @returns {object[]} one entry per main transcript
 */
export function parseFiles(files) {
  const text = (path) => new TextDecoder().decode(files.get(path));
  const jsonl = [...files.keys()].filter((p) => p.endsWith(".jsonl"));
  const isAgentFile = (p) => /(^|\/)agent-[^/]+\.jsonl$/.test(p);
  // An agent transcript opened by itself is the conversation to show.
  const mains = jsonl.some((p) => !isAgentFile(p)) ? jsonl.filter((p) => !isAgentFile(p)) : jsonl;

  const outputs = new Map();
  for (const p of files.keys()) if (/(^|\/)tool-results\//.test(p)) outputs.set(base(p), text(p));

  const build = (records) => {
    const t = new Transcript(outputs);
    for (const r of records) t.add(r);
    return t;
  };

  return mains.map((path) => {
    const records = parseLines(text(path));
    const agents = new Map();

    const inline = Map.groupBy(records.filter((r) => r.parent_tool_use_id), (r) => r.parent_tool_use_id);
    const alone = isAgentFile(path);
    const t = build(records.filter((r) => !r.parent_tool_use_id && (alone || !r.isSidechain)));
    for (const [toolUseId, rs] of inline) {
      const input = t.tools.get(toolUseId)?.input || {};
      agents.set(toolUseId, { toolUseId, type: input.subagent_type, description: input.description, items: build(rs).items });
    }

    const folder = path.replace(/\.jsonl$/, "/");
    for (const p of alone ? [] : jsonl.filter(isAgentFile)) {
      if (mains.length > 1 && !p.startsWith(folder)) continue;
      const id = base(p).slice("agent-".length, -".jsonl".length);
      const metaPath = p.replace(/\.jsonl$/, ".meta.json");
      let meta = {};
      try {
        if (files.has(metaPath)) meta = JSON.parse(text(metaPath));
      } catch {
        // The transcript is still worth showing without its label.
      }
      const call = [...t.tools.values()].find((b) => b.id === meta.toolUseId || b.result?.agentId === id);
      agents.set(id, {
        toolUseId: meta.toolUseId || call?.id,
        type: meta.agentType || call?.input.subagent_type,
        description: meta.description || call?.input.description,
        items: build(parseLines(text(p))).items,
      });
    }

    const session = records.find((r) => r.sessionId || r.session_id) || {};
    return {
      id: session.sessionId || session.session_id || base(path),
      title: titleFrom(t, path),
      items: t.items,
      agents,
      info: { ...t.info, models: t.models(), files: [...t.files.values()], artifacts: [...t.artifacts.values()], prs: [...t.prs.values()] },
    };
  });
}
