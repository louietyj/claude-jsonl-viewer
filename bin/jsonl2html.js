#!/usr/bin/env node
import { readFile, writeFile, readdir } from "node:fs/promises";
import { basename, join, relative, dirname } from "node:path";
import { parseArgs } from "node:util";
import { buildPage, isTranscriptFile, makeOffline } from "../src/page.js";
import { isZip, unzip } from "../src/zip.js";
import { parseFiles } from "../src/parse.js";

const USAGE = `Usage: jsonl2html <session.jsonl | export.zip> [-o out.html] [--title TEXT] [--offline]

Writes a page that shows the transcript in https://claude-jsonl.louietyj.me's viewer.
Subagents and tool results in the folder beside session.jsonl are included.

  -o, --output  default: the input's name with .html, beside it
  --title       default: the session's own title
  --offline     put the viewer in the file too, so it opens without a network`;

const VIEWER = "https://claude-jsonl.louietyj.me/viewer.js";

async function readInput(path) {
  const bytes = new Uint8Array(await readFile(path));
  if (isZip(bytes)) return unzip(bytes, isTranscriptFile);
  const files = new Map([[basename(path), bytes]]);
  const folder = path.replace(/\.jsonl$/, "");
  const beside = folder === path ? [] : await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []);
  for (const entry of beside) {
    const full = join(entry.parentPath, entry.name);
    const name = relative(dirname(path), full).replaceAll("\\", "/");
    if (entry.isFile() && isTranscriptFile(name)) files.set(name, new Uint8Array(await readFile(full)));
  }
  return files;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      output: { type: "string", short: "o" },
      title: { type: "string" },
      offline: { type: "boolean" },
      viewer: { type: "string" }, // a local viewer.js for --offline; for tests
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return console.log(USAGE);
  if (positionals.length !== 1) throw new Error(USAGE);
  const [input] = positionals;
  const files = await readInput(input);
  const session = parseFiles(files).find((s) => s.items.length);
  if (!session) throw new Error(`${input}: no Claude Code messages in it`);
  let html = await buildPage(files, values.title || session.title);
  if (values.offline) {
    const get = async () => {
      const r = await fetch(VIEWER);
      if (!r.ok) throw new Error(`${VIEWER}: HTTP ${r.status}`);
      return r.text();
    };
    html = await makeOffline(html, values.viewer ? await readFile(values.viewer, "utf8") : await get());
  }
  const output = values.output || input.replace(/\.(jsonl|zip)$/, "") + ".html";
  await writeFile(output, html);
  console.log(output);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
