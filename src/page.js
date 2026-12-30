// The page and its transcript slot. An exported page is the hosted page with a zip of the transcript in the slot.
import { zip } from "./zip.js";

/* global __SHELL__ */
const SHELL = __SHELL__;
const SLOT = /(<script id="transcript"[^>]*>)([^<]*)(<\/script>)/;

/** The files a transcript is made of. Anything else in a folder or zip is ignored. */
export const isTranscriptFile = (path) =>
  /\.jsonl$|\.meta\.json$|(^|\/)tool-results\/[^/]+$/.test(path) && !/(^|\/)(__MACOSX\/|\._)/.test(path);

export function toBase64(bytes) {
  const CHUNK = 0x8001; // a multiple of 3, so chunks join without padding
  let out = "";
  for (let i = 0; i < bytes.length; i += CHUNK) out += btoa(String.fromCharCode(...bytes.subarray(i, i + CHUNK)));
  return out;
}

export function fromBase64(text) {
  const bin = atob(text.trim());
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** The transcript zip inside an exported page, or null when its slot is empty. */
export function slotOf(html) {
  const text = SLOT.exec(html)?.[2].trim();
  return text ? fromBase64(text) : null;
}

const escapeHtml = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

/** @param {Map<string, Uint8Array>} files */
export async function buildPage(files, title) {
  const data = toBase64(await zip(files));
  return SHELL
    .replace(/<title>[^<]*/, () => `<title>${escapeHtml(title)}`)
    .replace(SLOT, (_, open, __, close) => open + data + close);
}

/** Puts the viewer itself into a page, and allows that script (by hash) instead of the hosted one. */
export async function makeOffline(html, viewerJs) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(viewerJs)));
  return html
    .replace(/script-src [^;]+/, () => `script-src 'sha256-${toBase64(hash)}'`)
    .replace(/<script src="[^"]*"><\/script>/, () => `<script>${viewerJs}</script>`);
}
