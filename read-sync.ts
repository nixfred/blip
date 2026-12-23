// QML adapter: see read-sync-qml.ts for the renderer build command.
/** Read synchronization metadata. No message bodies or contact names. */
export interface RemoteRead {
  unread: number; oldest: string; latest: string; aliases?: string[];
  /** Messages files the whole conversation under Spam, where no link selects it. */
  spam?: boolean;
}
export type ReadSnapshot = Record<string, RemoteRead>;
export interface ReadIntent { unread: boolean; seen: string; attempts: number; retryAt: number; error?: string; chats?: string[];
  /** The Mac said imsg-read cannot do this at all (exit 76: no Mark All as Read menu item).
   *  Not a failure to retry on the usual backoff; see UNSUPPORTED_RETRY_MS. */
  unsupported?: boolean }
export type ReadIntents = Record<string, ReadIntent>;
/** The one read action that may be running (or just finished) outside the poll.
 *  Two files, one writer each: the collector writes the marker, the worker writes
 *  its result to a separate file named after `token`, and state.json is written by
 *  the collector only. No file has two writers, so nothing can overwrite a result. */
export interface ReadAction {
  chat: string; unread: boolean; seen: string; attempts: number; token: string; startedAt: number;
  /** The worker's pid and /proc start time, so a recycled pid is not mistaken for it. */
  pid?: number; pidStart?: string;
  /** Filled in by the loader, never stored in the marker: is that process still
   *  running (undefined = unknown), and what did it report? */
  alive?: boolean;
  done?: { ok: boolean; error: string; at: number; unsupported?: boolean };
}
/** imsg-read's own timeout is 180 s; a worker still silent after this has died. */
export const READ_ACTION_DEADLINE_MS = 190_000;
/** imsg-read exits 76 when this Messages has no Conversation > Mark All as Read. */
export const READ_UNSUPPORTED_EXIT = 76;
/** An unsupported mark-all will not start working by itself, so it is asked again
 *  rarely (a Messages update could add the item), never on the 2 to 60 s backoff. */
export const UNSUPPORTED_RETRY_MS = 6 * 3600_000;
export interface ReadSyncNotice { pending: number; reason: "locked" | "pending"; label: string; detail: string }
export interface ReadSyncStatus { error: string; notice: ReadSyncNotice | null }

/** True when imsg-read failed solely because the gateway Mac's screen is locked.
 *  That is a normal, recoverable pause — queued intents retry automatically and
 *  drain once unlocked — rather than a broken bridge needing a red alert. */
export function isScreenLockedError(error: string): boolean {
  return /screen is locked/i.test(error);
}

/** Split collector read-sync state into a hard bridge `error` (red banner) vs a
 *  compact non-alarming `notice` (queued updates waiting on a locked Mac or retry). */
