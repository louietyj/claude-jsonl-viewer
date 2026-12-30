# claude-jsonl-viewer

Shows a Claude Code JSONL transcript the way claude.ai shows a session.

**<https://claude-jsonl.louietyj.me>**: drop in a `.jsonl` file, or a zip that also holds its subagents and tool results. Everything happens in your browser.

To make an HTML file that opens straight into a transcript:

```bash
curl -O https://claude-jsonl.louietyj.me/jsonl2html.mjs
node jsonl2html.mjs ~/.claude/projects/<project>/<session>.jsonl
```

That file loads the viewer from the site. `--offline` puts the viewer inside it instead. Needs Node 22.

## How it works

There is one page, [`src/index.html`](src/index.html): a script tag that loads `viewer.js` from the site, and an empty slot. An exported file is that same page with a zip of the transcript in the slot. The page's **Save as HTML** and `jsonl2html.mjs` both only fill the slot, so parsing and rendering happen in `viewer.js` alone.

Exported files always load the current `viewer.js`. **Keep the site's address, and keep reading old slots, or old exports stop opening.**

It reads Claude Code's own files (`~/.claude/projects/`) and claude.ai's session event log, which has the same messages with different field names.

## Development

```bash
npm ci
npm test    # builds dist/, then tests it in Chrome (CHROME=<path> to pick one)
```

A push to `main` tests and deploys `dist/` to GitHub Pages.

The renderer and parser come from [claude-history](https://github.com/puIad/claude-history) (MIT), a Windows app that looks like Claude's desktop app. The fonts are [Inter](https://github.com/rsms/inter) and [Anthrosevka Mono](https://github.com/nanxstats/anthrosevka) (SIL Open Font License). Not affiliated with Anthropic.
