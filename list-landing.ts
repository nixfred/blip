// Rebuild the QML module: bun build list-landing.ts --target browser --format esm --outfile ListLanding.mjs
/**
 * Where the list cursor starts when Blip is opened: on the conversation the
 * newest RECEIVED message is in, so Enter opens it and the arrows go from
 * there (Jon, 2026-12-08).
 *
 * Not the top row. The list is pinned conversations and then newest activity,
 * and your own last send is activity: after you answer somebody, the row under
 * the cursor would be the one you just dealt with only by luck.
 */
export interface LandingThread {
  chat?: unknown;
  last_ts?: unknown;
  last_from_me?: unknown;
  /** The newest message received in the conversation, when the collector saw one. */
  last_in_ts?: unknown;
}

/** When the newest message received in this conversation arrived, or "" when
 *  nothing says. `last_in_ts` is exact. Without it (a conversation outside
 *  the preview window) the last message counts when it was not yours. Stamps
 *  are UTC to the second, so comparing the strings compares the times. */
export function receivedAt(thread: LandingThread | null | undefined): string {
  if (!thread || typeof thread !== "object") return "";
  if (typeof thread.last_in_ts === "string" && thread.last_in_ts !== "") return thread.last_in_ts;
  return thread.last_from_me === false && typeof thread.last_ts === "string" ? thread.last_ts : "";
}

/** The chat the newest received message is in, "" when the list holds none.
 *  Two that arrived in the same second: the one higher in the list. */
export function latestReceivedChat(threads: unknown): string {
  const list = Array.isArray(threads) ? (threads as LandingThread[]) : [];
  let best = "";
  let chat = "";
  for (const t of list) {
    const at = receivedAt(t);
    const id = t && typeof t === "object" && t.chat !== undefined && t.chat !== null ? String(t.chat) : "";
    if (at === "" || id === "" || at <= best) continue;
    best = at;
    chat = id;
  }
  return chat;
}
