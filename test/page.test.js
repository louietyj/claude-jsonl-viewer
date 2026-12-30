// Drives the built page in Chrome. The hosted site is stood in for by dist/, so nothing touches the network.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { chromium } from "playwright-core";
import { zip } from "../src/zip.js";
import { cliFiles, eventLogFiles } from "./fixtures.js";

const SITE = "https://claude-jsonl.louietyj.me/";
const dir = mkdtempSync(join(tmpdir(), "viewer-"));
let browser;

function write(files) {
  for (const [path, bytes] of files) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), bytes);
  }
}
const convert = (...args) => execFileSync("node", ["dist/jsonl2html.mjs", ...args], { encoding: "utf8" }).trim();

/** A page plus everything that went wrong in it, and every request it made. */
async function open(url, { online = true } = {}) {
  const page = await browser.newPage();
  const problems = [];
  const requests = [];
  page.on("pageerror", (e) => problems.push(e.message));
  // The page's policy blocks the hostile fixture's image, and Chrome reports it.
  page.on("console", (m) => m.type() === "error" && !/^Loading the image '[^']*\/x' violates/.test(m.text()) && problems.push(m.text()));
  await page.route(/^https?:/, (route) => {
    const at = route.request().url();
    requests.push(at);
    return online && at.startsWith(SITE) ? route.fulfill({ path: `dist/${at.slice(SITE.length) || "index.html"}` }) : route.abort();
  });
  await page.goto(url);
  return { page, problems, requests };
}

async function checkConversation(page) {
  await page.waitForSelector(".turn");
  assert.equal(await page.title(), "Karaoke app");
  assert.deepEqual(await page.locator(".steps-h .lbl").allTextContents(), [
    "Ran a command, read crop.png",
    "Edited a file, ran an agent, ran a command, used AskUserQuestion, 2 failed",
  ]);
  assert.equal(await page.locator(".steps-h .thumbs img").count(), 1);
  assert.match(await page.locator(".files").innerText(), /Edited 1 file\s*\+2\s*−1\s*a\.js\s*\+2\s*−1/);
  assert.equal(await page.evaluate(() => window.pwned), undefined);
}

before(async () => {
  browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" });
  write(cliFiles());
});
after(() => browser.close());

test("an exported page opens straight into the transcript", async () => {
  const { page, problems, requests } = await open(`file://${convert(join(dir, "s1.jsonl"))}`);
  await checkConversation(page);

  await page.locator(".steps-h").first().click();
  await page.getByText("Listed the files").click();
  assert.match(await page.locator(".step.open .io.out").innerText(), /the whole output/);

  await page.locator(".steps-h").nth(1).click();
  await page.getByText("Look things up").click();
  await page.getByText("Open agent transcript").click();
  assert.match(await page.locator("#sheet-body").innerText(), /Agent answer\./);
  await page.keyboard.press("Escape");

  assert.deepEqual(problems, []);
  assert.deepEqual(requests, [`${SITE}viewer.js`]);
});

test("an --offline page needs no network", async () => {
  const out = join(dir, "offline.html");
  convert(join(dir, "s1.jsonl"), "--offline", "--viewer", "dist/viewer.js", "-o", out);
  const { page, problems, requests } = await open(`file://${out}`, { online: false });
  await checkConversation(page);
  await page.locator(".steps-h").first().click();
  await page.getByText("Listed the files").click();
  for (const font of ["Inter Variable", "Anthrosevka Mono"]) {
    await page.waitForFunction((name) => [...document.fonts].some((f) => f.family.includes(name) && f.status === "loaded"), font);
  }
  assert.deepEqual([problems, requests], [[], []]);
});

test("the site opens an upload, and what it saves is what the script makes", async () => {
  const { page, problems } = await open(SITE);
  await page.getByText("Choose a file").waitFor();
  await page.setInputFiles("#picker", { name: "export.zip", mimeType: "application/zip", buffer: Buffer.from(await zip(cliFiles())) });
  await checkConversation(page);

  await page.click("#title");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByText("Save as HTML").click()]);
  const saved = join(dir, "saved.html");
  await download.saveAs(saved);
  const again = await open(`file://${saved}`);
  await checkConversation(again.page);
  const shell = (path) => readFileSync(path, "utf8").replace(/(base64">)[^<]*/, "$1");
  assert.equal(shell(saved), shell(convert(join(dir, "s1.jsonl"))));
  assert.deepEqual([...problems, ...again.problems], []);
});

test("another transcript can be opened from an exported page", async () => {
  const { page } = await open(`file://${convert(join(dir, "s1.jsonl"))}`);
  await page.waitForSelector(".turn");
  const [[name, bytes]] = eventLogFiles();
  await page.setInputFiles("#picker", { name, mimeType: "application/x-ndjson", buffer: Buffer.from(bytes) });
  await page.waitForFunction(() => document.querySelectorAll(".turn").length === 1);
  await checkConversation(page);
  await page.click("#title");
  assert.equal(await page.locator("#menu button", { hasText: "Karaoke app" }).count(), 2);
});

test("a file with no transcript says so", async () => {
  const { page } = await open(SITE);
  await page.setInputFiles("#picker", { name: "a.jsonl", mimeType: "text/plain", buffer: Buffer.from("not json at all\n") });
  await page.getByText("No Claude Code messages in there").waitFor();
});
