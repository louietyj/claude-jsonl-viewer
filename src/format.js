// Formatting helpers. Mostly from claude-history's format.js.

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export const int = (n) => Number(n || 0).toLocaleString("en-US");

export const plural = (n, one) => `${int(n)} ${one}${n === 1 ? "" : "s"}`;

export function duration(ms) {
  const s = Math.round(Number(ms || 0) / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

export function ago(ms) {
  if (!ms) return "";
  const min = Math.floor((Date.now() - ms) / 60e3);
  if (min < 1) return "Just now";
  if (min < 60) return `${plural(min, "minute")} ago`;
  if (min < 24 * 60) return `${plural(Math.floor(min / 60), "hour")} ago`;
  return new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

export const dateTime = (ms) => (ms ? new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");

export const base = (p) => String(p || "").split(/[\\/]/).filter(Boolean).pop() || "";

/** "claude-sonnet-4-5-20250929" -> "Sonnet 4.5" */
export function modelName(id) {
  const [family = "", ...rest] = String(id || "").toLowerCase().replace(/\[.*\]/, "").replace(/^claude-/, "").split("-");
  const end = rest.findIndex((p) => !/^\d{1,2}$/.test(p));
  const version = (end < 0 ? rest : rest.slice(0, end)).join(".");
  return `${family.charAt(0).toUpperCase()}${family.slice(1)} ${version}`.trim();
}
