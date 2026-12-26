import type { Row } from "./types.ts";
function escape(value: unknown) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#x27;");
}
export function chatMessageHTML(message: Row, index = 0, total = 1) {
  const distance = total - index;
  const opacity =
    distance > 60 ? Math.max(0.05, 1 - ((distance - 60) / 40) * 0.95) : 1;
  const style = opacity < 1 ? `opacity: ${opacity.toFixed(2)}` : "";
  const username = escape(message.username);
  const userHref = escape(encodeURIComponent(String(message.username)));
  return `<div class="chat-msg" style="${style}"><a href="/u/${userHref}" class="chat-user">${username}</a><span class="chat-text">${escape(message.message)}</span></div>`;
}
