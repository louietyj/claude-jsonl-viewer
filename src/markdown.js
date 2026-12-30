// Markdown -> sanitised HTML with highlighted code and KaTeX math. From claude-history's markdown.js.
import { Marked } from "marked";
import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/common";
import powershell from "highlight.js/lib/languages/powershell";
import latex from "highlight.js/lib/languages/latex";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import katex from "katex";
import { esc } from "./format.js";
import { icon } from "./icons.js";

hljs.registerLanguage("powershell", powershell);
hljs.registerLanguage("latex", latex);
hljs.registerLanguage("dockerfile", dockerfile);

function renderMath(tex, display) {
  try {
    return katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: "ignore", output: "html" });
  } catch {
    return `<code>${esc(tex)}</code>`;
  }
}

const mathBlock = {
  name: "mathBlock",
  level: "block",
  start(src) {
    const m = src.match(/\$\$|\\\[/);
    return m ? m.index : undefined;
  },
  tokenizer(src) {
    const m = /^\$\$([\s\S]+?)\$\$/.exec(src) || /^\\\[([\s\S]+?)\\\]/.exec(src);
    if (m) return { type: "mathBlock", raw: m[0], text: m[1].trim() };
  },
  renderer(tok) {
    return `<div class="math-block">${renderMath(tok.text, true)}</div>`;
  },
};

const mathInline = {
  name: "mathInline",
  level: "inline",
  start(src) {
    const m = src.match(/\$(?!\s)|\\\(/);
    return m ? m.index : undefined;
  },
  tokenizer(src) {
    // $x$ but not prices like "$5 and $10": require non-space inside the delimiters and no digit right after the closer
    let m = /^\$(?!\s)((?:\\\$|[^$\n])+?)(?<!\s)\$(?!\d)/.exec(src);
    if (m && /[a-zA-Z\\^_{}=]/.test(m[1])) return { type: "mathInline", raw: m[0], text: m[1] };
    m = /^\\\(([\s\S]+?)\\\)/.exec(src);
    if (m) return { type: "mathInline", raw: m[0], text: m[1] };
  },
  renderer(tok) {
    return renderMath(tok.text, false);
  },
};

const LANG_NAMES = { js: "javascript", ts: "typescript", py: "python", rs: "rust", sh: "bash", ps1: "powershell", yml: "yaml", md: "markdown" };

function codeBlockHtml(text, lang) {
  const l = (lang || "").trim().split(/\s+/)[0].toLowerCase();
  const body = highlight(text, LANG_NAMES[l] || l);
  return `<div class="codeblock"><div class="cb-h"><span>${esc(l || "text")}</span><button class="ibtn" data-copy title="Copy">${icon("copy", "sm")}</button></div><pre><code class="hljs">${body}</code></pre></div>`;
}

const marked = new Marked({ gfm: true, breaks: false });
marked.use({
  extensions: [mathBlock, mathInline],
  renderer: {
    code(tok) {
      return codeBlockHtml(tok.text, tok.lang);
    },
    link(tok) {
      const text = this.parser.parseInline(tok.tokens);
      return `<a data-href="${esc(tok.href)}" title="${esc(tok.title || tok.href)}">${text}</a>`;
    },
    // A transcript must not make the page call out, so a remote image is a link.
    image(tok) {
      if (tok.href.startsWith("data:")) return `<img src="${esc(tok.href)}" alt="${esc(tok.text)}">`;
      return `<a data-href="${esc(tok.href)}">${esc(tok.text || tok.href)}</a>`;
    },
  },
});

DOMPurify.addHook("uponSanitizeAttribute", (node, data) => {
  if (data.attrName === "data-href" || data.attrName === "data-copy") data.forceKeepAttr = true;
});

const cache = new Map();

export function md(src) {
  if (!src) return "";
  if (cache.has(src)) return cache.get(src);
  let html;
  try {
    html = marked.parse(src);
  } catch {
    html = `<p>${esc(src)}</p>`;
  }
  html = DOMPurify.sanitize(html, {
    ADD_TAGS: ["semantics", "annotation", "mrow", "mi", "mo", "mn", "msup", "msub", "mfrac", "math"],
    ADD_ATTR: ["data-href", "data-copy", "aria-hidden", "encoding"],
    FORBID_TAGS: ["style", "script", "iframe", "form", "input"],
  });
  if (cache.size > 4000) cache.clear();
  cache.set(src, html);
  return html;
}

export function highlight(text, lang) {
  try {
    if (lang && hljs.getLanguage(lang)) return hljs.highlight(text, { language: lang, ignoreIllegals: true }).value;
  } catch {}
  return esc(text);
}