export function classifyReadSync(opts: {
  persisted: boolean;
  remoteReads: ReadSnapshot | null;
  pendingReads: ReadIntents;
  syncError: string;
}): ReadSyncStatus {
  const { persisted, remoteReads, pendingReads, syncError } = opts;
  if (!persisted) return { error: "state write failed; notifications paused", notice: null };
  if (syncError && !isScreenLockedError(syncError)) return { error: syncError, notice: null };

  // Scoped `"*"` entries (`chats.length > 0`) are passive local suppression
  // markers for unaddressable threads (e.g. business chats) that imsg-read
  // never retries; exclude them from errors, locked state, and pending counts.
  const activeEntries = Object.entries(pendingReads).filter(
    ([k, r]) => !(k === "*" && Boolean(r?.chats?.length)),
  );
  const intents = activeEntries.map(([, r]) => r);
  const hardError = intents.find(r => r.error && !isScreenLockedError(r.error))?.error;
  if (hardError) return { error: hardError, notice: null };

  const keys = activeEntries.map(([k]) => k);
  if (keys.length > 0) {
    const bulk = Boolean(pendingReads["*"] && !pendingReads["*"].chats?.length);
    const pending = keys.length;
    const lockedError = (syncError && isScreenLockedError(syncError) ? syncError : "")
      || intents.find(r => r.error && isScreenLockedError(r.error))?.error
      || "";
    if (lockedError) {
      const cleaned = lockedError.replace(/^imsg-read:\s*/i, "").replace(/[\x00-\x1f\x7f]+/g, " ").trim();
      const body = cleaned ? cleaned[0]!.toUpperCase() + cleaned.slice(1) : lockedError;
      return {
        error: "",
        notice: {
          pending,
          reason: "locked",
          label: bulk ? "Read sync paused" : `Read sync paused (${pending})`,
          detail: `Read updates are queued and will sync when unlocked. ${body}`,
        },
      };
    }
    return {
      error: "",
      notice: {
        pending,
        reason: "pending",
        label: bulk ? "Read sync pending" : `Read sync pending (${pending})`,
        detail: bulk
          ? "Read updates are queued and retrying automatically."
          : `${pending} read ${pending === 1 ? "update is" : "updates are"} queued and retrying automatically.`,
      },
    };
  }

  if (syncError) return { error: syncError, notice: null };
  if (!remoteReads) {
    return { error: "Read sync snapshot unavailable; update/check the Mac bridge", notice: null };
  }
  return { error: "", notice: null };
}

/** The Mac compares UTC seconds as strings. Reject invalid calendar dates
 * (including dates Date.parse would normalize) before trusting that order. */
export function validReadStamp(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value.slice(0, -1) + ".000Z";
}

/** Match the bridge's valid_chat_id, also reserving the bulk action key. */
function validReadId(value: unknown): value is string {
  return typeof value === "string" && value !== "*" && value.length > 0 && value.length <= 512 &&
    !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(value);
}

function validReadBound(chat: string, unread: boolean, seen: string): boolean {
  if (chat === "*") return !unread && validReadStamp(seen);
  return validReadId(chat) && (seen === "" || validReadStamp(seen));
}

export function parseReadSnapshot(value: unknown): ReadSnapshot | null {
  const v = value as { version?: number; chats?: unknown[] };
  if (!v || v.version !== 1 || !Array.isArray(v.chats)) return null;
  const out: ReadSnapshot = Object.create(null);
  // Each handle can belong to only one row. Overwriting a previous row or
  // accepting conflicting aliases could acknowledge the wrong conversation.
  const ids = new Set<string>();
  for (const raw of v.chats) {
    const r = raw as RemoteRead & { chat: string };
    if (!r || !Number.isSafeInteger(r.unread) || r.unread < 0 || !validReadStamp(r.latest) ||
        (r.unread > 0 ? !validReadStamp(r.oldest) || r.oldest > r.latest : r.oldest !== "") ||
        (r.aliases !== undefined && !Array.isArray(r.aliases))) return null;
    for (const id of [r.chat, ...(r.aliases ?? [])]) {
      if (!validReadId(id) || ids.has(id)) return null;
      ids.add(id);
    }
    out[r.chat] = { unread: r.unread, oldest: r.oldest, latest: r.latest, aliases: r.aliases ?? [],
      ...(r.spam === true ? { spam: true } : {}) };
  }
  return out;
}

export function parseReadIntents(value: unknown): ReadIntents {
  const out: ReadIntents = Object.create(null);
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [chat, raw] of Object.entries(value)) {
    const r = raw as ReadIntent;
    if (!r || typeof r.unread !== "boolean" || !validReadBound(chat, r.unread, r.seen) ||
        !Number.isSafeInteger(r.attempts) || r.attempts < 0 ||
        !Number.isFinite(r.retryAt) || r.retryAt < 0) continue;
    if (chat !== "*" && !/^\+?[0-9]{3,15}$/.test(chat) && !/^[^@\s]+@[^@\s]+$/.test(chat)
        && !/^(?:chat[0-9]{1,40}|[a-fA-F0-9]{32})$/.test(chat)) continue;
    if (r.chats !== undefined && (chat !== "*" || !Array.isArray(r.chats) || r.chats.length > 32768 ||
        r.chats.some(id => !validReadId(id)))) continue;
    out[chat] = { unread: r.unread, seen: r.seen, attempts: r.attempts, retryAt: r.retryAt,
      ...(r.chats ? { chats: r.chats } : {}),
      ...(r.unsupported === true && chat === "*" ? { unsupported: true } : {}),
      ...(typeof r.error === "string" ? { error: r.error.slice(0, 240).replace(/[\x00-\x1f\x7f]/g, " ") } : {}) };
  }
  return out;
}

