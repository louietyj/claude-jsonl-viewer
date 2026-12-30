import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanPrompt, parseFiles } from "../src/parse.js";
import { unzip, zip } from "../src/zip.js";
import { cliFiles, eventLogFiles } from "./fixtures.js";

const blocks = (s) => s.items.flatMap((i) => i.blocks || []);

test("both formats give the same conversation", () => {
  const [cli] = parseFiles(cliFiles());
  const [log] = parseFiles(eventLogFiles());
  assert.equal(cli.title, "Karaoke app");
  assert.equal(log.title, "Karaoke app");
  // Only the CLI's files carry the large output that was moved out of the transcript.
  assert.equal(blocks(cli).find((b) => b.id === "t1").result.text, "the whole output");
  blocks(cli).find((b) => b.id === "t1").result.text = blocks(log).find((b) => b.id === "t1").result.text;
  assert.deepEqual(log.items, cli.items);
  assert.equal(log.info.cost, 1.25);
  assert.deepEqual([cli.info.prompts, cli.info.toolCalls, cli.info.added, cli.info.removed], [1, 6, 2, 1]);
});

test("subagents come with their call's label in both formats", () => {
  for (const files of [cliFiles(), eventLogFiles()]) {
    const [s] = parseFiles(files);
    const [agent] = s.agents.values();
    assert.deepEqual([agent.toolUseId, agent.type, agent.description], ["t4", "Explore", "Look things up"]);
    assert.equal(agent.items.at(-1).blocks[0].text, "Agent answer.");
  }
});

test("an agent transcript opened alone is the conversation", () => {
  const path = "agent-abc.jsonl";
  const [s] = parseFiles(new Map([[path, cliFiles().get(`s1/subagents/${path}`)]]));
  assert.equal(s.items.length, 3);
});

test("several sessions keep their own subagents", () => {
  const files = cliFiles();
  files.set("s2.jsonl", files.get("s1.jsonl"));
  assert.deepEqual(parseFiles(files).map((s) => s.agents.size), [1, 0]);
});

test("a transcript cut off mid-line still opens", () => {
  const bytes = cliFiles().get("s1.jsonl");
  const [s] = parseFiles(new Map([["s1.jsonl", bytes.subarray(0, bytes.length - 200)]]));
  assert.ok(s.items.length > 5);
});

test("prompts lose their harness wrapping", () => {
  assert.equal(cleanPrompt("hi <system-reminder>x</system-reminder>"), "hi");
  assert.equal(cleanPrompt("<command-name>/plan</command-name><command-args>it</command-args>"), "/plan it");
  assert.equal(cleanPrompt("<task-notification>x</task-notification>"), "");
  assert.equal(cleanPrompt(`<wake reason="x"><message from="user">a &amp; b</message></wake>`), "a & b");
  assert.equal(cleanPrompt(`<wake reason="x"><message from="agent">{&#34;text&#34;:&#34;watch it&#34;}</message></wake>`), "watch it");
});

test("zip round trip", async () => {
  const files = cliFiles();
  files.set("ünï.jsonl", new Uint8Array(100_000).fill(65));
  const back = await unzip(await zip(files));
  assert.deepEqual([...back.keys()], [...files.keys()]);
  for (const [path, bytes] of files) assert.deepEqual(back.get(path), bytes);
});
