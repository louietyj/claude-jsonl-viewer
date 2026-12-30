// Builds dist/: the hosted page (index.html, viewer.js) and the standalone jsonl2html.mjs.
import { build } from "esbuild";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";

const text = async (options) => (await build({ bundle: true, minify: true, write: false, ...options })).outputFiles[0].text;

const shell = await readFile("src/index.html", "utf8");
const css = await text({ entryPoints: ["src/style.css"], loader: { ".woff2": "dataurl", ".woff": "empty", ".ttf": "empty" } });
const viewer = await text({
  entryPoints: ["src/main.js"],
  format: "iife",
  target: "es2022",
  define: { __SHELL__: JSON.stringify(shell), __CSS__: JSON.stringify(css) },
});
const cli = await text({
  entryPoints: ["bin/jsonl2html.js"],
  format: "esm",
  platform: "node",
  minify: false,
  define: { __SHELL__: JSON.stringify(shell) },
});

await rm("dist", { recursive: true, force: true });
await mkdir("dist");
await writeFile("dist/index.html", shell);
// An inline script holding "<!--" and then "<script" swallows its own closing tag, which would break --offline pages.
await writeFile("dist/viewer.js", viewer.replaceAll("<!--", "\\x3C!--"));
await writeFile("dist/jsonl2html.mjs", cli);
