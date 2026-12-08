// list-landing.ts
function receivedAt(thread) {
  if (!thread || typeof thread !== "object")
    return "";
  if (typeof thread.last_in_ts === "string" && thread.last_in_ts !== "")
    return thread.last_in_ts;
  return thread.last_from_me === false && typeof thread.last_ts === "string" ? thread.last_ts : "";
}
function latestReceivedChat(threads) {
  const list = Array.isArray(threads) ? threads : [];
  let best = "";
  let chat = "";
  for (const t of list) {
    const at = receivedAt(t);
    const id = t && typeof t === "object" && t.chat !== undefined && t.chat !== null ? String(t.chat) : "";
    if (at === "" || id === "" || at <= best)
      continue;
    best = at;
    chat = id;
  }
  return chat;
}
export {
  receivedAt,
  latestReceivedChat
};