/** Latest user intent wins; identical polls never reset a failed action's backoff. */
export function queueReadIntent(pending: ReadIntents, chat: string, unread: boolean, seen = ""): ReadIntents {
  const old = pending[chat];
  // Two clicks can share a UTC second. A fresh mark-all must still supersede
  // per-chat gestures queued since the previous click, even within that second.
  if (chat !== "*" && old && old.unread === unread && (unread || old.seen >= seen)) return pending;
  const next = chat === "*" ? {} : { ...pending };
  next[chat] = { unread, seen, attempts: 0, retryAt: 0 };
  return next;
}

export function retryReadIntent(intent: ReadIntent, now: number, error = ""): ReadIntent {
  return { ...intent, ...(error ? { error: error.slice(0, 240).replace(/[\x00-\x1f\x7f]/g, " ") } : {}), attempts: intent.attempts + 1,
    retryAt: now + Math.min(60000, 2000 * 2 ** Math.min(intent.attempts, 5)) };
}

/** Only a read snapshot may acknowledge a queued operation. A later inbound
 * is not covered by --seen and must never be marked read by an old retry. */
export function reconcileReadIntents(
  pending: ReadIntents,
  snapshot: ReadSnapshot,
  chatAliases: Record<string, string> = {},
): ReadIntents {
  const next = { ...pending };
  const bulk = next["*"];
  if (bulk) {
    const scope = bulk.chats ? new Set(bulk.chats) : null;
    const remains = Object.entries(snapshot).some(([id, r]) =>
      (!scope || scope.has(id) || scope.has(chatAliases[id] ?? id)) && (!bulk.seen || r.latest <= bulk.seen) && r.unread > 0);
    if (!remains) delete next["*"];
    // A still-pending --all will erase an already-unread chat. Only the
    // snapshot AFTER it lands can confirm a later mark-unread gesture.
    else if (!scope) return next;
  }
  let aliases: Map<string, RemoteRead> | undefined;
  const lookupRow = (id: string): RemoteRead | undefined => {
    if (snapshot[id]) return snapshot[id];
    if (!aliases) {
      aliases = new Map();
      for (const row of Object.values(snapshot)) {
        for (const a of row.aliases ?? []) aliases.set(a, row);
      }
    }
    return aliases.get(id);
  };
  for (const [chat, intent] of Object.entries(next)) {
    if (chat === "*") continue;
    const canon = chatAliases[chat] ?? chat;
    const cluster = new Set<string>([canon, chat]);
    for (const [alias, target] of Object.entries(chatAliases)) {
      if (target === canon) cluster.add(alias);
    }
    const rows = new Set<RemoteRead>();
    for (const id of cluster) {
      const row = lookupRow(id);
      if (row) rows.add(row);
    }
    if (rows.size === 0) continue;
    let unread = 0;
    let latest = "";
    for (const row of rows) {
      unread += row.unread;
      if (row.latest > latest) latest = row.latest;
    }
    if ((unread > 0) === intent.unread ||
        (!intent.unread && intent.seen && latest > intent.seen)) delete next[chat];
  }
  return next;
}

/** Coalescing cannot cross an explicit gesture: read → unread → read must
 * keep that order instead of moving the last read ahead of mark-unread. */
