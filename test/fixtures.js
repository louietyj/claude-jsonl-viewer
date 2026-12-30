// The same short session in both formats: Claude Code's own files, and claude.ai's event log.

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const image = { type: "image", source: { type: "base64", media_type: "image/png", data: PIXEL } };
const at = (n) => new Date(Date.UTC(2026, 11, 30, 8, 0, n)).toISOString();

export const HOSTILE = `<img src=x onerror="window.pwned=1"><script>window.pwned=1</script>`;

const use = (id, name, input) => ({ type: "tool_use", id, name, input });
const result = (id, content, extra) => ({ type: "tool_result", tool_use_id: id, content, ...extra });

const conversation = [
  ["user", [image, { type: "text", text: `What app is this? https://example.com/a?b=1&c=2 ${HOSTILE}` }]],
  ["assistant", [{ type: "thinking", thinking: "Look at the screen first." }], { ms: 3000 }],
  ["assistant", [use("t1", "Bash", { command: "ls -la", description: "List the files" })]],
  ["user", [result("t1", "<persisted-output>\nFull output saved to: /root/.claude/projects/p/s1/tool-results/big.txt\npreview")]],
  ["assistant", [use("t2", "Read", { file_path: "/tmp/crop.png" })]],
  ["user", [result("t2", [image])]],
  ["assistant", [{ type: "text", text: `The bar reads **Medium**.\n\n${HOSTILE}\n\n[bad](javascript:alert(1)) and $x^2$` }]],
  ["assistant", [use("t3", "Edit", { file_path: "/tmp/a.js", old_string: "a", new_string: "b" })]],
  ["user", [result("t3", "ok")], { meta: { structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: ["-a", "+b", "+c"] }] } }],
  ["assistant", [use("t4", "Agent", { description: "Look things up", prompt: "Go", subagent_type: "Explore" })]],
  ["user", [result("t4", "agent done")], { meta: { agentId: "abc", totalToolUseCount: 1, totalTokens: 10, totalDurationMs: 1000 } }],
  ["assistant", [use("t5", "Bash", { command: "false" })]],
  ["user", [result("t5", HOSTILE, { is_error: true })]],
  ["assistant", [use("t6", "AskUserQuestion", { questions: "malformed" })]],
  ["user", [result("t6", "InputValidationError", { is_error: true })]],
  ["user", [{ type: "text", text: "Base directory for this skill" }], { hidden: true }],
  ["assistant", [{ type: "text", text: "Done." }]],
];
const agent = [
  ["user", [{ type: "text", text: "Go" }]],
  ["assistant", [use("a1", "Grep", { pattern: "foo" })]],
  ["user", [result("a1", "hit")]],
  ["assistant", [{ type: "text", text: "Agent answer." }]],
];

const lines = (records) => new TextEncoder().encode(records.map((r) => JSON.stringify(r)).join("\n") + "\n");
const message = (role, content, n) => ({ role, id: role === "assistant" ? `m${n}` : undefined, model: "claude-opus-4-5", content });

export function cliFiles() {
  const records = (list, extra) => list.map(([type, content, o = {}], n) => ({
    type, uuid: `u${n}`, sessionId: "s1", timestamp: at(n), isMeta: o.hidden, toolUseResult: o.meta, thinkingDurationMs: o.ms,
    message: message(type, content, n), ...extra,
  }));
  return new Map([
    ["s1.jsonl", lines([...records(conversation), { type: "ai-title", aiTitle: "Karaoke app", sessionId: "s1" }])],
    ["s1/subagents/agent-abc.jsonl", lines(records(agent, { isSidechain: true, agentId: "abc" }))],
    ["s1/subagents/agent-abc.meta.json", new TextEncoder().encode(JSON.stringify({ agentType: "Explore", description: "Look things up", toolUseId: "t4" }))],
    ["s1/tool-results/big.txt", new TextEncoder().encode("the whole output")],
  ]);
}

export function eventLogFiles() {
  const records = (list, parent) => list.map(([type, content, o = {}], n) => ({
    type, uuid: `u${parent}${n}`, session_id: "s1", created_at: at(n), isSynthetic: o.hidden, tool_use_result: o.meta, thinking_duration_ms: o.ms,
    parent_tool_use_id: parent, message: message(type, content, n),
  }));
  const main = records(conversation, null);
  const spawn = main.findIndex((r) => r.message.content[0].id === "t4");
  main.splice(spawn + 1, 0, ...records(agent, "t4"));
  return new Map([["Karaoke_app__session_01AbCdEf.jsonl", lines([{ type: "system", subtype: "init" }, ...main, { type: "result", total_cost_usd: 1.25 }])]]);
}