export function enqueueRefresh<T extends { markRead: boolean; unreadChat: string;
  act: string; readChat: string; seen: string; deep: boolean }>(queue: T[], req: T): T[] {
  const q = queue.slice();
  const barrier = (r: T) => r.markRead || r.unreadChat || r.act;
  if (!barrier(req)) {
    for (let i = q.length - 1; i >= 0; i--) {
      if (barrier(q[i]!)) break;
      if (q[i]!.readChat === req.readChat) {
        q[i] = Object.assign({}, req, { deep: q[i]!.deep || req.deep, seen: req.seen > q[i]!.seen ? req.seen : q[i]!.seen });
        return q;
      }
    }
  }
  q.push(req);
  return q;
}

export function parseReadAction(value: unknown): ReadAction | null {
  const v = value as ReadAction;
  if (!v || typeof v !== "object" || typeof v.unread !== "boolean" || !validReadBound(v.chat, v.unread, v.seen) ||
      !Number.isSafeInteger(v.attempts) || v.attempts < 0 ||
      typeof v.token !== "string" || !/^[a-z0-9-]{1,64}$/.test(v.token) || // it names a file
      !Number.isFinite(v.startedAt) || v.startedAt < 0) return null;
  const d = v.done;
  if (d !== undefined && (!d || typeof d.ok !== "boolean" || typeof d.error !== "string" || !Number.isFinite(d.at) ||
      (d.unsupported !== undefined && typeof d.unsupported !== "boolean"))) return null;
  const worker = Number.isSafeInteger(v.pid) && v.pid! > 1 && typeof v.pidStart === "string" && v.pidStart
    ? { pid: v.pid, pidStart: v.pidStart } : {};
  return { chat: v.chat, unread: v.unread, seen: v.seen, attempts: v.attempts, token: v.token, startedAt: v.startedAt,
    ...worker,
    ...(d ? { done: { ok: d.ok, error: d.error.slice(0, 240).replace(/[\x00-\x1f\x7f]/g, " "), at: d.at,
      ...(d.unsupported === true ? { unsupported: true } : {}) } } : {}) };
}

/** Fold a finished read action back into the queue. The caller (the collector,
 *  the only writer of state.json) persists the result.
 *  - still running: nothing changes, `settled` is false, and no other action starts.
 *    A worker known to be alive is running however old the clock says it is (a
 *    suspended laptop must not start a second copy; imsg-read has its own timeout).
 *  - a worker that is gone without reporting counts as a failure, at once. One whose
 *    process was never recorded gets the deadline, in either clock direction.
 *  - an intent replaced by a newer gesture while the action ran is left alone:
 *    the result belonged to the old one and the new one runs on its own turn.
 *  - success retires the intent; failure keeps it (never dropped) with the error and
 *    the backoff counted from when the action ended, not from when it began. */
export function settleReadAction(pending: ReadIntents, action: ReadAction, now: number):
  { pending: ReadIntents; settled: boolean; error: string } {
  const running = action.alive ?? Math.abs(now - action.startedAt) <= READ_ACTION_DEADLINE_MS;
  if (!action.done && running) return { pending, settled: false, error: "" };
  const result: NonNullable<ReadAction["done"]> = action.done ?? { ok: false, error: "imsg-read did not finish; will retry", at: now };
  const cur = pending[action.chat];
  // The attempt count tells an identical gesture queued again apart from the one that ran.
  if (!cur || cur.unread !== action.unread || cur.seen !== action.seen || cur.attempts !== action.attempts) {
    return { pending, settled: true, error: "" };
  }
  const next = { ...pending };
  if (result.ok) { delete next[action.chat]; return { pending: next, settled: true, error: "" }; }
  const backoff = Math.max(0, cur.retryAt - action.startedAt);
  const { unsupported: _was, ...rest } = cur;   // this result decides the flag, not the last one
  const error = result.error.slice(0, 240).replace(/[\x00-\x1f\x7f]/g, " ");
  next[action.chat] = result.unsupported && action.chat === "*"
    ? { ...rest, error, unsupported: true, retryAt: Math.max(cur.retryAt, result.at + UNSUPPORTED_RETRY_MS) }
    : { ...rest, error, retryAt: Math.max(cur.retryAt, result.at + backoff) };
  return { pending: next, settled: true, error: result.error };
}
