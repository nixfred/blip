#!/usr/bin/env bun
/**
 * Blip collector — turns the Mac's `imsg --json recent N` into the thread model
 * the QML bar widget and panel render.
 *
 * iMessage is macOS-only. chat.db and the AppleScript send path both live on
  * the Mac; this machine is a thin client over a multiplexed SSH socket (~47ms warm). This
 * script never touches SQLite itself — it shells out to the imsg shim (~/bin/imsg by default, bin_dir=), which
 * proxies to the Mac.
 *
 * Output: one JSON object on stdout. Never throws — a failure is reported as
 * {ok:false, online:false} so the bar can grey out instead of crashing.
 *
 *   bun collector.ts            # poll: shallow window, badge + toasts
 *   bun collector.ts --deep     # panel open: wider window, full thread list
 *   bun collector.ts --mark-read        # clear every dot (right-click)
 *   bun collector.ts --read <chat>      # clear one thread's dot (opened it)
 *   bun collector.ts --mark-unread <chat>  # blue-dot that thread again
 *   bun collector.ts --late             # and say which messages of yours have yet to arrive after an hour
 */

import { bridgeFor, shimPath } from "./shim-path";
import { isLate, LATE_UNTIL_MS } from "./message-actions";
import { isGroupChat } from "./send-state";
export { isGroupChat };
import { openSync, writeSync, fsyncSync, closeSync } from "node:fs";
import { homedir } from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { mergeStickers, type StickerOverlay } from "./stickers";
import { parseReadSnapshot, parseReadIntents, validReadStamp, queueReadIntent, retryReadIntent, reconcileReadIntents,
  classifyReadSync, parseReadAction, settleReadAction, READ_UNSUPPORTED_EXIT, type ReadAction,
  type ReadSnapshot, type RemoteRead, type ReadIntents, type ReadSyncNotice } from "./read-sync";
import { BLOCKLIST_PATH, buildBlockedSet, isBlockedHandle, isGroupIdentifier, loadBlocklist } from "./blocklist";

export { BLOCKLIST_PATH, loadBlocklist };

const HOME = process.env.HOME ?? homedir();

/** Watermark + toast dedupe. ~/.local/state is deliberate: never inside a repo. */
export const STATE_PATH = `${HOME}/.local/state/blip/state.json`;
/** The one read action running outside the poll (see startReadAction). */
export const READ_ACTION_PATH = `${HOME}/.local/state/blip/read-action.json`;
/** Handles whose inbound messages are allowed to raise a desktop toast. */
export const ALLOWLIST_PATH = `${HOME}/.config/blip/allowlist.json`;
/** Handles and phrases whose conversations Blip does not show at all. */
export const MUTELIST_PATH = `${HOME}/.config/blip/mutelist.json`;

/**
 * Shallow poll window for previews and toasts. An exact metadata-only unread
 * ledger survives rows leaving this window; catch-up polls expand adaptively
 * until they cover both new arrivals and the oldest outstanding unread row.
 */
export const POLL_WINDOW = 150;
/** Deep window, fetched when the panel opens and needs a real thread list. */
export const DEEP_WINDOW = 500;

/** One reaction folded onto its target message (imsg --rich). */
export interface Tapback { emoji: string; from_me: boolean; by: string | null; kind?: "emoji" }
/** Attachment metadata only — the file itself stays on the Mac until
 *  fetch.ts pulls it by `id` (attachment ROWID as a string: 64-bit safe). */
export interface AttachmentMeta { id?: string; name: string; mime: string | null; bytes: number | null; sticker?: import("./stickers").StickerMetadata }

export interface ImsgMessage {
  /** Stable chat.db message ROWID, supplied by bridges that expose it. */
  id?: number | string;
  /** Stable Messages GUID when available. */
  guid?: string;
  // UTC, ISO-8601, to the second: "2026-09-07T18:33:12Z". Fixed width, so
  // lexical order IS chronological order — which every ledger, watermark and
  // sort in this file relies on. Local time is a DISPLAY concern (thread.ts).
  ts: string;
  /** Newest reaction activity folded onto this message by the rich bridge. */
  activity_ts?: string;
  /** On the oldest row of `thread --chat`: the conversation has earlier messages. */
  earlier?: boolean;
  from_me: boolean;
  /** True only when the Mac bridge knows this is the configured self chat. */
  self_chat?: boolean;
  handle: string;
  name: string | null;
  service: string;
  chat: string;        // phone/email for DMs, opaque GUID for group chats
  text: string;
  /** APPLE-side read state (chat.db is_read, phone-synced via Messages in
   *  iCloud; imsg ≥1.9.0). Own messages are always true. Absent on older
   *  bridges → unread falls back to local marks only. */
  read?: boolean;
  /** True for tapback rows ("Loved …") — previews show them, badges don't
   *  (matches every Apple client). imsg ≥1.9.0. */
  tapback?: boolean;
  /** Delivery failure code on OWN messages (chat.db message.error; 0 = ok).
   *  AppleScript reports success for sends that die later — this is where
   *  the truth lands. imsg ≥1.10.0. */
  error?: number;
  /** Our text that stands for a message they did not get: Messages made it of that message (then `delivered` says that
   *  it arrived after all), or it is the second of two rows (`foldResent`). */
  as_text?: boolean;
  /** A Send Later message still waiting on the Mac (imsg: schedule_type 2,
   *  state 2). Its ts is the FUTURE send time, so it never becomes a
   *  thread's newest message and never moves a watermark or read mark. */
  scheduled?: boolean | null;
  // ---- imsg --rich extras (claude-on-mac ≥ 1.5.0); absent on plain fetches
  read_at?: string | null;
  delivered?: boolean | null;
  /** Our message is in chat.db and has not left yet: Apple has neither taken nor refused it. */
  sending?: boolean | null;
  /** Our message to one person has left, by iMessage or RCS, and their phone has yet to get it. */
  undelivered?: boolean | null;
  tapbacks?: Tapback[] | null;
  attachments?: AttachmentMeta[] | null;
  stickers?: import("./stickers").StickerOverlay[] | null;
  reply_to?: { text: string; from_me: boolean; guid?: string; attachment?: AttachmentMeta } | null;
  edited?: boolean | null;
  retracted?: boolean | null;
  effect?: string | null;
  audio?: boolean | null;
  /** Rich-link card from a URL balloon (imsg ≥1.12): the preview image is a
   *  regular attachment id (a .pluginPayloadAttachment PNG). */
  link?: LinkCard | null;
  /** 1 Unknown Senders, 2 Spam. Absent means Messages, including an older bridge. */
  filtered?: 1 | 2;
}

export interface LinkCard {
  url: string; title: string; summary: string; image_id: string;
  /** The icon beside a picture: a post's card has both. */
  icon_id?: string;
  /** The picture is the page's icon, not a picture of the page: drawn small, as Messages does. */
  icon?: boolean;
  /** A post on X: `summary` is what it says, so it comes first. */
  post?: boolean;
}

/** Unknown Senders or Spam. Absent means Messages. */
export type FolderName = "unknown" | "spam";

export interface Thread {
  chat: string;
  /** Which of Messages' other lists this conversation is in. Absent means Messages. */
  folder?: FolderName;
  /** Historical chat identifiers coalesced into this logical conversation. */
  aliases?: string[];
  /** Full AppleScript chat GUID for groups (""), empty for DMs. Sending to a
   *  group means `imsg-send --chat-id <guid>`; never the bare id. */
  guid: string;
  name: string;
  handle: string;
  service: string;
  last_ts: string;
  /** Newest reaction/sticker timestamp when newer than last_ts (triggers live
   *  thread reloads on poll without reordering the sidebar). */
  activity_ts?: string;
  last_text: string;
  last_from_me: boolean;
  /** When the newest message RECEIVED here arrived, if the fetched window
   *  holds one. A reaction is not a message. Opening Blip puts the cursor on
   *  the conversation where this is greatest (list-landing.ts). */
  last_in_ts?: string;
  count: number;       // messages for this chat inside the fetched window
  unread: number;      // inbound newer than the global/per-thread read mark
  /** Mirrored from Messages' pinning preferences; Blip never changes it. */
  pinned: boolean;
  /** Position in Messages' pinned section, when pinned. */
  pin_order: number | null;
  /** Messages-style short label from Contacts' unified-card view. */
  pin_name?: string;
  /** Other people in a group, for explicit per-person contact actions. */
  participants?: GroupParticipant[];
  /** Handles of a group's latest writers, newest first: the order its avatar draws people in. */
  speakers?: string[];
  /** Messages Hide Alerts (ignoreAlertsFlag). */
  muted?: boolean;
  /** A group with a name of its own; absent when it is listed by its members. */
  named?: boolean;
}

export interface GroupParticipant { handle: string; name: string }

export interface Toast {
  chat: string;
  name: string;
  /** A fixed notification label. Never use the conversation preview here. */
  text: string;
  /** The group it was sent to, as the list names it; absent for a person. */
  group?: string;
  /** What it says, only with `notify_preview=on`. It goes to notify-preview.py on stdin, never on argv. */
  preview?: string;
  /** `notify_preview=keep`: the desktop may keep it in its notification center. */
  keep?: true;
  /** `notify_stay=on`: it stays on screen until it is clicked or dismissed. */
  stay?: true;
  failureCode?: number;
  /** A message of yours that has yet to arrive (`selectLate`). It did not fail. */
  late?: true;
  ts: string;
  /** Opaque digest persisted for dedupe; never contains message text. */
  key: string;
}

/**
 * Two marks, deliberately. Collapsing them into one is a bug: the poll
 * watermark advances every tick, so an unread count measured against it would
 * flash to 1 and fall back to 0 on the next poll six seconds later.
 *
 *   watermark — highest ts the collector has *seen*. Drives toast eligibility.
 *   readMark  — highest ts the user has actually *looked at*. Drives the badge.
 *               Only moves on --mark-read (panel open, or middle-click).
 */
/** guid is what AppleScript's `chat id` wants ("any;+;<id>"); chat is the bare id. */
export interface GroupInfo {
  name: string;
  guid: string;
  participants: string[];
  /** Who wrote here last, newest first. An older bridge does not say. */
  speakers?: string[];
  participantNames?: Record<string, string>;
  participantShortNames?: Record<string, string>;
}

export interface BlipState {
  pendingReads?: ReadIntents;
  watermark: string;
  /** The highest chat.db row number the last poll had: what arrived after it is new even when its
   *  time is not (`arrivedSince`). Absent with a bridge that gives no row numbers. */
  seenRow?: number;
  readMark: string;
  /** Exact unread ledger, independent of the bounded preview window. */
  unreadCounts: Record<string, number>;
  /** Oldest outstanding unread timestamp per chat, used to reconcile deletes. */
  unreadOldest: Record<string, string>;
  /** True after the ledger has been seeded from every row after readMark. */
  unreadInitialized: boolean;
  /** Chats positively identified as the self-thread from its twin-row shape. */
  selfChats: string[];
  /** Group chat metadata from chat.db (display_name + members), refreshed on
   *  --deep. Cached so shallow polls can name groups without a second ssh. */
  groups: Record<string, GroupInfo>;
  /** Per-thread read marks — iMessage semantics: the blue dot stays on a
   *  thread until THAT conversation is opened, not until the list is viewed. */
  readMarks: Record<string, string>;
  /** Per-thread marks that MAY sit below the global readMark. "Mark as
   *  Unread" cannot lower the global floor (that would resurrect every other
   *  thread); it stores an override here so only this chat badges again. */
  unreadSince: Record<string, string>;
  /** Older chat rows of a re-keyed group → the row Messages writes to now.
   *  Refreshed on --deep with the chat list; cached so a shallow poll folds
   *  the same way and a conversation never blinks into two. */
  chatAliases: Record<string, string>;
  /** Messages' pinned section: chat id → pin order (null when unknown).
   *  Refreshed with the chat list on deep runs; shallow polls apply it so
   *  pins never vanish between a deep run and the next (ids only). */
  pins: Record<string, number | null>;
  /** Chat ids whose Messages "Hide Alerts" flag was on at the last full chat
   *  list. Ids only. Shallow polls keep this so a muted chat stays quiet. */
  alertsOff: string[];
  /** Chats the mute list silenced when a message of theirs was last in view,
   *  with the fingerprint of the list that decided it. Ids only. Without it a
   *  phrase-muted chat is muted only while one of its rows sits in the preview
   *  window, and the Mac's unread snapshot (which knows no phrases) badged it
   *  again whenever the window moved on. Ignored when the list has changed. */
  mutedChats?: string[];
  muteKey?: string;
  /** Chats the last complete unread snapshot said Messages keeps in its Spam list
   *  (`spam`), with their aliases. Ids only. No link selects them on the Mac, so a
   *  read stays a local mark for them, as for a service id (`macCanSelect`). */
  unselectable?: string[];
  /** Chat ids outside Messages. Ids only, each "unknown" or "spam". */
  folders?: Record<string, FolderName>;
  /** Chat ids the last complete list put in Messages, aliases included. Ids only. */
  inboxIds?: string[];
  toasted: string[];   // recent opaque sha256 keys; never message content
}

export interface BlipOutput {
  ok: boolean;
  online: boolean;
  error: string;
  ts: string;
  unread: number;
  unreadCounts?: Record<string, number>;
  unreadOldest?: Record<string, string>;
  threads: Thread[];
  /** Ids outside Messages, and the ids the last list put in Messages. Ids only. */
  folders?: Record<string, FolderName>;
  inbox?: string[];
  toast: Toast[];
  /** Your own recent sends that died (chat.db error≠0) or have yet to arrive after an hour (`late`); toasted once each. */
  failures: Toast[];
  /** Links that just arrived — the surface opens the share sheet on the newest. */
  links: IncomingLink[];
  /** Security codes that just arrived — the widget holds the newest in memory
   *  for a few minutes, toasts it, and types or copies it on request. */
  codes: SecurityCode[];
  /** False means models are fresh but state could not be committed. */
  persisted: boolean;
  /** True when `threads` is the complete list (chat list fetched), not the
   *  poll window's rows — the widget overlays a shallow result onto its last
   *  deep one instead of replacing it. */
  deep: boolean;
  /** Which reads are pushed to the Mac: "off", "all" (the mark-all gesture
   *  only — the default) or "thread" (also each conversation you open). */
  readPush: PushRead;
  /** Whether anyone is logged in at the Mac's screen. "signed-out" means reads work and
   *  sends cannot. Absent on a failed poll and from a collector that predates it. */
  macSession?: MacSession;
  /** Compact non-error notice when read updates are queued waiting on a locked
   *  Mac or automatic retry. Hard bridge/permission failures stay in `error`. */
  readSync?: ReadSyncNotice;
  /** How many conversations the MAC still counts unread, from this poll's complete
   *  read-state snapshot. Absent when the poll cannot say: no snapshot, or senders
   *  hidden from it. The view offers "mark all read" on it, so the link is there
   *  exactly while it has something to do (see `macUnreadCount`). */
  macUnread?: number;
  /** Messages' own "Screen unknown senders" switch on the Mac, which is what gives unknown senders a list
   *  of their own. The Settings sheet shows it and turns it (screening.ts). Absent from an older bridge. */
  macScreening?: boolean;
}

// ---------------------------------------------------------------- state I/O

/** Only chat ids mapped to an integer pin order or null survive a reload. */
export function validPins(raw: unknown): Record<string, number | null> {
  if (!raw || typeof raw !== "object") return {};
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>)
      .filter(([chat, v]) => chat !== "" && (v === null || Number.isInteger(v)))
      .map(([chat, v]) => [chat, v === null ? null : Number(v)]),
  );
}

export function nameMap(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).slice(0, 64).filter(([handle, name]) =>
    handle.length <= 320 && typeof name === "string" && name.length <= 160 && name.trim() !== ""));
}

/** A bounded list of handles, or [] for anything else. */
function handleList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((h): h is string => typeof h === "string" && h !== "" && h.length <= 320).slice(0, 16);
}

export function normalizeGroups(raw: unknown): Record<string, GroupInfo> {
  const out: Record<string, GroupInfo> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [chat, g] of Object.entries(raw as Record<string, unknown>)) {
    if (!g || typeof g !== "object") continue;
    const r = g as Record<string, unknown>;
    out[chat] = {
      name: typeof r.name === "string" ? r.name : "",
      guid: typeof r.guid === "string" ? r.guid : "",
      participants: Array.isArray(r.participants) ? r.participants.filter((h): h is string => typeof h === "string") : [],
      ...(handleList(r.speakers).length ? { speakers: handleList(r.speakers) } : {}),
      ...(Object.keys(nameMap(r.participantNames)).length ? {participantNames:nameMap(r.participantNames)} : {}),
      ...(Object.keys(nameMap(r.participantShortNames)).length ? {participantShortNames:nameMap(r.participantShortNames)} : {}),
    };
  }
  return out;
}

export function loadState(path = STATE_PATH): BlipState {
  try {
    const s = JSON.parse(readFileSync(path, "utf8")) as Partial<BlipState>;
    // Every persisted stamp predating the UTC wire format is naive Mac-local
    // wall clock. Left alone it would sort BELOW every new stamp on the same
    // day (" " < "T"), so the whole preview window would read as newer than
    // the mark. toUtcStamp() re-anchors it; see there for the exactness.
    const watermark = toUtcStamp(typeof s.watermark === "string" ? s.watermark : "");
    const unreadCounts = s.unreadCounts && typeof s.unreadCounts === "object"
      ? Object.fromEntries(
        Object.entries(s.unreadCounts).filter(([, n]) => typeof n === "number" && Number.isFinite(n) && n >= 0),
      )
      : {};
    const unreadOldest = s.unreadOldest && typeof s.unreadOldest === "object"
      ? Object.fromEntries(
        Object.entries(s.unreadOldest)
          .filter(([, ts]) => typeof ts === "string" && ts !== "")
          .map(([chat, ts]) => [chat, toUtcStamp(ts as string)]),
      )
      : {};
    // A count-only ledger from an interrupted/experimental build cannot be
    // reconciled for deletions. Reseed it from readMark on the next poll.
    const ledgerComplete = Object.entries(unreadCounts)
      .every(([chat, count]) => count === 0 || unreadOldest[chat]);
    const folders = validFolders(s.folders);
    const inboxIds = validInbox(s.inboxIds);
    return {
      ...(s.pendingReads ? { pendingReads: parseReadIntents(s.pendingReads) } : {}),
      watermark,
      ...(Number.isSafeInteger(s.seenRow) ? { seenRow: s.seenRow } : {}),
      // Pre-two-mark state files have no readMark. Inheriting the watermark is
      // the safe migration: it reports zero unread rather than a fake backlog.
      readMark: toUtcStamp(typeof s.readMark === "string" ? s.readMark : watermark),
      unreadCounts,
      unreadOldest,
      unreadInitialized: s.unreadInitialized === true && ledgerComplete,
      selfChats: Array.isArray(s.selfChats)
        ? s.selfChats.filter((chat): chat is string => typeof chat === "string")
        : [],
      readMarks: s.readMarks && typeof s.readMarks === "object"
        ? Object.fromEntries(
          Object.entries(s.readMarks)
            .filter(([, ts]) => typeof ts === "string" && ts !== "")
            .map(([chat, ts]) => [chat, toUtcStamp(ts as string)]),
        )
        : {},
      unreadSince: s.unreadSince && typeof s.unreadSince === "object"
        ? Object.fromEntries(
          Object.entries(s.unreadSince)
            .filter(([, ts]) => typeof ts === "string" && ts !== "")
            .map(([chat, ts]) => [chat, toUtcStamp(ts as string)]),
        )
        : {},
      // Every cached group goes through the same shape fetchGroups() enforces:
      // a participants OBJECT in state.json threw inside groupName() on every
      // poll until the next deep refresh (Astra B#6).
      groups: normalizeGroups(s.groups),
      chatAliases: s.chatAliases && typeof s.chatAliases === "object"
        ? Object.fromEntries(Object.entries(s.chatAliases).filter(([, v]) => typeof v === "string" && v !== ""))
        : {},
      pins: validPins(s.pins),
      alertsOff: Array.isArray(s.alertsOff)
        ? s.alertsOff.filter((id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length <= 512).slice(0, 4000)
        : [],
      mutedChats: Array.isArray(s.mutedChats)
        ? s.mutedChats.filter((id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length <= 512).slice(0, 4000)
        : [],
      muteKey: typeof s.muteKey === "string" ? s.muteKey : "",
      unselectable: Array.isArray(s.unselectable)
        ? s.unselectable.filter((id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length <= 512).slice(0, 4000)
        : [],
      // Older releases stored ts|chat|text verbatim. Hash legacy entries while
      // loading so the next successful save scrubs message bodies from disk.
      toasted: Array.isArray(s.toasted)
        ? s.toasted.filter((k): k is string => typeof k === "string").slice(-200).map(normalizeToastKey)
        : [],
      ...(Object.keys(folders).length > 0 ? { folders } : {}),
      ...(inboxIds.length > 0 ? { inboxIds } : {}),
    };
  } catch {
    return {
      watermark: "", readMark: "", unreadCounts: {}, unreadOldest: {}, unreadInitialized: false,
      selfChats: [], readMarks: {}, unreadSince: {}, groups: {}, chatAliases: {}, pins: {}, alertsOff: [], toasted: [],
    };
  }
}

export function saveState(state: BlipState, path = STATE_PATH): boolean {
  const dir = dirname(path);
  const temp = `${path}.${process.pid}.tmp`;
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    // Temp + rename prevents a killed collector from leaving truncated JSON.
    // 0600 is defense in depth even when the home directory is already 0700.
    // fsync before rename: a power cut must never leave an empty state.json
    // that silently resets every read mark.
    const fd = openSync(temp, "w", 0o600);
    try { writeSync(fd, JSON.stringify({ ...state, toasted: state.toasted.slice(-200) })); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(temp, path);
    chmodSync(path, 0o600);
    sweepStaleTemps(path);
    return true;
  } catch {
    try { unlinkSync(temp); } catch { /* temp may not exist */ }
    return false;
  }
}

/** A collector killed between openSync and renameSync leaves `<state>.<pid>.tmp`
 *  behind, and nothing ever reads it again (one sat in ~/.local/state/blip for two
 *  months, 160 KB). The pid is no use as a liveness test across reboots, so age is:
 *  a live writer finishes in milliseconds, and an hour is far past that. */
export function sweepStaleTemps(path: string, now = Date.now(), maxAgeMs = 3600_000): void {
  try {
    const dir = dirname(path);
    const prefix = basename(path) + ".";
    for (const name of readdirSync(dir)) {
      if (!name.startsWith(prefix) || !/^\d+\.tmp$/.test(name.slice(prefix.length))) continue;
      const file = join(dir, name);
      try { if (now - statSync(file).mtimeMs > maxAgeMs) unlinkSync(file); } catch { /* raced with its owner */ }
    }
  } catch { /* housekeeping never fails a save */ }
}

export function loadAllowlist(path = ALLOWLIST_PATH): string[] {
  try {
    const raw = JSON.parse(readFileSync(path, "utf8"));
    const list = Array.isArray(raw) ? raw : raw?.allow;
    return Array.isArray(list) ? list.filter((h: unknown) => typeof h === "string") : [];
  } catch {
    return [];
  }
}

/**
 * The mute list: political fundraising blasts and their kin, gone.
 *
 * Same shape as the allowlist and read the same way — a bare array or
 * `{ "mute": [...] }`, re-read every poll, absent file means an empty list —
 * but the opposite polarity, and it silences the whole conversation rather
 * than just its toast. An entry matches either
 *   • a handle or chat id EXACTLY (`"+15551234567"`), like the allowlist, or
 *   • a phrase, case-insensitively, anywhere in an inbound message's text
 *     (`"ActBlue"`, `"Stop2End"`, `"Reply STOP2END"`).
 * Phrases are the useful half: the short codes these blasts arrive from
 * rotate every cycle, but the opt-out footer the law makes them carry does
 * not. Two characters minimum, so a stray `"a"` cannot mute the world.
 */
export function loadMutelist(path = MUTELIST_PATH): string[] {
  try {
    const raw = JSON.parse(readFileSync(path, "utf8"));
    const list = Array.isArray(raw) ? raw : raw?.mute;
    return Array.isArray(list) ? list.filter((h: unknown) => typeof h === "string" && h !== "") : [];
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------- transform

/** Display name for a chat, falling back to the raw handle for unknown numbers. */
export function displayName(msgs: ImsgMessage[]): string {
  for (const m of msgs) if (m.name) return m.name;
  return prettyHandle(chatKey(msgs[0]));
}

/** Messages' "Filter Unknown Senders" files a stranger's SMS under a chat whose
 *  id is the number with "(filtered)" appended (`any;-;+1818…(filtered)`). The
 *  id stays the key — sending and reading need it — but the person is the
 *  number, so the list shows that. */
export function prettyHandle(id: string): string {
  return id.replace(/\(filtered\)$/i, "");
}

/** Never expose Messages' U+FFFC attachment marker as a dotted OBJ glyph. */
export function messagePreview(
  text: unknown,
  attachment?: { name?: unknown; mime?: unknown; sticker?: unknown } | null,
): string {
  const cleaned = String(text ?? "").replace(/\uFFFC/g, "").trim();
  if (cleaned) return cleaned;
  if (!attachment) return "";
  if (attachment.sticker === true || (attachment.sticker && typeof attachment.sticker === "object")) return "Sticker";
  const mime = String(attachment.mime ?? "").toLowerCase();
  const name = String(attachment.name ?? "").toLowerCase();
  if (mime.startsWith("image/") || /\.(?:avif|gif|heic|heif|jpe?g|png|webp)$/.test(name)) return "Photo";
  if (mime.startsWith("video/") || /\.(?:m4v|mov|mp4|webm)$/.test(name)) return "Video";
  if (mime.startsWith("audio/") || /\.(?:aac|m4a|mp3|wav)$/.test(name)) return "Audio message";
  if (mime === "text/vcard" || /\.vcf$/.test(name)) return "Contact card";
  return "Attachment";
}

/**
 * The self-thread logs every send twice: a from_me=true row and a from_me=false
 * twin carrying the same ts+text. Left alone, every message the user sends themself
 * counts as unread and re-lights the dot. Collapse the pair and attribute it
 * to me. Shared with thread.ts so the list and the bubbles agree.
 */
/** minTwins=1 (default) is enough to dedupe a batch you are LOOKING at;
 *  collect() persists a chat as self only with minTwins=2 — a permanent
 *  promotion must not ride on one same-second coincidence (war room #6). */
export function detectSelfChats(msgs: ImsgMessage[], minTwins = 1): string[] {
  const contextKey = (m: ImsgMessage) => `${chatKey(m)}\u0000${m.handle || ""}\u0000${m.ts}`;
  const emptySent = new Set(msgs.filter((m) => m.from_me && m.text === "").map(contextKey));
  const chats = new Set(msgs.filter((m) => m.self_chat === true).map(chatKey));
  // imsg decodes attributedBody, so both twins usually CARRY the text: the
  // empty-outbound shape is the exception, not the rule. An outbound and an
  // inbound row with the same chat+handle+second+text is equally conclusive —
  // two group members echoing each other differ by handle and never match.
  const outboundText = new Set(
    msgs.filter((m) => m.from_me && m.text !== "").map((m) => `${contextKey(m)}\u0000${m.text}`),
  );
  // One same-second twin can be a coincidence (both sides typing "ok");
  // promotion is permanent and silently breaks unread for that DM, so it
  // takes two twins at DIFFERENT seconds — the self-thread produces one per
  // message, a coincidence does not repeat (war room #6).
  const hits = new Map<string, Set<string>>();
  for (const m of msgs) {
    if (m.from_me) continue;
    const twin = emptySent.has(contextKey(m)) || (m.text !== "" && outboundText.has(`${contextKey(m)}\u0000${m.text}`));
    if (!twin) continue;
    const k = chatKey(m);
    if (!hits.has(k)) hits.set(k, new Set());
    hits.get(k)!.add(m.ts);
  }
  for (const [k, seconds] of hits) if (seconds.size >= minTwins) chats.add(k);
  return [...chats].filter(Boolean);
}

/** The union of two tapback lists (one entry per emoji + sender); undefined when both are empty. */
export function mergeTapbacks(a?: Tapback[] | null, b?: Tapback[] | null): Tapback[] | undefined {
  const all = [...(a ?? []), ...(b ?? [])];
  if (all.length === 0) return undefined;
  const seen = new Set<string>();
  return all.filter((t) => {
    const k = `${t.emoji}\u0000${t.from_me}\u0000${t.by ?? ""}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function sentReceipt(a: Partial<ImsgMessage> | undefined, b: ImsgMessage) {
  const read_at = a?.read_at ?? b.read_at;
  return { ...(a?.delivered || b.delivered ? { delivered: true } : {}), ...(read_at ? { read_at } : {}) };
}

export function dedupeSelfEcho(msgs: ImsgMessage[], knownSelfChats: string[] = []): ImsgMessage[] {
  const contextKey = (m: ImsgMessage) => `${chatKey(m)}\u0000${m.handle || ""}\u0000${m.ts}`;
  const contentKey = (m: ImsgMessage) => `${contextKey(m)}\u0000${m.text}`;
  const selfChats = new Set([...knownSelfChats, ...detectSelfChats(msgs)]);
  const selfContexts = new Set(msgs.filter((m) => selfChats.has(chatKey(m))).map(contextKey));
  const inboundContexts = new Set(
    msgs.filter((m) => selfChats.has(chatKey(m)) && !m.from_me).map(contextKey),
  );
  const isEmptyStub = (m: ImsgMessage) =>
    selfChats.has(chatKey(m)) && m.from_me && m.text === ""
    && (inboundContexts.has(contextKey(m))
        || (!(m.attachments && m.attachments.length > 0) && !m.link && m.scheduled !== true && !m.error));
  const emptySent = new Set(
    msgs.filter(isEmptyStub).map(contextKey),
  );
  // Messages attaches a tapback to ONE of the two rows of a self-thread
  // message — whichever the reacting device considers the message. Whatever
  // is dropped below hands its tapbacks to the row that stays, so a reaction
  // on your own note is seen no matter which twin carried it.
  const emptySentReceipt = new Map<string, Partial<ImsgMessage>>();
  const emptySentTapbacks = new Map<string, Tapback[] | undefined>();
  const emptySentStickers = new Map<string, StickerOverlay[] | undefined>();
  const emptySentActivity = new Map<string, string>();
  for (const m of msgs) {
    if (isEmptyStub(m)) {
      const k = contextKey(m);
      emptySentReceipt.set(k, sentReceipt(emptySentReceipt.get(k), m));
      emptySentTapbacks.set(k, mergeTapbacks(emptySentTapbacks.get(k), m.tapbacks));
      emptySentStickers.set(k, mergeStickers(emptySentStickers.get(k), m.stickers));
      if (m.activity_ts && m.activity_ts > (emptySentActivity.get(k) ?? "")) emptySentActivity.set(k, m.activity_ts);
    }
  }
  const retractedSent = new Set(
    msgs.filter((m) => selfChats.has(chatKey(m)) && m.from_me && m.retracted === true).map(contextKey),
  );
  const selfText = new Map<string, number>();
  const seenIds = new Set<string>();
  const out: ImsgMessage[] = [];

  for (const m of msgs) {
    const id = m.id === undefined || m.id === null ? "" : String(m.id);
    if (id && seenIds.has(id)) continue;
    if (id) seenIds.add(id);

    const context = contextKey(m);
    // The empty outbound half of a known self echo is transport noise. Keep
    // empty inbound rows: they can represent an attachment and are unread.
    // An unsend leaves the same shape with the opposite truth — the empty
    // outbound row IS the message (the tombstone) and the echo is what Undo
    // Send never reached — so there the echo goes and the row stays.
    if (retractedSent.has(context)) {
      if (!m.from_me) continue;
    } else if (isEmptyStub(m)) continue;

    if (selfContexts.has(context) && m.text !== "") {
      const key = contentKey(m);
      const idx = selfText.get(key);
      if (idx !== undefined && (out[idx]!.from_me !== m.from_me || (!out[idx]!.from_me && !m.from_me && emptySent.has(context)))) {
        const kept = out[idx]!;
        const stickers = mergeStickers(kept.stickers, m.stickers);
        const activity = [kept.activity_ts ?? "", m.activity_ts ?? ""].sort().at(-1);
        out[idx] = { ...kept, ...sentReceipt(kept, m), from_me: kept.from_me || m.from_me || emptySent.has(context), tapbacks: mergeTapbacks(kept.tapbacks, m.tapbacks),
          ...(stickers ? { stickers } : {}), ...(activity ? { activity_ts: activity } : {}) };
        continue;
      }
      selfText.set(key, out.length);
    }

    if (emptySent.has(context) && !m.from_me) {
      const stickers = mergeStickers(m.stickers, emptySentStickers.get(context));
      const activity = [m.activity_ts ?? "", emptySentActivity.get(context) ?? ""].sort().at(-1);
      out.push({ ...m, ...emptySentReceipt.get(context), from_me: true, tapbacks: mergeTapbacks(m.tapbacks, emptySentTapbacks.get(context)),
        ...(stickers ? { stickers } : {}), ...(activity ? { activity_ts: activity } : {}) });
      continue;
    }
    out.push(m);
  }
  return out;
}

/**
 * imsg returns chat:null for some rows (no chat join — typically one-off SMS
 * from short codes). Fall back to the handle so the row still has an identity
 * and never renders as the string "null".
 */
export function chatKey(m: ImsgMessage | undefined): string {
  if (!m) return "";
  return String(m.chat || m.handle || "");
}

/**
 * A row with neither a chat nor a handle is a leftover of a conversation that
 * no longer exists: deleting a conversation removes the chat row and the join,
 * and Messages in iCloud keeps the message rows in sync regardless. Messages
 * shows such rows nowhere; grouped by their empty identity they became one
 * nameless, unopenable thread here. Rows WITH a handle stay — some SMS
 * senders only ever exist that way (see chatKey).
 */
export function hasIdentity(m: ImsgMessage): boolean {
  return chatKey(m) !== "";
}

/**
 * Group a flat message window into threads, newest-first.
 *
 * `unread` counts inbound messages strictly newer than the thread's read mark:
 * the per-thread mark if one exists, else the global one. Outbound is never
 * unread, and on an empty global mark (first ever run) nothing is unread —
 * otherwise the very first poll would claim 60 new messages.
 */
/**
 * Name a group the way Messages.app does: its display_name if it has one,
 * else the members' names. Member names are resolved from whoever has spoken
 * in the fetched window; a silent member falls back to their handle.
 */
/**
 * A group "name" that is merely the chat id is NOT a name. `imsg chats`
 * substitutes the identifier when a group has no display name, so the raw
 * `3734fc1a…` came back as the name and won every `||` chain ahead of the
 * participant fallback - the fallback was unreachable for exactly the groups
 * it exists for (Fred, 2026-09-10). Aliases count too: a re-keyed group's
 * retired id is just as much not-a-name.
 */
export function namedGroup(name: unknown, chat: string, aliases: string[] = []): string {
  const value = String(name ?? "").trim();
  if (!value || value === chat || aliases.includes(value)) return "";
  return value;
}

export function groupName(chat: string, info: GroupInfo | undefined, byHandle: Map<string, string>): string {
  if (info?.name) return info.name;
  const members = groupParticipants(info, byHandle).map((member) =>
    info?.participantShortNames?.[member.handle] || member.name);
  // A "(filtered)" stranger is not a phone/email shape, so it lands here (the
  // never-a-DM-target rule stands: nothing sends to it); its label is the number.
  if (members.length === 0) return prettyHandle(chat);
  if (members.length === 1) return members[0]!;
  return members.slice(0, -1).join(", ") + " & " + members[members.length - 1];
}

export type SendService = "iMessage" | "SMS" | "RCS";

/**
 * One of OUR rows that did not get through. chat.db's `error` is the Mac's
 * verdict, and for a text the iPhone relays it can be wrong: an SMS the Mac
 * hands over for a contact on RCS is often logged error 4 while the iPhone
 * delivers it as RCS. On 2026-11-12 every such row carried the recipient's read
 * receipt 1 to 6 seconds after it was sent. A read receipt is the recipient's
 * own device saying the message arrived, so it outranks the error. Carrier SMS
 * has no receipts, so this clears only a row that provably got through.
 *
 * The exception is exactly that case: an SMS or RCS row in a 1:1. An iMessage
 * row keeps the Mac's verdict, because a failed edit of a message already read
 * carries both an error and a receipt. So does any group row, because one
 * member's receipt says nothing about the others. `read_at` comes only with
 * `--rich` fetches. The collector's plain `recent` rows never carry it, so its
 * failure toast still fires for a relayed SMS (`selectFailures`).
 */
export function sendFailed(m: ImsgMessage): boolean {
  if (m.from_me !== true || typeof m.error !== "number" || m.error === 0) return false;
  const relayed = !isGroupChat(chatKey(m)) && normalizeSendService(m.service) !== "iMessage";
  return !(relayed && m.read_at);
}

/** chat.db's error on an iMessage to an address that is not on iMessage. Any other is about that one send: of 14
 *  failures on a real Mac the three 22s were never followed by an iMessage that worked, the other 11 always (2026-12-26). */
export const NOT_ON_IMESSAGE = 22;

/** Our iMessage that never left, because they are not on iMessage. */
export function refusedByImessage(m: ImsgMessage): boolean {
  return m.from_me === true && m.error === NOT_ON_IMESSAGE && normalizeSendService(m.service) === "iMessage" && !isGroupChat(chatKey(m));
}

/** The same words later than this are another message, not that one sent again. */
const SENT_AGAIN_MS = 15 * 60 * 1000;

/**
 * An iMessage they could not get and the text that went instead, which `imsg-send` sends by itself and Try again by
 * hand, are one message: the text's row stands for both. A refused one that nothing followed stays, and says so.
 * So are one that has yet to arrive and the text with its words that went instead, when Messages could not be made to
 * turn the message itself into one (`imsg-send --as-text`). Should it arrive after all, they have both, and both are shown.
 *
 * Only for what is SHOWN. Which service comes next is decided from every row: the one they did not get is what says
 * that iMessage does not reach them (`reachedByImessage`).
 *
 * `oneChat`: the rows are one conversation's, so a text to somebody's number stands for an iMessage to their address.
 */
export function foldResent(msgs: ImsgMessage[], oneChat = false): ImsgMessage[] {
  const said = (m: ImsgMessage) => JSON.stringify([(m.text ?? "").replace(/￼/g, "").trim(), (m.attachments ?? []).map((a) => a.name)]);
  const gone = new Set<ImsgMessage>();
  const texts = new Set<ImsgMessage>();
  for (const m of msgs) {
    if (!m.undelivered && !refusedByImessage(m)) continue;
    const text = msgs.find((t) => t.from_me && !t.as_text && !texts.has(t) && normalizeSendService(t.service) !== "iMessage" && t !== m && (oneChat || chatKey(t) === chatKey(m))
      && t.ts >= m.ts && Date.parse(t.ts) - Date.parse(m.ts) <= (m.undelivered ? LATE_UNTIL_MS : SENT_AGAIN_MS) && said(t) === said(m));
    if (text) { gone.add(m); texts.add(text); }
  }
  return gone.size ? msgs.filter((m) => !gone.has(m)).map((m) => (texts.has(m) ? { ...m, as_text: true } : m)) : msgs;
}

const oldestFirst = (a: ImsgMessage, b: ImsgMessage) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : Number(a.id ?? 0) - Number(b.id ?? 0));

/** Map a chat.db service string onto what `imsg-send --service` accepts. */
export function normalizeSendService(raw: string | undefined | null): SendService {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "sms") return "SMS";
  if (s === "rcs") return "RCS";
  return "iMessage";
}

/**
 * Which service a DM should send on. Originally @lukejmorrison's, in PR #4.
 *
 * The thread used to carry the LAST BUBBLE's service, which is wrong in both
 * directions. A failed iMessage to someone on SMS made the next send iMessage
 * again, so it failed again — the thread sticks. And a contact who left
 * iMessage keeps a green thread the client never notices.
 *
 * Order matters:
 *   1. the newest row is a FAILED iMessage of ours to a phone, or the newest
 *      iMessage says they are not on it any more (`reachedByImessage`) → send
 *      the way they last texted us when that was RCS or SMS, otherwise the way
 *      our last green send went, otherwise SMS. (The one refused now goes that
 *      way too: `imsg-send` has the same rule, in `text_service_id`.) An
 *      Android contact on RCS sent plain SMS is often logged error 4, even
 *      though the iPhone delivers it as RCS (2026-11-12).
 *   2. iMessage reaches them (`reachedByImessage`) → iMessage, whatever they last wrote on. An SMS or RCS from
 *      somebody on iMessage is a moment without a connection, and Messages answers it with an iMessage too.
 *   3. otherwise the last INBOUND service: that is what they actually reach
 *      us on, and a failed outbound must never override it.
 *   4. no inbound at all → the last outbound that SUCCEEDED.
 *   5. nothing to go on → iMessage, like a fresh conversation.
 * Groups send `--chat-id` and ignore all of this.
 *
 * `target` is the id the send goes `--to`. Only rows under that id decide.
 * A merged phone + email conversation carries both handles' rows, and the
 * phone's SMS once sent SMS to the email (#165 review). An address that is
 * not a phone number never gets SMS. It gets RCS only when that same address
 * reached us on RCS, as a business agent (`name@rbm.goog`) does.
 */
export function sendServiceForMessages(
  msgs: ImsgMessage[],
  target?: string,
): SendService {
  const rows = target === undefined ? msgs : msgs.filter((m) => chatKey(m) === target);
  if (!rows.length) return "iMessage";
  const sorted = [...rows].sort(oldestFirst);
  const chat = target ?? chatKey(sorted[sorted.length - 1]);
  const svc = decideSendService(sorted, chat);
  if (svc === "iMessage" || /^\+?[0-9]{3,15}$/.test(chat)) return svc;
  const theyUseRcs = sorted.some((m) => !m.from_me && chatKey(m) === chat && normalizeSendService(m.service) === "RCS");
  return svc === "RCS" && theyUseRcs ? "RCS" : "iMessage";
}

/** They have written by SMS or RCS for this much longer than any iMessage got through: they have left iMessage. Of 95
 *  switches from blue to green in one Mac's history, iMessage still worked in 83 and was gone in 9. Without a limit an
 *  iMessage goes to all 9. With this one it goes to 2, and 7 of the 83 are answered by a text (2026-12-26). */
const LEFT_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Whether iMessage reaches them, as the NEWEST iMessage that can tell says. Undefined when none can.
 *
 * Never an older one: somebody who leaves iMessage has any number that worked. Those were taken for the answer, so an
 * iMessage was refused, the next message went out green, and the one after it was an iMessage again.
 *
 * A phone given up without signing out of iMessage refuses nothing and delivers nothing. What shows is an iMessage that
 * has yet to arrive and an SMS or RCS since, theirs or ours: they answered by it, or the words went again as a text. Or
 * Messages made a text of it. (On the same Mac 99.9 % of the iMessages sent did arrive.)
 */
function reachedByImessage(sorted: ImsgMessage[]): boolean | undefined {
  let wroteGreen = "";   // when they last did, if no iMessage is newer
  let green = false;     // anybody
  for (let i = sorted.length - 1; i >= 0; i--) {
    const m = sorted[i]!;
    if (m.as_text === true) { if (m.delivered === true) continue; return false; }
    if (normalizeSendService(m.service) !== "iMessage") { green = true; if (m.from_me !== true) wroteGreen ||= m.ts; continue; }
    if (m.from_me === true && m.delivered !== true && !m.read_at) {
      if (m.error === NOT_ON_IMESSAGE) return false;
      if (sendFailed(m) || m.scheduled === true || m.sending === true) continue;
      if (m.undelivered === true && green) return false;
    }
    return wroteGreen === "" || Date.parse(wroteGreen) - Date.parse(m.ts) <= LEFT_AFTER_MS ? true : undefined;
  }
  return undefined;
}

/** How a text reaches them: the way they last wrote, if by SMS or RCS, else the way our last text went, else SMS. And by
 *  SMS after a message that Messages had to make a text of, which may have been an RCS one, until they write again. */
function textWay(sorted: ImsgMessage[]): "SMS" | "RCS" {
  const green = (m: ImsgMessage | undefined) => m !== undefined && normalizeSendService(m.service) !== "iMessage";
  const theirs = sorted.findLast((m) => !m.from_me);
  const made = sorted.findLast((m) => m.as_text === true && m.delivered !== true);
  if (made && !(theirs && theirs.ts > made.ts)) return "SMS";
  const way = green(theirs) ? theirs : sorted.findLast((m) => m.from_me && green(m) && !sendFailed(m));
  return way && normalizeSendService(way.service) === "RCS" ? "RCS" : "SMS";
}

/** What a message of ours that has yet to arrive can be sent as, in Messages' words. Undefined: an address gets no texts. */
export function textInstead(m: ImsgMessage): "Text Message" | "SMS" | undefined {
  if (m.undelivered !== true || !/^\+?[0-9]{3,15}$/.test(chatKey(m))) return undefined;
  return normalizeSendService(m.service) === "RCS" ? "SMS" : "Text Message";
}

/** The rules above over one handle's rows, sorted oldest first. */
function decideSendService(sorted: ImsgMessage[], chat: string): SendService {
  let lastInbound: ImsgMessage | undefined;
  for (let i = sorted.length - 1; i >= 0 && !lastInbound; i--) {
    if (!sorted[i]!.from_me) lastInbound = sorted[i];
  }

  const newest = sorted[sorted.length - 1]!;
  const failed = newest.from_me && sendFailed(newest) && normalizeSendService(newest.service) === "iMessage";
  const reached = reachedByImessage(sorted);
  if ((failed || reached === false) && /^\+?[0-9]{3,15}$/.test(chat)) return textWay(sorted);
  if (reached) return "iMessage";
  if (lastInbound) return normalizeSendService(lastInbound.service);
  for (let i = sorted.length - 1; i >= 0; i--) {
    if (!sendFailed(sorted[i]!)) return normalizeSendService(sorted[i]!.service);
  }
  return "iMessage";
}

/** Bounded, de-duplicated people for a group contact menu. */
export function groupParticipants(
  info: GroupInfo | undefined,
  byHandle: Map<string, string> = new Map(),
): GroupParticipant[] {
  const result: GroupParticipant[] = [];
  const seen = new Set<string>();
  for (const raw of info?.participants ?? []) {
    const handle = String(raw || "").trim().slice(0, 320);
    if (!handle || seen.has(handle) || result.length >= 64) continue;
    seen.add(handle);
    const resolved = info?.participantNames?.[handle] || byHandle.get(handle) || handle;
    result.push({ handle, name: String(resolved).trim().slice(0, 160) || handle });
  }
  return result;
}

export function buildThreads(
  msgs: ImsgMessage[],
  watermark: string,
  readMarks: Record<string, string> = {},
  groups: Record<string, GroupInfo> = {},
  unreadCounts?: Record<string, number>,
  unreadSince: Record<string, string> = {},
): Thread[] {
  const byHandle = new Map<string, string>();
  for (const m of msgs) if (m.name && m.handle && !byHandle.has(m.handle)) byHandle.set(m.handle, m.name);
  const byChat = new Map<string, ImsgMessage[]>();
  for (const m of msgs) {
    const key = chatKey(m);
    const list = byChat.get(key);
    if (list) list.push(m);
    else byChat.set(key, [m]);
  }

  const threads: Thread[] = [];
  for (const [chat, list] of byChat) {
    const sorted = [...list].sort(oldestFirst);
    const sent = sorted.filter((m) => m.scheduled !== true);
    const last = sent.length ? sent[sent.length - 1]! : sorted[sorted.length - 1]!;
    let activityTs = last.ts;
    for (const m of sorted) {
      if (m.activity_ts && m.activity_ts > activityTs) activityTs = m.activity_ts;
    }
    let lastIn = "";
    for (let i = sent.length - 1; i >= 0 && lastIn === ""; i--) {
      if (sent[i]!.from_me === false && sent[i]!.tapback !== true) lastIn = sent[i]!.ts;
    }
    const unread = unreadCounts
      ? unreadCounts[chat] ?? 0
      : sorted.filter((m) => {
        const mark = unreadMark(chat, m, watermark, readMarks, unreadSince);
        if (!mark && m.read !== false && !unreadSince[chat]) return false;
        return isUnread(m, mark, Boolean(unreadSince[chat]));
      }).length;
    const folder = folderFromFlags(sorted.map((m) => m.filtered));
    threads.push({
      chat,
      guid: isGroupChat(chat) ? groups[chat]?.guid ?? "" : "",
      name: isGroupChat(chat) ? groupName(chat, groups[chat], byHandle) : displayName(sorted),
      handle: String(last.handle || chat),
      service: isGroupChat(chat) ? last.service : sendServiceForMessages(sorted, chat),
      last_ts: last.ts,
      ...(activityTs > last.ts ? { activity_ts: activityTs } : {}),
      last_text: messagePreview(last.text, last.attachments?.[0]),
      last_from_me: last.from_me,
      ...(lastIn ? { last_in_ts: lastIn } : {}),
      count: sorted.length,
      unread,
      pinned: false,
      pin_order: null,
      muted: false,
      ...(isGroupChat(chat) ? {
        participants: groupParticipants(groups[chat], byHandle),
        ...(groups[chat]?.speakers ? { speakers: groups[chat]!.speakers } : {}),
      } : {}),
      ...(folder ? { folder } : {}),
    });
  }

  threads.sort(compareThreads);
  return threads;
}

/** Messages keeps pinned conversations ahead of the activity-sorted list. */
export function compareThreads(a: Thread, b: Thread): number {
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
  if (a.pinned && b.pinned) {
    if (a.pin_order !== null && b.pin_order !== null && a.pin_order !== b.pin_order) {
      return a.pin_order - b.pin_order;
    }
    if (a.pin_order !== null && b.pin_order === null) return -1;
    if (a.pin_order === null && b.pin_order !== null) return 1;
  }
  return a.last_ts < b.last_ts ? 1 : a.last_ts > b.last_ts ? -1 : 0;
}

function digest(value: string): string {
  return `sha256:${createHash("sha256").update(value).digest("hex")}`;
}

function normalizeToastKey(value: string): string {
  // "fail:" (selectFailures), "late:" (selectLate), "link:" (selectIncomingLinks) and "code:"
  // (selectCodes) are key namespaces — keep them verbatim or their dedupe
  // rings reset every load.
  return /^(fail:|late:|link:|code:)?sha256:[0-9a-f]{64}$/.test(value) ? value : digest(value);
}

/** Stable opaque key for one message, used to suppress repeat toasts. */
export function toastKey(m: ImsgMessage): string {
  // No text in the fallback identity: Messages can land the row before the
  // decoded body, so the same message polled twice must hash the same.
  const identity = m.id === undefined || m.id === null
    ? `${m.ts}|${chatKey(m)}|${m.handle}`
    : `chat.db:${m.id}`;
  return digest(identity);
}

/** Conversations told to stay quiet (`deny` beside `allow`), whatever `notify=` says. */
export function loadDenylist(path = ALLOWLIST_PATH): string[] {
  try {
    const list = JSON.parse(readFileSync(path, "utf8"))?.deny;
    return Array.isArray(list) ? list.filter((h: unknown) => typeof h === "string") : [];
  } catch {
    return [];
  }
}

/** `notify=all` in bridge.conf (parsed, never sourced). Anything else is the allowlist alone. */
/** Whether a notification says what the message says: `notify_preview=on` on screen only, `keep` in the
 *  desktop's notification center (a file on disk) as well. Off by default. */
export function notifyPreview(path = BRIDGE_CONF): "off" | "on" | "keep" {
  let how: "off" | "on" | "keep" = "off";
  try {
    for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
      const m = /^\s*notify_preview\s*=\s*['"]?([A-Za-z0-9]+)['"]?\s*$/.exec(raw.replace(/#.*$/, ""));
      if (m) how = /^keep$/i.test(m[1]!) ? "keep" : /^(on|yes|true|1)$/i.test(m[1]!) ? "on" : "off";
    }
  } catch { /* no conf: the default */ }
  return how;
}

/** Each toast with the group it was sent to and, when `rows` are given, what the message says. */
export function labelToasts(toasts: Toast[], threads: Pick<Thread, "chat" | "name">[],
                            aliases: Record<string, string>, rows: ImsgMessage[], keep = false): Toast[] {
  return toasts.map((t) => {
    const chat = aliases[t.chat] ?? t.chat;
    const name = isGroupChat(prettyHandle(chat)) ? String(threads.find((x) => x.chat === chat)?.name ?? "").trim() : "";
    const row = rows.find((m) => !m.from_me && toastKey(m) === t.key);
    const preview = row && !extractCode(row.text) ? messagePreview(row.text, row.attachments?.[0]).slice(0, 300) : "";
    return { ...t, ...(name && name !== chat ? { group: name } : {}), ...(preview ? { preview } : {}), ...(preview && keep ? { keep: true as const } : {}) };
  });
}

/** `notify_stay=on`: a notification stays on screen until it is clicked or dismissed. Off by default. */
export function notifyStay(path = BRIDGE_CONF): boolean {
  let stay = false;
  try {
    for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
      const m = /^\s*notify_stay\s*=\s*['"]?([A-Za-z0-9]+)['"]?\s*$/.exec(raw.replace(/#.*$/, ""));
      if (m) stay = /^(on|yes|true|1)$/i.test(m[1]!);
    }
  } catch { /* no conf: the default */ }
  return stay;
}

export function notifyAll(path = BRIDGE_CONF): boolean {
  let all = false;
  try {
    for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
      const m = /^\s*notify\s*=\s*['"]?([A-Za-z0-9]+)['"]?\s*$/.exec(raw.replace(/#.*$/, ""));
      if (m) all = m[1]!.toLowerCase() === "all";
    }
  } catch { /* no conf: the default */ }
  return all;
}

/** Every id of the conversations named: Messages can file one under several (a phone
 *  number and an email, a group's older rows), and a message carries any of them. */
export function wholeConversations(ids: string[], chatAliases: Record<string, string>): string[] {
  const out = new Set<string>();
  for (const id of ids) {
    const canonical = chatAliases[id] ?? id;
    for (const each of [id, canonical, ...aliasesOf(chatAliases, canonical)]) out.add(each);
  }
  return [...out];
}

/** A message's time is when it was SENT, and it can land later. This far behind the newest one seen it is still
 *  news: on macOS 27.3, 3 of 32 photos landed 10 seconds to 6 minutes after their own time (2026-12-26). The
 *  history that Messages in iCloud copies in was 14 hours old and more, and that must not ring. */
export const LATE_ARRIVAL_MS = 10 * 60 * 1000;

/** The highest row number among these messages; undefined when the bridge gives none. */
export function newestRow(msgs: ImsgMessage[]): number | undefined {
  let hi: number | undefined;
  for (const m of msgs) if (typeof m.id === "number" && Number.isSafeInteger(m.id) && (hi === undefined || m.id > hi)) hi = m.id;
  return hi;
}

/**
 * Whether a message arrived since the last poll. Notifications, security codes, the share sheet and the lookup of a
 * new group are all about those and no others.
 *
 * "Later than the newest time seen" is most of the answer and misses two kinds: a message that lands in that very second,
 * after the poll that saw the first one (times are whole seconds), and one that lands after a message sent later than
 * itself. Both showed as unread and nothing had said so. chat.db numbers its rows in the order they
 * arrive and never gives a number twice, so a row above the highest the last poll had is new whatever its time says.
 *
 * The time alone decides, as it always did, without row numbers (an older bridge, a state file from before this) and in
 * the conversation with oneself, where whatever is sent comes back a moment later as a second row of the same second.
 */
export function arrivedSince(watermark: string, seenRow?: number, selfChats: string[] = []): (m: ImsgMessage) => boolean {
  const mark = Date.parse(watermark);
  if (seenRow === undefined || !Number.isFinite(mark)) return (m) => m.ts > watermark;
  const earliest = nowTs(new Date(mark - LATE_ARRIVAL_MS));
  const self = new Set(selfChats);
  return (m) => m.ts > watermark
    || (typeof m.id === "number" && m.id > seenRow && m.ts >= earliest && !self.has(chatKey(m)));
}

/**
 * Pick the messages that earn a desktop notification.
 *
 * Gated four ways, because chat.db is mostly bank alerts and 2FA codes:
 *   1. inbound only, and arrived since the last poll (`arrivedSince`)
 *   2. sender (chat OR handle) is on the allowlist, or `policy.all` (`notify=all`).
 *      The latter leaves out the self-thread and reactions, which nobody asked for
 *      by name. `policy.deny` wins over both, and is about a CONVERSATION: a person
 *      told to be quiet is still heard in a group, as with Messages' Hide Alerts.
 *      `policy.all` is everyone but Spam: Unknown Senders are on a list of their own,
 *      and still heard. Somebody on the allowlist is heard from any list.
 *   3. not already toasted — this is what stops the self-thread echo storm,
 *      where the user's own sent replies come back as from_me=false
 *   4. not the conversation being READ right now. A toast for the thread
 *      already open in front of you is noise, and the badge is suppressed
 *      for it in the same run, so the two would otherwise disagree: nothing
 *      to click, and a notification saying there is.
 *
 * `reading` is the canonical chat being read PLUS its aliases, or empty. The
 * caller decides what "being read" means — BarWidget.activeReadChat() already
 * refuses a thread that is still loading, one whose load failed, and one
 * merely peeked from the sidebar cursor — so an id arriving here has cleared
 * all of that and needs no second opinion.
 */
export function selectToasts(
  msgs: ImsgMessage[],
  watermark: string,
  allow: string[],
  toasted: string[],
  reading: string[] = [],
  policy: { all?: boolean; deny?: string[]; self?: string[]; folder?: (chat: string) => FolderName | undefined } = {},
  seenRow?: number,
): Toast[] {
  if (!watermark) return [];          // never toast the backlog on first run
  const isNew = arrivedSince(watermark, seenRow, policy.self);
  const allowed = new Set(allow);
  const denied = new Set(policy.deny ?? []);
  const self = new Set(policy.self ?? []);
  const seen = new Set(toasted);
  const open = new Set(reading);
  const out: Toast[] = [];

  for (const m of msgs) {
    if (m.from_me) continue;
    if (!isNew(m)) continue;
    // Already read on the iPhone. The badge ignores these (isUnread), so a
    // toast would announce something with nothing behind it to click -- and
    // after a suspend the watermark is hours old, so it is a whole night of
    // them at once on wake (#89). An older bridge omits `read`; undefined
    // keeps the pre-1.9.0 behaviour of trusting the watermark alone.
    if (m.read === true) continue;
    if (open.has(chatKey(m))) continue;
    const chat = chatKey(m);
    if (denied.has(chat) || (!isGroupChat(prettyHandle(chat)) && denied.has(m.handle))) continue;
    if (!allowed.has(chat) && !allowed.has(m.handle)
      && !(policy.all === true && !self.has(chat) && m.tapback !== true && policy.folder?.(chat) !== "spam")) continue;
    const key = toastKey(m);
    if (seen.has(key)) continue;
    seen.add(key);
    // Both notify-send's argument list and the notification daemon's
    // history can outlive the popup. Keep previews inside Blip.
    out.push({ chat: chatKey(m), name: m.name ?? m.handle, text: "New message", ts: m.ts, key });
  }
  return out;
}

/** One mute entry against one message: an exact handle/chat id, or a phrase
 *  (two characters or more) anywhere in the text, case-insensitively. */
export function matchesMute(m: ImsgMessage, mute: string[]): boolean {
  if (mute.length === 0) return false;
  const chat = chatKey(m);
  const text = String(m.text ?? "").toLowerCase();
  for (const entry of mute) {
    if (entry === chat || entry === m.handle) return true;
    if (entry.length >= 2 && text !== "" && text.includes(entry.toLowerCase())) return true;
  }
  return false;
}

/**
 * Conversations the mute list silences — matched on INBOUND messages only, so
 * quoting "ActBlue" to a friend never mutes the friend.
 *
 * One match mutes the whole chat, not the single message: a fundraising blast
 * carries its opt-out footer on some messages and not others, and half a
 * conversation left in the sidebar is worse than none.
 */
export function mutedChats(msgs: ImsgMessage[], mute: string[]): string[] {
  if (mute.length === 0) return [];
  const out = new Set<string>();
  for (const m of msgs) if (!m.from_me && matchesMute(m, mute)) out.add(chatKey(m));
  return [...out];
}

/**
 * Muted once, muted until the list changes. A phrase mute is only visible on a
 * row, and the row may have left the preview window (or sit in a catch-up fetch
 * that does not repeat), so what was found muted is remembered across polls,
 * under the fingerprint of the list that decided it. Without this the Mac's
 * unread snapshot, which knows no phrases, badged a muted blast whenever its
 * rows were out of view and the next catch-up cleared it again.
 */
export function resolveMuted(
  msgs: ImsgMessage[],
  mute: string[],
  prev: Pick<BlipState, "mutedChats" | "muteKey">,
): { muted: string[]; muteKey: string } {
  const muteKey = mute.length === 0 ? "" : digest(JSON.stringify(mute));
  const known = muteKey !== "" && prev.muteKey === muteKey ? (prev.mutedChats ?? []) : [];
  return { muted: [...new Set([...mutedChats(msgs, mute), ...known])], muteKey };
}

/** Drop muted conversations before anything is counted. Filtering here rather
 *  than in the QML is the point: a muted blast never reaches the unread
 *  ledger, the thread list, or a toast, so it cannot badge the bar either. */
export function dropMuted(msgs: ImsgMessage[], muted: string[]): ImsgMessage[] {
  if (muted.length === 0) return msgs;
  const gone = new Set(muted);
  return msgs.filter((m) => !gone.has(chatKey(m)));
}

/** True when a non-group chat id (or its folded canonical alias) is in Blip's
 *  local blocklist (~/.config/blip/blocklist.json). Groups are never hidden by
 *  an individual block. */
export function isBlockedChatId(
  chat: string,
  blocked: Set<string>,
  aliases: Record<string, string> = {},
): boolean {
  if (blocked.size === 0 || !chat || isGroupIdentifier(chat)) return false;
  if (isBlockedHandle(chat, blocked)) return true;
  const canon = aliases[chat];
  if (canon && !isGroupIdentifier(canon) && isBlockedHandle(canon, blocked)) return true;
  for (const [alias, target] of Object.entries(aliases)) {
    if (target === chat && !isGroupIdentifier(alias) && isBlockedHandle(alias, blocked)) return true;
  }
  return false;
}

/** Drop messages belonging to locally blocked 1:1 conversations before unread
 *  counts, thread lists, toasts, links, OTPs, or failure toasts are computed. */
export function dropBlockedMessages(
  msgs: ImsgMessage[],
  blocked: Set<string>,
  aliases: Record<string, string> = {},
): ImsgMessage[] {
  if (blocked.size === 0) return msgs;
  return msgs.filter((m) => {
    const c = chatKey(m);
    if (isGroupIdentifier(c)) return true;
    return !isBlockedChatId(c, blocked, aliases) && !isBlockedHandle(m.handle, blocked);
  });
}

/** Drop locally blocked 1:1 conversations from `imsg chats` rows (checking the
 *  canonical id and every folded alias). Group chats stay visible. */
export function dropBlockedChats(chats: ChatInfo[] | null, blocked: Set<string>): ChatInfo[] | null {
  if (chats === null || blocked.size === 0) return chats;
  return chats.filter((c) => {
    if (c.is_group || isGroupIdentifier(c.id)) return true;
    return ![c.id, ...c.aliases].some((id) => isBlockedHandle(id, blocked));
  });
}

/**
 * The same cut on `imsg chats` rows. A deep run completes the sidebar from the
 * chat list, which reaches back further than the message window — without
 * this, a blast last seen a month ago would reappear the moment the panel
 * opened. Rows are matched on their id, their aliases, and their last preview
 * text, which is the only body a chat row carries.
 */
export function dropMutedChats(chats: ChatInfo[] | null, mute: string[], muted: string[]): ChatInfo[] | null {
  if (chats === null || (mute.length === 0 && muted.length === 0)) return chats;
  const gone = new Set(muted);
  const phrases = mute.filter((e) => e.length >= 2).map((e) => e.toLowerCase());
  return chats.filter((c) => {
    const ids = [c.id, ...c.aliases];
    if (ids.some((id) => gone.has(id) || mute.includes(id))) return false;
    if (c.last_from_me) return true;   // your own reply is not the blast
    const text = c.last_text.toLowerCase();
    return text === "" || !phrases.some((p) => text.includes(p));
  });
}

/** Chat ids the unread ledger may still name: the current window, plus every
 *  conversation `imsg chats` still lists. hide_spam / mute omit a chat from
 *  that list; a missing chats fetch leaves only the window. */
export function visibleLedgerChats(msgs: ImsgMessage[], chats: ChatInfo[] | null): Set<string> {
  const ids = new Set<string>();
  for (const m of msgs) {
    const c = chatKey(m);
    if (c) ids.add(c);
  }
  if (chats) {
    for (const c of chats) {
      ids.add(c.id);
      for (const a of c.aliases) ids.add(a);
    }
  }
  return ids;
}

/** Astra B#3: a capped window must not zero an unread it never saw. Only
 *  restore chats that are still visible — otherwise Spam we hid in SQL
 *  pins catch-up (oldestUnread never appears) and keeps the bar badge. */
export function keepCappedUnread(
  exactCounts: Record<string, number>,
  exactOldest: Record<string, string>,
  priorCounts: Record<string, number>,
  priorOldest: Record<string, string>,
  inWindow: Set<string>,
  visible: Set<string>,
): { counts: Record<string, number>; oldest: Record<string, string> } {
  const counts = { ...exactCounts };
  const oldest = { ...exactOldest };
  for (const [c, n] of Object.entries(priorCounts)) {
    if (n > 0 && !inWindow.has(c) && !(c in counts) && visible.has(c)) {
      counts[c] = n;
      if (priorOldest[c]) oldest[c] = priorOldest[c]!;
    }
  }
  return { counts, oldest };
}


/** First http(s) URL in a message, or "". Trailing punctuation that a person
 *  would read as sentence-end is trimmed; a URL inside the text is fine. */
export function firstUrl(text: string | null | undefined): string {
  const m = /https?:\/\/[^\s<>"']+/i.exec(String(text ?? ""));
  if (!m) return "";
  return m[0].replace(/[.,;:!?)\]}'"]+$/, "");
}

/** Every http(s) URL in a text, in order, trailing punctuation dropped like firstUrl(). */
export function allUrls(text: string | null | undefined): string[] {
  const out: string[] = [];
  for (const m of String(text ?? "").matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    const u = m[0].replace(/[.,;:!?)\]}'"]+$/, "");
    if (u && !out.includes(u)) out.push(u);
  }
  return out;
}

export interface IncomingLink {
  chat: string;
  /** The first link, `urls[0]`. */
  url: string;
  /** Every link of the message, first included: the share sheet steps through them. */
  urls: string[];
  ts: string;
  key: string;
}

/**
 * Links that JUST arrived — Blip opens the share sheet on them (Fred, 2.3.0).
 *
 * Same gate as a toast, deliberately: inbound only, arrived since the last
 * poll (never the first-run backlog), never the self-thread, and each
 * message fires exactly once through the persisted `link:` ring. A batch
 * after sleep returns in order and the caller shows only the newest — the
 * ring still records every key, so yesterday's links never pop tomorrow.
 */
export function selectIncomingLinks(
  msgs: ImsgMessage[],
  watermark: string,
  toasted: string[],
  selfChats: string[] = [],
  seenRow?: number,
): IncomingLink[] {
  if (!watermark) return [];
  const isNew = arrivedSince(watermark, seenRow, selfChats);
  const seen = new Set(toasted);
  const self = new Set(selfChats);
  const out: IncomingLink[] = [];
  for (const m of msgs) {
    if (m.from_me) continue;
    if (!isNew(m)) continue;
    // Read on the iPhone already (see selectToasts, #89): after a suspend the
    // watermark is hours old, and a read link must not open the share sheet on wake.
    if (m.read === true) continue;
    const chat = chatKey(m);
    if (self.has(chat)) continue;
    const urls = allUrls(m.text);
    if (urls.length === 0) continue;
    const url = urls[0]!;
    const key = "link:" + toastKey(m);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ chat, url, urls, ts: m.ts, key });
  }
  return out.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
}

// ------------------------------------------------------ security codes

export interface SecurityCode {
  chat: string;
  name: string;
  /** Digits only (a "123 456" or "123-456" code is normalised). */
  code: string;
  /** Origin-bound form (`@example.com #123456`): the site the code is for. */
  domain: string;
  ts: string;
  key: string;
}

/** Words a sender puts next to a one-time code. Deliberately broad: the
 *  token rules below do the narrowing. */
const CODE_TRIGGER = /(code|passcode|\bpin\b|\botp\b|one[- ]?time|verif|security|authenticat|\b2fa\b|two[- ]factor|token|confirm|\blog ?in\b|sign[- ]?in|access)/gi;
/** 4–8 digits, or two groups of three. Not part of a longer number, not money
 *  (a "$" before, a "%" or ".digit" after), not the tail of a phone number. */
const CODE_TOKEN = /(?<![\d$€£#(+.-])(?<!\d[-.])\b(\d{3}[ -]\d{3}|\d{4,8})\b(?![\d%])(?!\.\d)(?!-\d)/g;
/** WebOTP / "origin-bound" line: `@example.com #123456` (may follow other text). */
const CODE_BOUND = /(?:^|\s)@([a-z0-9-]+(?:\.[a-z0-9-]+)+)\s+#([a-z0-9-]{4,12})\b/i;
/** Google's "G-123456". */
const CODE_GOOGLE = /\bG-(\d{6,8})\b/;
/** A number the sender LABELLED as something else, right before the token:
 *  "for card 1234", "account ending 4821", "ref 20260904". Nearest-trigger
 *  otherwise picked the card digits in "Your security code for card 1234 is
 *  987654" — and typecode would have typed them (Astra #13). */
const CODE_LABELLED = /\b(?:card|account|acct|ending(?:\s+in)?|last|ref(?:erence)?|order|ticket|invoice|case|no\.?|number|#)\s*[:#]?\s*$/i;

/**
 * The one-time code in a message, or null. macOS's rule, roughly: a trigger
 * word and a digit token near it. Heuristic by design — a false positive is
 * a toast nobody clicks; a false negative is a code you read yourself.
 */
export function extractCode(text: string | null | undefined): { code: string; domain: string } | null {
  const raw = String(text ?? "");
  if (raw === "") return null;
  const bound = CODE_BOUND.exec(raw);
  if (bound) return { code: bound[2]!, domain: bound[1]!.toLowerCase() };
  // digits inside a URL are never the code
  const t = raw.replace(/https?:\/\/\S+/gi, " ");
  const google = CODE_GOOGLE.exec(t);
  if (google) return { code: google[1]!, domain: "" };
  const triggers: number[] = [];
  for (const m of t.matchAll(CODE_TRIGGER)) triggers.push(m.index ?? 0);
  if (triggers.length === 0) return null;
  let best: { code: string; dist: number } | null = null;
  for (const m of t.matchAll(CODE_TOKEN)) {
    const at = m.index ?? 0;
    if (CODE_LABELLED.test(t.slice(Math.max(0, at - 24), at))) continue;
    const code = m[1]!.replace(/[ -]/g, "");
    const dist = Math.min(...triggers.map((i) => Math.abs(i - at)));
    // nearest trigger wins; on a tie the longer token (6 beats 4)
    if (!best || dist < best.dist || (dist === best.dist && code.length > best.code.length)) best = { code, dist };
  }
  return best ? { code: best.code, domain: "" } : null;
}

/** An alphanumeric sender ID ("msverify", "Google", "HSBC") is a SENDER, not a
 *  group. isGroupChat() calls it a group on purpose — it is a catch-all so an
 *  unknown shape can never become a DM TARGET — and that is the right answer for
 *  sending, but it dropped every 2FA text outside the US (#143). A group's chat
 *  id is opaque and never equals the speaker's handle; for a sender the chat IS
 *  the handle. Only the code gate asks this: sending, avatars and read marks keep
 *  the safe direction. */
function isSenderIdChat(m: ImsgMessage, chat: string): boolean {
  return chat !== "" && m.handle === chat && !/^[0-9a-f]{32}$/i.test(chat) && !/^chat[0-9]+$/i.test(chat);
}

/**
 * Codes that JUST arrived. Same gate as links: inbound, arrived since the
 * last poll, never the self-thread, once per message through the
 * persisted `code:` ring. Never a group — nobody's 2FA arrives in one, and a
 * friend quoting a code must not be typed into your login form.
 */
/** A code is offered for five minutes, so a message older than that is not offered
 *  at all: after a suspend the watermark is hours old, and BarWidget starts the
 *  five-minute timer when the poll lands, not when the code was sent. */
export const CODE_MAX_AGE_MS = 5 * 60 * 1000;

export function selectCodes(
  msgs: ImsgMessage[],
  watermark: string,
  toasted: string[],
  selfChats: string[] = [],
  now: number = Date.now(),
  seenRow?: number,
): SecurityCode[] {
  if (!watermark) return [];
  const isNew = arrivedSince(watermark, seenRow, selfChats);
  const seen = new Set(toasted);
  const self = new Set(selfChats);
  const out: SecurityCode[] = [];
  let offered = "";                   // the newest code an earlier poll had
  for (const m of msgs) {
    if (m.from_me || m.tapback === true) continue;
    const sent = Date.parse(m.ts);
    if (Number.isFinite(sent) && now - sent > CODE_MAX_AGE_MS) continue;
    const chat = chatKey(m);
    if (self.has(chat) || (isGroupChat(chat) && !isSenderIdChat(m, chat))) continue;
    const found = extractCode(m.text);
    if (!found) continue;
    if (!isNew(m)) { if (m.ts > offered) offered = m.ts; continue; }
    const key = "code:" + toastKey(m);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ chat, name: m.name ?? m.handle, code: found.code, domain: found.domain, ts: m.ts, key });
  }
  // One code is held at a time. A code that lands late must not take the place of one sent after it.
  return out.filter((c) => c.ts >= offered).sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
}

// ------------------------------------------------- pushing reads to the Mac

export const BRIDGE_CONF = `${HOME}/.config/blip/bridge.conf`;
/** off = never tell the Mac · all = only the explicit mark-all-read gesture
 *  · thread = also each conversation you open. */
export type PushRead = "off" | "all" | "thread";

/**
 * `push_read=` in bridge.conf (parsed, never sourced).
 *
 * Default `all`, and the reason is focus. `imsg-read --all` clicks Messages'
 * "Mark All as Read" without raising a window or changing the selection —
 * measured: the frontmost app on the Mac does not change. Aiming the menu at
 * ONE conversation means opening it, and opening it pulls Messages to the
 * front of whatever the Mac is doing. So per-thread pushing is opt-in.
 */
export function pushReadPolicy(path = BRIDGE_CONF): PushRead {
  let policy: PushRead = "all";
  try {
    for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
      const line = raw.replace(/#.*$/, "");
      const m = /^\s*push_read\s*=\s*['"]?([A-Za-z0-9]+)['"]?\s*$/.exec(line);
      if (!m) continue;
      const v = m[1]!.toLowerCase();
      if (v === "off" || v === "no" || v === "false" || v === "0") policy = "off";
      else if (v === "thread" || v === "chat") policy = "thread";
      else policy = "all";
    }
  } catch { /* no conf: the default */ }
  return policy;
}

/** What to hand `imsg-read`, or null when this run should tell the Mac nothing. */
export function pushReadArgs(
  policy: PushRead,
  opts: { markRead: boolean; readChat: string; clearedUnread?: boolean },
): string[] | null {
  if (policy === "off") return null;
  if (opts.markRead) return ["--all"];
  if (policy !== "thread") return null;
  // Only when this run turned unread into read. A poll that cleared nothing
  // has nothing to tell the Mac, and telling it anyway opens the conversation
  // there — once per poll for as long as the thread stays open.
  if (opts.clearedUnread === false) return null;
  const chat = String(opts.readChat || "");
  // The Mac resolves group identifiers through Messages' groupid deep link.
  // Never substitute the last speaker's handle for a group.
  if (chat.length > 254 || (!/^\+?[0-9]{3,15}$/.test(chat)
      && !/^[^@\s\x00-\x1f\x7f]+@[^@\s\x00-\x1f\x7f]+$/.test(chat)
      && !/^(?:chat[0-9]{1,40}|[a-fA-F0-9]{32})$/.test(chat))) return null;
  return ["--chat", chat];
}

/** Explicit "mark as unread" always tells the Mac (unless push_read=off), for
 *  every conversation the Mac can select: a phone number, an email, or a
 *  group's own id (`canPushChat`, the rule a read push already used). A group
 *  was refused here until 2026-12-16; never its last speaker's handle. */
export function pushUnreadArgs(chat: string): string[] | null {
  const id = prettyHandle(String(chat || ""));
  if (!canPushChat(id)) return null;
  return ["--unread", id];
}

/** Wait for Messages to mark the chat unread. Detached push hid Accessibility
 *  failures while Blip showed a local dot. */
export function markUnreadOnMac(chat: string, home = HOME, runner = spawnSync): { ok: boolean; error: string } {
  const args = pushUnreadArgs(chat);
  if (!args) return { ok: false, error: "this conversation cannot be marked unread on the Mac" };
  try {
    const r = runner(shimPath("imsg-read", home), args, { encoding: "utf8", timeout: 60000 });
    if ((r.status ?? 1) === 0) return { ok: true, error: "" };
    const msg = String(r.stderr || r.stdout || "unread push failed").trim().split("\n").pop() || "unread push failed";
    return { ok: false, error: msg.slice(0, 240) };
  } catch (e) {
    return { ok: false, error: String(e).slice(0, 240) };
  }
}

/** A chat id Messages can open for a read push: a DM, or a groupid deep link. */
export function canPushChat(chat: string): boolean {
  const id = String(chat || "");
  return /^\+?[0-9]{3,15}$/.test(id)
    || /^[^@\s\x00-\x1f\x7f]+@[^@\s\x00-\x1f\x7f]+$/.test(id)
    || /^(?:chat[0-9]{1,40}|[a-fA-F0-9]{32})$/.test(id);
}

/** canPushChat, less the conversations the Mac's snapshot says it cannot select:
 *  Messages keeps them in its Spam list, where `imessage:open` selects nothing, so a
 *  per-chat read push for one failed every two minutes for good (2026-12-21, a short
 *  code filed as Spam: 43 retries and a red banner). They keep a local read mark
 *  and the bounded bulk marker instead, exactly as a service id does. */
export function macCanSelect(chat: string, unselectable: ReadonlySet<string>): boolean {
  return canPushChat(chat) && !unselectable.has(chat);
}

/** Every id the snapshot marked `spam`, aliases included. */
export function spamChatIds(snapshot: ReadSnapshot): string[] {
  const out: string[] = [];
  for (const [chat, row] of Object.entries(snapshot)) {
    if (row.spam === true) out.push(chat, ...(row.aliases ?? []));
  }
  return out.slice(0, 4000);
}

const CONVERSATION_ACTS: Record<string, string> = {
  pin: "--pin", unpin: "--unpin", mute: "--mute", unmute: "--unmute",
  read: "--chat", unread: "--unread", block: "--block", known: "--known", notspam: "--not-spam",
};

/** Pin / mute / read / unread / block / Mark as Known / Not Spam through Messages itself, for a conversation the
 *  Mac can select by its own id: a direct message or a group. Block is a person's, so a DM's only. */
export function conversationAct(act: string, chat: string, home = HOME, runner = spawnSync): { ok: boolean; error: string } {
  const flag = CONVERSATION_ACTS[act];
  if (!flag) return { ok: false, error: "unknown action" };
  const target = prettyHandle(chat);
  if (!canPushChat(target)) return { ok: false, error: "this conversation cannot use this action from here" };
  if (act === "block" && isGroupChat(target)) return { ok: false, error: "a group cannot be blocked" };
  try {
    const r = runner(shimPath("imsg-read", home), [flag, target], { encoding: "utf8", timeout: 60000 });
    if ((r.status ?? 1) === 0) return { ok: true, error: "" };
    const msg = String(r.stderr || r.stdout || "action failed").trim().split("\n").pop() || "action failed";
    return { ok: false, error: msg.slice(0, 240) };
  } catch (e) {
    return { ok: false, error: String(e).slice(0, 240) };
  }
}

/**
 * Tell the Mac, without making the caller wait. The click costs a second or
 * two of AppleScript; a poll must not stall behind it, and a failure must
 * never turn into a failed refresh — the local marks have already moved.
 */
export function pushRead(args: string[] | null, home = HOME): void {
  if (!args) return;
  try {
    // "--chat X" goes to whichever source owns X; "--all" names no conversation.
    const bridge = bridgeFor(args[0] === "--chat" ? String(args[1] || "") : "", "imsg-read", home);
    const child = spawn("sh", pushReadCommand(bridge.cmd, [...bridge.args, ...args], pushReadLogPath(home)),
      { detached: true, stdio: "ignore" });
    child.unref();
  } catch { /* no shim, no Mac, no matter */ }
}

/** Where a push's outcome is recorded. Timestamps, args and imsg-read's own
 *  status line only — no message content ever reaches this file. */
export function pushReadLogPath(home = HOME): string {
  return `${home}/.local/state/blip/push-read.log`;
}

/**
 * The detached push wrapped so its OUTCOME survives it. The collector exits
 * before imsg-read finishes and cannot collect the exit code itself; without
 * this a push that fails (Accessibility revoked, Messages without a window,
 * the Mac asleep) is indistinguishable from one that worked — the local marks
 * cleared, the phone kept its badge, and nothing anywhere said why. Found
 * 2026-09-04: one unread cleared in Blip, still unread on Apple's side, no
 * evidence in either direction. Keeps the last ~100 lines, 0600.
 */
export function pushReadCommand(bin: string, args: string[], log: string): string[] {
  const script = [
    'umask 077',
    'log="$1"; bin="$2"; shift 2',
    'out=$("$bin" "$@" 2>&1); rc=$?',
    'printf "%s %s exit=%s %s\\n" "$(date +%FT%T)" "$*" "$rc" "${out:0:200}" >> "$log"',
    '[ "$(wc -c < "$log")" -gt 65536 ] && { tail -n 100 "$log" > "$log.tmp" && mv "$log.tmp" "$log"; }',
    'exit $rc',
  ].join('; ');
  return ["-c", script, "sh", log, bin, ...args];
}

/** How far back a delivery failure is still worth interrupting for. */
export const FAILURE_TOAST_WINDOW_MS = 15 * 60 * 1000;
/** For the Mac to send a refused iMessage again as a text, before anybody is told that it failed. */
const REFUSED_GRACE_MS = 30 * 1000;

/**
 * Your own recent messages that Messages could not deliver. AppleScript
 * reports success for sends that die later; chat.db's `error` is the only
 * truth. Not allowlist-gated — it is YOUR message. Deduped through the same
 * opaque-key ring as toasts, so a failure interrupts exactly once.
 */
export function selectFailures(
  msgs: ImsgMessage[],
  toasted: string[],
  now = nowTs(),
): Toast[] {
  const seen = new Set(toasted);
  const out: Toast[] = [];
  const cutoff = nowTs(new Date(Date.parse(now) - FAILURE_TOAST_WINDOW_MS));
  const settled = nowTs(new Date(Date.parse(now) - REFUSED_GRACE_MS));
  for (const m of foldResent(msgs)) {
    // A read receipt clears a relayed SMS (`sendFailed`), but these rows come
    // from a plain `recent` fetch, which carries no `read_at`. So this toast
    // still fires for an SMS the iPhone delivered anyway.
    if (!sendFailed(m)) continue;
    if (m.ts < cutoff || (refusedByImessage(m) && m.ts > settled)) continue;
    const key = "fail:" + toastKey(m);
    if (seen.has(key)) continue;
    seen.add(key);
    const failureCode = Number.isSafeInteger(m.error) ? m.error : undefined;
    out.push({ chat: chatKey(m), name: m.name ?? m.handle ?? chatKey(m), failureCode,
               text: failureCode === undefined ? "Not delivered" : `Not delivered (error ${failureCode})`, ts: m.ts, key });
  }
  return out;
}

/** After an hour without a receipt "Not Delivered Yet" is a notification as well as a line in the conversation. Nearly all have
 *  arrived by then (153 of 154 on one Mac). After a day it is no news. */
const TELL_AFTER_MS = 3_600_000, TELL_UNTIL_MS = 86_400_000;

/**
 * Your own messages that have yet to arrive after an hour. One notification for all that wait in a conversation, and a key
 * for each of them, so that another one sent there brings no second notification while the first still waits. The caller
 * puts these keys at the END of `toasted` each time: it holds 200, and a busy day would push out one that still waits.
 */
export function selectLate(msgs: ImsgMessage[], toasted: string[], now = nowTs()): { notices: Toast[]; keys: string[] } {
  const at = Date.parse(now);
  const late = foldResent(msgs).filter((m) => isLate(m, at, TELL_AFTER_MS) && !isLate(m, at, TELL_UNTIL_MS));
  const keyOf = (m: ImsgMessage) => "late:" + toastKey(m);
  const told = new Set(late.filter((m) => toasted.includes(keyOf(m))).map(chatKey));
  const notices: Toast[] = [];
  for (const m of late) {
    const chat = chatKey(m);
    if (told.has(chat)) continue;
    told.add(chat);
    notices.push({ chat, name: m.name ?? m.handle ?? chat, late: true, text: "Not delivered yet", ts: m.ts, key: keyOf(m) });
  }
  return { notices, keys: late.map(keyOf) };
}

export function maxTs(msgs: ImsgMessage[], fallback: string): string {
  let hi = fallback;
  for (const m of msgs) if (m.scheduled !== true && m.ts > hi) hi = m.ts;
  return hi;
}

export function minTs(msgs: ImsgMessage[], fallback: string): string {
  let low = fallback;
  for (const m of msgs) if (!low || m.ts < low) low = m.ts;
  return low;
}

// ---------------------------------------------------------------- transport

export interface FetchResult {
  ok: boolean;
  online: boolean;
  error: string;
  msgs: ImsgMessage[];
  /** Rows the bridge returned BEFORE hasIdentity filtering. Pagination must
   *  count these: one dropped orphan in a full page otherwise reads as
   *  "the bridge ran out", and catch-up stops short of older unread. */
  fetchedCount: number;
  /** True when catch-up hit CATCHUP_MAX_ROWS before reaching the cutoff: the
   *  window does NOT cover every outstanding unread (Astra B#3). */
  capped?: boolean;
}

/**
 * Call the imsg shim. Offline is exit 69 (our guard shim) or 255 (a bare ssh
 * failure through claude-on-mac's remote shim, which has no guard of its own).
 */
/**
 * Turn the bridge's failure output into the ONE sentence that fixes it. A
 * dim icon is not a diagnosis: a stranger's first hour dies on "Full Disk
 * Access" or a missing Automation grant, and both have exact remedies.
 */
export function explainBridgeError(status: number | null, stderr: string): string {
  const s = (stderr || "").toLowerCase();
  if (status === 78 || s.includes("no mac configured")) {
    return "Blip is not set up yet — run scripts/blip-setup <your-mac>";
  }
  if (s.includes("timed out opening chat.db") || s.includes("timed out stating chat.db")) {
    return "Mac is awake, but chat.db timed out — check for an unanswered macOS permission prompt on the Mac";
  }
  if (s.includes("unable to open database") || s.includes("authorization denied") ||
      s.includes("operation not permitted") || s.includes("chat.db not found")) {
    return "The Mac denies chat.db: grant Full Disk Access to /usr/libexec/sshd-keygen-wrapper "
         + "(System Settings → Privacy & Security), then reconnect";
  }
  if (s.includes("-1743") || s.includes("not authorized to send apple events") || s.includes("not permitted to")) {
    return "Messages automation not granted: click Allow on the Mac (System Settings → Privacy & Security → "
         + "Automation → sshd-keygen-wrapper → Messages)";
  }
  if (s.includes("python") && (s.includes("no such file") || s.includes("not found"))) {
    return "Mac tools missing: re-run scripts/blip-setup (installs ~/.blip/bin on the Mac)";
  }
  if (s.includes("permission denied (publickey") || s.includes("host key verification failed")) {
    return "ssh to the Mac needs key auth: ssh-copy-id <your-mac>, then re-run blip-setup";
  }
  const lines = (stderr || "").trim().split("\n").map((l) => l.trim()).filter(Boolean);
  // Python puts the actual error LAST; "Traceback (most recent call last):" is never the reason.
  const last = lines.length ? lines[lines.length - 1] : "";
  return last || `imsg exit ${status}`;
}

// ------------------------------------------------- the accelerator channel

/**
 * Where blip-bridged listens: $XDG_RUNTIME_DIR/blip/bridge.sock, or
 * /tmp/blip-<uid>/blip/bridge.sock without one — the daemon's own rule.
 * Null when there is no uid to own it.
 */
export function bridgeSocketPath(
  env: Record<string, string | undefined> = process.env,
  uid: number | null = typeof process.getuid === "function" ? process.getuid() : null,
): string | null {
  if (uid === null) return null;
  const base = env.XDG_RUNTIME_DIR || `/tmp/blip-${uid}`;
  if (!base.startsWith("/")) return null;
  return join(base, "blip", "bridge.sock");
}

/** A real directory (not a symlink) owned by `uid`, no group/other bits. */
function privateDir(path: string, uid: number): boolean {
  const st = lstatSync(path);
  return st.isDirectory() && !st.isSymbolicLink() && st.uid === uid && (st.mode & 0o077) === 0;
}

/**
 * The socket path, only when every level of it is provably ours: the base
 * directory and `blip/` are real directories owned by this uid with no
 * group/other bits, and the socket is a socket owned by this uid with none
 * either. Anything else is null — the fast path is skipped, never trusted.
 *
 * `/tmp/blip-<uid>` is a name any local user can create first. Checking only
 * that the socket EXISTS would hand that user every request (search terms
 * ride stdin) and let them answer with fabricated JSON. blip-bridged refuses
 * the same layouts on its side and answers only peers with its own uid.
 */
export function trustedBridgeSocket(
  env: Record<string, string | undefined> = process.env,
  uid: number | null = typeof process.getuid === "function" ? process.getuid() : null,
): string | null {
  const sock = bridgeSocketPath(env, uid);
  if (sock === null || uid === null) return null;
  try {
    const dir = dirname(sock);
    if (!privateDir(dirname(dir), uid) || !privateDir(dir, uid)) return null;
    const st = lstatSync(sock);
    if (!st.isSocket() || st.uid !== uid || (st.mode & 0o077) !== 0) return null;
    return sock;
  } catch {
    return null;
  }
}

/**
 * One reply frame from blip-bridged, or null for "take the one-shot path":
 * no newline, an unparsable header, a short body, or the daemon's own
 * `fallback` frame (busy, a deadline, a dead channel). A fallback body is the
 * daemon's reason, never command output, so it is never handed to a caller.
 */
export function parseBridgeFrame(buf: Buffer): { status: number; stdout: string; stderr: string } | null {
  const nl = buf.indexOf(0x0a);
  if (nl < 0 || nl > 65536) return null;
  const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let meta: { status?: unknown; len?: unknown; fallback?: unknown };
  try { meta = JSON.parse(utf8.decode(buf.subarray(0, nl))); } catch { return null; }
  if (!meta || typeof meta !== "object" || meta.fallback === true) return null;
  if (typeof meta.status !== "number" || !Number.isInteger(meta.status) || meta.status < 0 || meta.status > 255) return null;
  const body = buf.subarray(nl + 1);
  // Exactly one response per socket. A short or overlong frame means the
  // channel desynchronised. A malformed UTF-8 sequence is not a message.
  if (body.length !== meta.len || body.length > (256 << 20)) return null;
  let out: string;
  try { out = utf8.decode(body); } catch { return null; }
  return meta.status === 0
    ? { status: 0, stdout: out, stderr: "" }
    : { status: meta.status, stdout: "", stderr: out };
}

/**
 * Run one bridge command, over the persistent channel when there is one.
 *
 * A one-shot `~/bin/imsg` call pays ~90 ms of pure startup before it reads a
 * row — ssh, blip-dispatch's Python, imsg's own, and opening a 218 MB
 * chat.db — while the query underneath takes about a millisecond. blip-bridged
 * holds `imsg serve` channels open so that toll is paid once; `recent 150`
 * measured 100 ms one-shot against 13 ms here.
 *
 * It is an ACCELERATOR, never a dependency. No socket, no socat, a daemon
 * that died mid-request, a frame that does not parse — anything at all — and
 * this falls through to the ordinary one-shot path, which is still the only
 * thing that has to work. That is also what keeps the tests honest: they
 * inject their own `runner`, and a caller with a custom runner never touches
 * the socket, so every existing test still exercises the real argv.
 */
export function bridgeRun(
  argv: string[],
  runner: typeof spawnSync = spawnSync,
  opts: { input?: string; timeout?: number; maxBuffer?: number } = {},
  chat = "",
): { status: number | null; stdout: string; stderr: string; error?: Error } {
  const timeout = opts.timeout ?? 15000;
  const maxBuffer = opts.maxBuffer ?? 64 * 1024 * 1024;
  // Routed like every other spawn (source-id.ts). The channel speaks only for
  // the stock iMessage shim: a conversation another source owns never rides it.
  const bridge = bridgeFor(chat, "imsg");
  if (runner === spawnSync && bridge.args.length === 0 && bridge.cmd === shimPath("imsg")) {
    const fast = viaBridgeSocket(argv, opts.input, timeout, maxBuffer);
    if (fast) return fast;
  }
  const res = runner(bridge.cmd, [...bridge.args, ...argv], {
    encoding: "utf8", timeout, maxBuffer,
    ...(opts.input === undefined ? {} : { input: opts.input }),
  });
  return {
    status: res.status,
    stdout: (res.stdout ?? "") as string,
    stderr: (res.stderr ?? "") as string,
    ...(res.error ? { error: res.error as Error } : {}),
  };
}

/** One request over the unix socket, or null to mean "use the slow path". */
function viaBridgeSocket(
  argv: string[],
  input: string | undefined,
  timeout: number,
  maxBuffer: number,
): { status: number | null; stdout: string; stderr: string } | null {
  try {
    const sock = trustedBridgeSocket();
    if (sock === null) return null;
    const req = JSON.stringify(input === undefined ? { argv } : { argv, stdin: input });
    // socat, not a bun/python client: spawning either costs 7-11 ms, which is
    // most of what the channel just saved. A plain spawn is ~1 ms.
    // No `encoding`: the default hands back Buffers, and the frame counts
    // BYTES. Passing "buffer" throws ERR_UNKNOWN_ENCODING in Bun, the catch
    // below swallowed it, and the fast path silently never ran — every call
    // quietly took the slow one and the whole channel looked like a no-op.
    const res = spawnSync("socat", ["-t", String(Math.ceil(timeout / 1000)), "-", `UNIX-CONNECT:${sock}`], {
      input: req + "\n", timeout, maxBuffer,
    });
    if (res.error || res.status !== 0 || !res.stdout) return null;
    return parseBridgeFrame(res.stdout as Buffer);
  } catch {
    return null;
  }
}

export function fetchMessages(limit: number, runner = spawnSync): FetchResult {
  const res = bridgeRun(["--json", "recent", String(limit)], runner);

  if (res.error) {
    // spawn itself failed: the imsg shim missing (run blip-setup) or not executable
    return { ok: false, online: false, error: `cannot run ${shimPath("imsg")}: ${(res.error as Error).message}`, msgs: [], fetchedCount: 0 };
  }
  if (res.status === null) {
    // killed by our timeout — a Mac asleep behind a live ControlMaster looks exactly like this
    return { ok: false, online: false, error: "imsg timed out (Mac asleep?)", msgs: [], fetchedCount: 0 };
  }
  const rawStderr = (res.stderr || "").toString();
  if (res.status === 255 || (res.status === 69 && !/timed out (?:opening|stating) chat\.db/i.test(rawStderr))) {
    return { ok: false, online: false, error: "Mac unreachable", msgs: [], fetchedCount: 0 };
  }
  if (res.status !== 0) {
    const err = explainBridgeError(res.status, rawStderr);
    return { ok: false, online: true, error: err, msgs: [], fetchedCount: 0 };
  }
  try {
    const parsed = JSON.parse(res.stdout as string);
    if (!Array.isArray(parsed)) throw new Error("not an array");
    // Normalise stamps HERE, the one door messages come through, so nothing
    // downstream has to know which bridge version produced them.
    const msgs = (parsed as ImsgMessage[]).filter(hasIdentity).map(normalizeMsgStamps);
    return { ok: true, online: true, error: "", msgs, fetchedCount: parsed.length };
  } catch (e) {
    return { ok: false, online: true, error: `bad JSON from imsg: ${e}`, msgs: [], fetchedCount: 0 };
  }
}

/**
 * Fetch a preview window, expanding only while every returned row is at or
 * newer than the cutoff. This catches bursts/outages larger than POLL_WINDOW
 * and covers the unread reconciliation boundary without transferring the full
 * history during ordinary six-second polls.
 */
export const CATCHUP_MAX_ROWS = 8192;

/** What unknown senders sent while a code would still be offered. For selectCodes and nothing else: not the list, a count,
 *  a mark or a notification. Nothing at all from a Mac tool that does not know the question. */
export function fetchStrangersForCodes(runner = spawnSync): ImsgMessage[] {
  const res = bridgeRun(["--json", "recent", "40", "--unknown-since", String(CODE_MAX_AGE_MS / 1000)], runner);
  if (res.error || res.status !== 0) return [];
  try {
    const rows = JSON.parse(res.stdout as string);
    return Array.isArray(rows) ? (rows as ImsgMessage[]).filter(hasIdentity).map(normalizeMsgStamps) : [];
  } catch { return []; }
}

export function fetchMessagesAfter(
  cutoff: string,
  minimum: number,
  runner = spawnSync,
): FetchResult {
  let limit = minimum;
  while (true) {
    const fetched = fetchMessages(limit, runner);
    // A bridge that keeps returning "full" pages must not grow this forever.
    if (!fetched.ok || !cutoff || fetched.fetchedCount < limit) return fetched;
    if (limit >= CATCHUP_MAX_ROWS) return { ...fetched, capped: minTs(fetched.msgs, "") >= cutoff };
    // Fetch beyond the boundary, not merely to it: several rows can share a
    // one-second timestamp and otherwise straddle the window edge.
    if (minTs(fetched.msgs, "") < cutoff) return fetched;
    limit *= 2;
  }
}

/**
 * A per-chat catch-up fetch: how many rows one conversation is asked for, and
 * how many conversations one poll will ask about.
 *
 * The ledger has to cover every outstanding unread row so a message deleted or
 * read elsewhere is reconciled. That boundary is PER CHAT (`unreadOldest`), but
 * it used to be collapsed into one global minimum and handed to the window
 * fetch, so a single never-opened unread dragged the whole preview window back
 * to its date on every poll: 150 -> 300 -> ... -> 8192 rows across that many
 * SEQUENTIAL ssh calls, forever, for one dot. Measured on the gateway Mac
 * 2026-09-16, a 45-day-old unread cost 6 calls, 4798 rows and 3.18 s per poll
 * against a 6 s timer. Each chat now gets ONE bounded fetch of its own instead.
 */
export const CATCHUP_CHAT_ROWS = 400;
export const CATCHUP_CHAT_MAX = 3200;
export const CATCHUP_MAX_CHATS = 4;

/**
 * How far back the preview window reaches: NEW arrivals only. On migration it
 * seeds from the last read mark instead, so the first run after an upgrade
 * counts the whole backlog once.
 *
 * It used to reach back to the oldest outstanding unread ANYWHERE, so that the
 * ledger covered every unread row and a deletion was reconciled. One chat's
 * boundary therefore set every chat's fetch depth, and a dot nobody ever opened
 * held the window open at its own date for good. Those boundaries are per chat
 * and are now spent per chat — see `staleUnreadChats` below.
 */
export function windowCutoff(
  state: Pick<BlipState, "unreadInitialized" | "watermark" | "readMark">,
): string {
  return state.unreadInitialized ? state.watermark : state.readMark;
}

/**
 * Conversations whose oldest outstanding unread sits below what the window
 * reached, oldest boundary first — the ones that used to drag the window back.
 * `coveredFrom` is the oldest row the window actually returned; an empty
 * window (or an empty boundary) covers nothing, so nothing is stale.
 */
export function staleUnreadChats(
  unreadOldest: Record<string, string>,
  counts: Record<string, number>,
  coveredFrom: string,
): string[] {
  if (!coveredFrom) return [];
  return Object.entries(unreadOldest)
    .filter(([chat, ts]) => ts && ts < coveredFrom && (counts[chat] ?? 0) > 0)
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
    .map(([chat]) => chat);
}

/** One conversation's own rows — `imsg thread --chat`, the same door as thread.ts. */
export function fetchChatRows(
  chat: string,
  limit = CATCHUP_CHAT_ROWS,
  runner = spawnSync,
): FetchResult {
  const bridge = bridgeFor(chat, "imsg");
  const res = runner(bridge.cmd, [...bridge.args, "--json", "thread", "--chat", chat, String(limit)], {
    encoding: "utf8",
    timeout: 15000, maxBuffer: 64 * 1024 * 1024,
  });
  if (res.error || res.status !== 0) {
    return {
      ok: false,
      online: res.status !== null,
      error: `catch-up fetch failed for one conversation`,
      msgs: [], fetchedCount: 0,
    };
  }
  try {
    const parsed = JSON.parse(res.stdout as string);
    if (!Array.isArray(parsed)) throw new Error("not an array");
    const msgs = (parsed as ImsgMessage[]).filter(hasIdentity).map(normalizeMsgStamps);
    return { ok: true, online: true, error: "", msgs, fetchedCount: parsed.length };
  } catch {
    return { ok: false, online: true, error: "bad JSON from imsg thread", msgs: [], fetchedCount: 0 };
  }
}

/**
 * Did a per-chat fetch actually reach that chat's boundary? Short of the limit
 * means the conversation has no more rows — the whole tail is in hand, which is
 * also how a DELETED unread row is noticed: the boundary is simply not there.
 */
export function coversBoundary(fetched: FetchResult, boundary: string, limit = CATCHUP_CHAT_ROWS): boolean {
  if (!fetched.ok) return false;
  if (fetched.fetchedCount < limit) return true;
  const from = minTs(fetched.msgs, "");
  return from !== "" && from <= boundary;
}

/**
 * One conversation's rows back to its own boundary, doubling only that
 * conversation's ask — 400 rows reaches years back in the quiet threads where a
 * never-opened dot actually lives, and a busy one escalates alone instead of
 * dragging every other conversation's rows along with it. `capped` means the
 * ceiling came first: the caller keeps that chat's existing count.
 *
 * `imsg thread` bounds by row count, not by date; a `--since` on the bridge
 * would make this one exact call.
 */
export function fetchChatBack(chat: string, boundary: string, runner = spawnSync): FetchResult {
  let limit = CATCHUP_CHAT_ROWS;
  while (true) {
    const got = fetchChatRows(chat, limit, runner);
    if (!got.ok) return got;
    if (coversBoundary(got, boundary, limit)) return got;
    if (limit >= CATCHUP_CHAT_MAX) return { ...got, capped: true };
    limit *= 2;
  }
}

/** Window rows plus per-chat catch-up rows, each message once (chat.db ROWID). */
export function mergeCatchupRows(window: ImsgMessage[], extra: ImsgMessage[]): ImsgMessage[] {
  if (!extra.length) return window;
  const seen = new Set(window.map((m) => m.id).filter((id) => id !== undefined));
  const out = [...window];
  for (const m of extra) {
    if (m.id !== undefined && seen.has(m.id)) continue;
    if (m.id !== undefined) seen.add(m.id);
    out.push(m);
  }
  return out;
}

/**
 * A chat the catch-up could not verify keeps the count it already had. The
 * ledger only ever grows here, which is the safe direction: an unread that IS
 * gone survives until the conversation is opened (which deletes its entry
 * outright) or a later poll reaches its boundary, whereas the other direction
 * would silently drop a real dot.
 */
export function keepUnverifiedUnread(
  counts: Record<string, number>,
  oldest: Record<string, string>,
  priorCounts: Record<string, number>,
  priorOldest: Record<string, string>,
  unverified: Set<string>,
): { counts: Record<string, number>; oldest: Record<string, string> } {
  const out = { ...counts };
  const from = { ...oldest };
  for (const chat of unverified) {
    const prior = priorCounts[chat] ?? 0;
    if (prior <= 0) continue;
    if ((out[chat] ?? 0) < prior) out[chat] = prior;
    const priorFrom = priorOldest[chat];
    if (priorFrom && (!from[chat] || priorFrom < from[chat]!)) from[chat] = priorFrom;
  }
  return { counts: out, oldest: from };
}

/**
 * A message is unread iff BOTH sides say so:
 *   - Apple side: chat.db `is_read` = 0 (imsg ≥1.9.0 emits `read`; it syncs
 *     from the iPhone via Messages in iCloud) — reading on the PHONE clears
 *     Blip within a poll.
 *   - Local side: newer than the effective read mark — reading in BLIP
 *     clears it here. The collector separately queues Mac read actions when
 *     the configured policy enables them.
 * A row without the `read` field (older imsg) falls back to local-only.
 */
/**
 * Now, in the bridge's wire format: UTC ISO-8601 to the second.
 *
 * This used to be the LINUX wall clock compared against MAC wall-clock
 * stamps — the same numbers only while both machines sat in one timezone.
 * A Mac an hour ahead put every read mark ahead of every message (nothing
 * ever unread); an hour behind and the backlog re-toasted. Both clocks are
 * UTC now, so the comparison means what it reads as.
 */
export function nowTs(now = new Date()): string {
  return now.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * Re-anchor a pre-UTC stamp ("2026-09-07 14:33:12") to the wire format,
 * reading it as THIS machine's local time. A stamp already in the wire
 * format is returned untouched; junk becomes "".
 *
 * Two callers, one rule — every stamp inside Blip is UTC:
 *   - loadState(), for marks written by an older release;
 *   - the fetch boundary, for a Mac still running the pre-UTC bridge.
 * Both matter TOGETHER: migrating the marks while the bridge still emitted
 * naive stamps would sort every message below every mark (" " < "T") and
 * silently empty the badge and the toasts.
 *
 * Exact whenever the Mac shares the Linux timezone — every setup in which
 * the naive format looked correct in the first place. Where they differ a
 * mark lands off by the offset for one poll; the toast ring keys on message
 * identity rather than time, so that cannot re-toast a backlog.
 */
export function toUtcStamp(ts: string): string {
  if (!ts || ts.includes("T")) return ts;          // already UTC, or unset
  const ms = Date.parse(ts.replace(" ", "T"));     // naive → this machine's local
  return Number.isNaN(ms) ? "" : nowTs(new Date(ms));
}

/** Every stamp a message carries, normalised to the wire format. */
export function normalizeMsgStamps<T extends ImsgMessage>(m: T): T {
  if (typeof m.ts === "string" && !m.ts.includes("T")) m = { ...m, ts: toUtcStamp(m.ts) };
  if (typeof m.activity_ts === "string") m = { ...m, activity_ts: toUtcStamp(m.activity_ts) };
  if (typeof m.read_at === "string" && !m.read_at.includes("T")) m = { ...m, read_at: toUtcStamp(m.read_at) };
  // 1 and 2 are Unknown Senders and Spam. Anything else, including 0, is Messages:
  // an older bridge omits the field, and a stray value must not file the chat away.
  const flag = (m as { filtered?: unknown }).filtered;
  if (flag !== 1 && flag !== 2 && Object.prototype.hasOwnProperty.call(m, "filtered")) {
    const copy = { ...m };
    delete (copy as { filtered?: unknown }).filtered;
    m = copy;
  }
  return m;
}

export function isUnread(m: ImsgMessage, mark: string, ignoreAppleRead = false): boolean {
  // Tapbacks preview but never badge — matches every Apple client.
  return !m.from_me && m.ts > mark && m.tapback !== true && (ignoreAppleRead || m.read !== true);
}

/** The stamp a thread is measured against. unreadSince may sit below the
 *  global floor; a stale per-thread read mark may not. */
export function effectiveMark(
  chat: string,
  readMark: string,
  readMarks: Record<string, string>,
  unreadSince: Record<string, string> = {},
): string {
  if (unreadSince[chat]) return unreadSince[chat]!;
  return readMarks[chat] && readMarks[chat]! > readMark ? readMarks[chat]! : readMark;
}

/** Mark used for ONE message. Apple-unread (read===false) is the iPhone
 *  badge: the global floor must not hide it (first-run high-water would
 *  wipe every already-unread thread). Opening that conversation still
 *  hides it via readMarks[chat]. Missing `read` keeps the old local-only
 *  floor so a backlog cannot dump on install. */
export function unreadMark(
  chat: string,
  m: ImsgMessage,
  readMark: string,
  readMarks: Record<string, string>,
  unreadSince: Record<string, string> = {},
): string {
  if (unreadSince[chat]) return unreadSince[chat]!;
  if (m.read === false) return readMarks[chat] || "";
  return effectiveMark(chat, readMark, readMarks, unreadSince);
}

/** One second before an ISO stamp, so that message itself counts as unread. */
export function stampBefore(ts: string): string {
  const ms = Date.parse(ts);
  return Number.isNaN(ms) ? "" : nowTs(new Date(ms - 1000));
}

export function lastInboundTs(msgs: ImsgMessage[], chat: string): string {
  let ts = "";
  for (const m of msgs) {
    if (chatKey(m) !== chat) continue;
    if (m.from_me || m.tapback === true) continue;
    if (m.ts > ts) ts = m.ts;
  }
  return ts;
}

/**
 * Unread is the TRAILING inbound that Messages still flags is_read=0.
 * Ghost is_read=0 rows under a read tip do not badge. Mark as Unread sets
 * is_read=0 on the latest inbound even when last_read_message_timestamp is
 * already past it — that is the blue-dot state. Opening the thread here
 * still hides it via readMarks[chat].
 */
export function trailingUnread(
  inbound: ImsgMessage[],
  readMark: string,
  localMark: string,
  forceSince = "",
): { count: number; oldest: string } {
  const list = [...inbound].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : (Number(a.id ?? 0) - Number(b.id ?? 0))));
  if (forceSince) {
    const hit = list.filter((m) => isUnread(m, forceSince, true));
    return { count: hit.length, oldest: hit[0]?.ts ?? "" };
  }
  const newest = list[list.length - 1];
  if (!newest) return { count: 0, oldest: "" };
  if (newest.read === true) return { count: 0, oldest: "" };
  if (newest.read !== false && !readMark && !localMark) return { count: 0, oldest: "" };
  let count = 0;
  let oldest = "";
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i]!;
    if (m.read === true) break;
    if (localMark && m.ts <= localMark) break;
    if (m.read !== false && readMark && m.ts <= readMark) break;
    count++;
    oldest = m.ts;
  }
  return { count, oldest };
}

export function unreadCounts(
  msgs: ImsgMessage[],
  readMark: string,
  readMarks: Record<string, string>,
  selfChats: string[] = [],
  unreadSince: Record<string, string> = {},
): Record<string, number> {
  const counts: Record<string, number> = {};
  const self = new Set(selfChats);
  const byChat = new Map<string, ImsgMessage[]>();
  for (const m of msgs) {
    const chat = chatKey(m);
    if (self.has(chat) || m.from_me || m.tapback === true) continue;
    const list = byChat.get(chat);
    if (list) list.push(m);
    else byChat.set(chat, [m]);
  }
  for (const [chat, list] of byChat) {
    const { count } = trailingUnread(list, readMark, readMarks[chat] || "", unreadSince[chat] || "");
    if (count) counts[chat] = count;
  }
  return counts;
}

export function unreadOldest(
  msgs: ImsgMessage[],
  readMark: string,
  readMarks: Record<string, string>,
  selfChats: string[] = [],
  unreadSince: Record<string, string> = {},
): Record<string, string> {
  const oldest: Record<string, string> = {};
  const self = new Set(selfChats);
  const byChat = new Map<string, ImsgMessage[]>();
  for (const m of msgs) {
    const chat = chatKey(m);
    if (self.has(chat) || m.from_me || m.tapback === true) continue;
    const list = byChat.get(chat);
    if (list) list.push(m);
    else byChat.set(chat, [m]);
  }
  for (const [chat, list] of byChat) {
    const hit = trailingUnread(list, readMark, readMarks[chat] || "", unreadSince[chat] || "");
    if (hit.count && hit.oldest) oldest[chat] = hit.oldest;
  }
  return oldest;
}

/** `imsg --json groups` — claude-on-mac ≥ 1.4.0. */

/** Ids only. A folder map never carries message text. */
const FOLDER_CAP = 4000;

function folderChatId(id: unknown): id is string {
  return typeof id === "string" && id.length >= 1 && id.length <= 512
    && !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(id);
}

/** 1 and "unknown" are Unknown Senders. 2 and "spam" are Spam. Anything else is Messages. */
export function folderName(value: unknown): FolderName | undefined {
  if (value === 1 || value === "unknown") return "unknown";
  if (value === 2 || value === "spam") return "spam";
  return undefined;
}

/**
 * Which list a conversation belongs in, from each row's `filtered` flag.
 * Any Messages row wins (missing, 0, or a value this build does not know),
 * then any Unknown Senders row, and only a conversation whose every row is
 * spam is Spam. An empty set is Messages: a bridge without the column keeps
 * today's one list.
 */
export function folderFromFlags(values: readonly unknown[]): FolderName | undefined {
  let unknown = false;
  let spam = false;
  let seen = false;
  for (const value of values) {
    seen = true;
    if (value !== 1 && value !== 2) return undefined;
    if (value === 1) unknown = true;
    else spam = true;
  }
  if (!seen) return undefined;
  if (unknown) return "unknown";
  if (spam) return "spam";
  return undefined;
}

/** Folding two rows: a Messages row wins, then Unknown Senders, else Spam. */
export function mergeFolder(a?: FolderName, b?: FolderName): FolderName | undefined {
  if (a !== "unknown" && a !== "spam") return undefined;
  if (b !== "unknown" && b !== "spam") return undefined;
  if (a === "unknown" || b === "unknown") return "unknown";
  return "spam";
}

export function validFolders(raw: unknown): Record<string, FolderName> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, FolderName> = {};
  for (const [chat, value] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(out).length >= FOLDER_CAP) break;
    if (!folderChatId(chat)) continue;
    const name = folderName(value);
    if (name) out[chat] = name;
  }
  return out;
}

export function validInbox(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of raw) {
    if (out.length >= FOLDER_CAP) break;
    if (!folderChatId(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function clusterIds(thread: { chat: string; aliases?: string[] }, aliases: Record<string, string>): string[] {
  const canon = aliases[thread.chat] ?? thread.chat;
  const ids = new Set<string>();
  const add = (id: string) => { if (folderChatId(id)) ids.add(id); };
  add(thread.chat);
  add(canon);
  for (const alias of thread.aliases ?? []) add(alias);
  for (const [alias, target] of Object.entries(aliases)) if (target === canon) add(alias);
  return [...ids];
}

/** The complete chat list, authoritative. Inbox ids are removed from the folder map. */
export function foldersFromChats(chats: readonly { id: string; aliases?: string[]; folder?: FolderName }[]): { folders: Record<string, FolderName>; inbox: string[] } {
  const folders: Record<string, FolderName> = {};
  const inbox: string[] = [];
  const inboxSet = new Set<string>();
  const rememberFolder = (id: string, folder: FolderName) => {
    if (!folderChatId(id)) return;
    if (!(id in folders) && Object.keys(folders).length >= FOLDER_CAP) return;
    folders[id] = folder;
  };
  const rememberInbox = (id: string) => {
    if (!folderChatId(id) || inboxSet.has(id) || inbox.length >= FOLDER_CAP) return;
    inboxSet.add(id);
    inbox.push(id);
  };
  for (const chat of chats) {
    const ids = [chat.id, ...(chat.aliases ?? [])];
    if (chat.folder === "unknown" || chat.folder === "spam") {
      for (const id of ids) rememberFolder(id, chat.folder);
    } else {
      for (const id of ids) rememberInbox(id);
    }
  }
  for (const id of inbox) delete folders[id];
  return { folders, inbox };
}

/**
 * What a shallow poll may change. A chat already filed in Messages stays there
 * even when an alias's rows say otherwise (a merged phone + email). A row the
 * window calls Messages clears a cached folder once this Mac has been classified.
 * The first poll, with nothing remembered, leaves a row that says nothing alone:
 * a missing flag is not "hide everyone".
 */
export function rememberFolders(
  previous: unknown,
  previousInbox: unknown,
  threads: readonly { chat: string; aliases?: string[]; folder?: FolderName }[],
  aliases: Record<string, string>,
): { folders: Record<string, FolderName>; inbox: string[] } {
  const folders = validFolders(previous);
  const inbox = validInbox(previousInbox);
  const prior = new Set(inbox);
  const classified = Object.keys(folders).length > 0 || prior.size > 0;
  const inboxSet = new Set(inbox);
  const rememberCap = (id: string, folder: FolderName) => {
    if (!folderChatId(id)) return;
    if (!(id in folders) && Object.keys(folders).length >= FOLDER_CAP) return;
    folders[id] = folder;
  };
  const dropInbox = (id: string) => {
    if (!inboxSet.delete(id)) return;
    const at = inbox.indexOf(id);
    if (at >= 0) inbox.splice(at, 1);
  };
  const takeInbox = (ids: string[]) => {
    for (const id of ids) {
      if (!folderChatId(id)) continue;
      if (!inboxSet.has(id)) {
        if (inbox.length >= FOLDER_CAP) continue;
        inboxSet.add(id);
        inbox.push(id);
      }
      delete folders[id];
    }
  };
  for (const thread of threads) {
    const canon = aliases[thread.chat] ?? thread.chat;
    const ids = clusterIds(thread, aliases);
    if (prior.has(thread.chat) || prior.has(canon)) {
      takeInbox(ids);
      continue;
    }
    if (thread.folder === "unknown" || thread.folder === "spam") {
      for (const id of ids) {
        if (!folderChatId(id)) continue;
        if (!(id in folders) && Object.keys(folders).length >= FOLDER_CAP) continue;
        dropInbox(id);
        rememberCap(id, thread.folder);
      }
      continue;
    }
    if (classified) takeInbox(ids);
  }
  for (const id of inbox) delete folders[id];
  return { folders, inbox };
}

/** A shallow window. A known Messages id loses its folder. A folder the messages
 *  already set is kept. The cache only fills a row that has none. */
export function applyFolders(
  threads: Thread[],
  folders: Record<string, FolderName>,
  inbox: readonly string[],
): Thread[] {
  const known = new Set(inbox);
  return threads.map((t) => stampFolder(t, known.has(t.chat) ? undefined : (t.folder ?? folders[t.chat])));
}

/** Conversations with a blue dot that live in Messages. Counts are already folded onto the canonical id. */
export function inboxUnread(
  counts: Record<string, number>,
  folders: Record<string, FolderName>,
  aliases: Record<string, string> = {},
): number {
  let n = 0;
  for (const [chat, count] of Object.entries(counts)) {
    if (!(Number(count) > 0)) continue;
    const canon = aliases[chat] ?? chat;
    const folder = folders[chat] ?? folders[canon];
    if (folder === "unknown" || folder === "spam") continue;
    n++;
  }
  return n;
}

/** Where the folded map files this chat, or the conversation it belongs to. Nothing means Messages. */
export function folderOf(
  chat: string,
  folders: Record<string, FolderName>,
  aliases: Record<string, string> = {},
): FolderName | undefined {
  return folderName(folders[chat] ?? folders[aliases[chat] ?? chat]);
}

/** True when that is outside Messages. */
export function inOtherFolder(
  chat: string,
  folders: Record<string, FolderName>,
  aliases: Record<string, string> = {},
): boolean {
  return folderOf(chat, folders, aliases) !== undefined;
}

/** The chat list's folder replaces the window's. Absent means Messages, so a folder the window set is removed. */
export function stampFolder<T extends { folder?: FolderName }>(thread: T, folder?: FolderName): T {
  if (folder === "unknown" || folder === "spam") return thread.folder === folder ? thread : { ...thread, folder };
  if (!thread.folder) return thread;
  const copy = { ...thread };
  delete copy.folder;
  return copy;
}

/** One row of `imsg --json chats`: a conversation with preview + pin metadata. */
export interface ChatInfo {
  id: string;
  /** Canonical id followed by historical ids for this conversation. */
  aliases: string[];
  name: string | null;
  service: string;
  last: string;
  last_text: string;
  last_from_me: boolean;
  last_handle: string;
  last_name: string | null;
  /** Mirrored from Messages' pinning preferences; absent on old bridges. */
  pinned: boolean;
  pin_order: number | null;
  last_attachment?: { name: string; mime: string; sticker?: boolean } | null;
  pin_name: string | null;
  muted: boolean;
  /** Unknown Senders or Spam. Absent means Messages, including an older bridge. */
  folder?: FolderName;
}

/** Ids Messages has set Hide Alerts on. A shallow poll keeps the previous set. */
export function messagesMutedIds(chats: ChatInfo[] | null, previous: string[]): string[] {
  if (!chats) return previous;
  const ids = new Set<string>();
  for (const c of chats) if (c.muted) {
    ids.add(c.id);
    for (const alias of c.aliases) ids.add(alias);
  }
  return [...ids];
}

/** How many conversations the sidebar lists (chat.db has hundreds). */
export const CHAT_LIST_LIMIT = 300;

/**
 * The COMPLETE conversation list (imsg ≥1.11.0 `chats` with previews and pin
 * metadata). The message window only ever covers the busiest few days —
 * deriving the list from it lost every quiet conversation ("where is my quiet
 * group?").
 * Fetched on deep runs only; the shallow poll keeps the last list in the
 * widget's memory. Previews are never persisted (no content on disk).
 */
export function fetchChats(runner = spawnSync): ChatInfo[] | null {
  const res = bridgeRun(["--json", "chats", String(CHAT_LIST_LIMIT)], runner, { timeout: 20000 });
  if (res.status !== 0) return null;
  try {
    const rows = JSON.parse(res.stdout as string);
    if (!Array.isArray(rows)) return null;
    return rows
      .filter((r) => r && typeof r.id === "string" && r.id.length > 0 && r.id.length <= 512 &&
        !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(r.id))
      .map((r) => {
        const id = String(r.id);
        const aliases = [...new Set([
          id,
          ...(Array.isArray(r.aliases) ? r.aliases : []),
        ].filter((value): value is string =>
          typeof value === "string" && value.length > 0 && value.length <= 512 &&
          !/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(value),
        ))].slice(0, 16);
        const legacyPinOrder = Number.isInteger(r.pinned_order) ? Number(r.pinned_order) : null;
        const pinOrder = Number.isInteger(r.pin_order) ? Number(r.pin_order) : legacyPinOrder;
        const boundedPinOrder = pinOrder !== null && pinOrder >= 0 && pinOrder < 16 ? pinOrder : null;
        const rawPinName = typeof r.pin_name === "string" ? r.pin_name : r.pinned_name;
        const folder = folderName(r.filtered);
        return {
          id,
          aliases,
          name: typeof r.name === "string" ? r.name : null,
          service: String(r.service ?? ""),
          last: toUtcStamp(String(r.last ?? "")),
          last_text: messagePreview(
            r.last_text,
            r.last_attachment && typeof r.last_attachment === "object"
              ? { name: r.last_attachment.name, mime: r.last_attachment.mime, sticker: r.last_attachment.sticker === true }
              : null,
          ),
          last_from_me: r.last_from_me === true,
          last_handle: String(r.last_handle ?? ""),
          last_name: typeof r.last_name === "string" ? r.last_name : null,
          last_attachment: r.last_attachment && typeof r.last_attachment === "object"
            ? { name: String(r.last_attachment.name ?? ""), mime: String(r.last_attachment.mime ?? ""),
                ...(r.last_attachment.sticker === true ? { sticker: true } : {}) }
            : null,
          pinned: r.pinned === true || boundedPinOrder !== null,
          pin_order: boundedPinOrder,
          pin_name: typeof rawPinName === "string" && rawPinName.trim() !== ""
            ? rawPinName.trim().slice(0, 160) : null,
          muted: r.muted === true,
          ...(folder ? { folder } : {}),
        };
      });
  } catch {
    return null;
  }
}

/**
 * Window-derived threads (rich: accurate previews, counts) + every other
 * conversation from the chat list, newest first. A chat already covered by
 * the window keeps the window's row; the rest get a row built from the
 * chat list's preview, with unread from the ledger.
 */
/**
 * alias chat id → the id it should appear under.
 *
 * Messages re-keys a group (re-invite, iCloud re-sync, service move) by
 * writing a NEW chat row with the same name and members. The bridge marks the
 * older rows as `aliases` of the live one; without this fold the same
 * conversation is listed twice ("2x Sportsball!").
 */
export function aliasesFromChats(chats: ChatInfo[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of chats) for (const a of c.aliases) if (a !== c.id) out[a] = c.id;
  return out;
}

/** Pin metadata from the chat list: chat id → pin order. */
export function pinsFromChats(chats: ChatInfo[]): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const c of chats) if (c.pinned) out[c.id] = c.pin_order;
  return out;
}

/** Re-apply cached pins to a shallow poll's threads and re-sort. buildThreads
 *  knows nothing about pins, so without this every shallow poll returned
 *  Messages' pinned conversations as ordinary rows and the panel opened onto
 *  an unpinned list that re-pinned itself a deep run later. */
export function applyPins(threads: Thread[], pins: Record<string, number | null>): Thread[] {
  if (Object.keys(pins).length === 0 && !threads.some((t) => t.pinned)) return threads;
  return threads
    .map((t) => {
      const pinned = Object.prototype.hasOwnProperty.call(pins, t.chat);
      const pin_order = pinned ? pins[t.chat] : null;
      return t.pinned === pinned && t.pin_order === pin_order ? t : { ...t, pinned, pin_order };
    })
    .sort(compareThreads);
}

/** Re-apply the cached Hide Alerts set to a shallow poll's threads.
 *  buildThreads knows nothing about Messages' flag, so without this a muted
 *  conversation came back `muted: false` on every shallow poll and the menu
 *  offered "Hide Alerts" for a chat whose alerts were already off. */
export function applyAlertsOff(threads: Thread[], alertsOff: string[]): Thread[] {
  const quiet = new Set(alertsOff);
  return threads.map((t) => {
    const muted = quiet.has(t.chat);
    return t.muted === muted ? t : { ...t, muted };
  });
}

/** Fold threads carrying an alias id into the canonical thread. */
export function foldThreadAliases(threads: Thread[], aliases: Record<string, string>): Thread[] {
  if (Object.keys(aliases).length === 0) return threads;
  const out: Thread[] = [];
  const at = new Map<string, number>();
  // A DM sends `--to <canonical>`, so only the canonical's own rows may name
  // its service. An alias's rows belong to the other handle of a merged
  // phone + email conversation and say nothing about this one (#165 review).
  // With no rows of its own, the service is "", and mergeChats falls back to
  // the list's label.
  const own = new Map<string, string>();
  const ownGuid = new Map<string, string>();
  for (const t of threads) {
    const canon = aliases[t.chat] ?? t.chat;
    if (t.chat === canon) {
      own.set(canon, t.service);
      if (t.guid) ownGuid.set(canon, t.guid);
    }
    const seen = at.get(canon);
    if (seen === undefined) {
      at.set(canon, out.length);
      out.push(canon === t.chat ? t : { ...t, chat: canon });
      continue;
    }
    const prev = out[seen]!;
    const newer = t.last_ts > prev.last_ts ? t : prev;
    const prevAct = prev.activity_ts ?? prev.last_ts;
    const nextAct = t.activity_ts ?? t.last_ts;
    const bestAct = nextAct > prevAct ? nextAct : prevAct;
    // the newest received message of the whole conversation, whichever row it is under
    const lastIn = (prev.last_in_ts ?? "") > (t.last_in_ts ?? "") ? prev.last_in_ts : t.last_in_ts;
    // A Messages row wins over Unknown Senders, which wins over Spam. The spread
    // would otherwise keep whichever row was newer.
    const folder = mergeFolder(prev.folder, t.folder);
    const merged: Thread = {
      ...newer,
      chat: canon,
      guid: ownGuid.get(canon) || prev.guid || t.guid,
      ...(lastIn ? { last_in_ts: lastIn } : {}),
      count: prev.count + t.count,
      unread: prev.unread + t.unread,
      ...(bestAct > newer.last_ts ? { activity_ts: bestAct } : {}),
    };
    if (folder) merged.folder = folder;
    else delete merged.folder;
    out[seen] = merged;
  }
  return out.map((t) => {
    if (isGroupChat(t.chat)) return t;
    const service = own.get(t.chat) ?? "";
    return service === t.service ? t : { ...t, service };
  });
}

/** Same fold for a per-chat ledger (unread counts, oldest-unread stamps). */
/**
 * The alias rows folded into one canonical conversation. The unread ledger
 * counts on ORIGINAL chat keys and the fold happens afterwards, so a read of
 * the canonical must also mark every alias, or an alias's unread survives the
 * read and reappears under the conversation the user just finished (Astra #9).
 */
export function aliasesOf(chatAliases: Record<string, string>, canonical: string): string[] {
  return Object.entries(chatAliases).filter(([, c]) => c === canonical).map(([a]) => a);
}

export function foldChatRecord<T>(
  rec: Record<string, T>,
  aliases: Record<string, string>,
  merge: (a: T, b: T) => T,
): Record<string, T> {
  if (Object.keys(aliases).length === 0) return rec;
  const out: Record<string, T> = {};
  for (const [chat, v] of Object.entries(rec)) {
    const canon = aliases[chat] ?? chat;
    const prev = out[canon];
    out[canon] = prev === undefined ? v : merge(prev, v);
  }
  return out;
}

export function mergeChats(
  threads: Thread[],
  chats: ChatInfo[],
  groups: Record<string, GroupInfo>,
  unreadCounts: Record<string, number>,
): Thread[] {
  const infoByChat = new Map(chats.map((c) => [c.id, c]));
  // Every participant name the window already resolved, so a chat that is new
  // to this run still names its group after people rather than bare handles.
  const participantNames = new Map<string, string>();
  for (const thread of threads) {
    for (const person of thread.participants ?? []) {
      if (person.name && !participantNames.has(person.handle)) {
        participantNames.set(person.handle, person.name);
      }
    }
  }
  const applyPin = (thread: Thread): Thread => {
    const info = infoByChat.get(thread.chat);
    if (!info) return thread;
    const aliases = info.aliases ?? [info.id];
    const pinned = info.pinned === true;
    const pin_order = Number.isInteger(info.pin_order) ? Number(info.pin_order) : null;
    const group = isGroupChat(thread.chat);
    const groupInfo = groups[thread.chat]
      ?? aliases.map((alias) => groups[alias]).find((value) => value !== undefined);
    const knownParticipantNames = new Map<string, string>(
      (thread.participants ?? []).map((person) => [person.handle, person.name]),
    );
    // A DM the window has rows for sends on what those rows say: PR #4's
    // rule, which reads the service the other person's device last used
    // (`sendServiceForMessages`). `imsg chats` reports the chat row's
    // `service_name`. That is a label, not a message. On a Mac where one chat
    // row holds every service, it follows the Mac's OWN last send, Blip's
    // included, so trusting it loops. One green send kept a blue DM green
    // (#97, #147). One failed iMessage (error 22) kept an Android contact on
    // iMessage (#151). The rule "only when the newest row is inbound" did not
    // hold either, because the label is not the newest row's service. A
    // contact texting on RCS stayed labelled iMessage, and every send failed
    // with error 22. Another stayed labelled SMS and got plain SMS, logged
    // error 4 (2026-11-12). The label now names a DM only when the window has
    // no rows under its own id (the quiet rows below, or a merged conversation
    // whose rows are all the alias's, left "" by foldThreadAliases). BlipView
    // replaces even that with the opened conversation's own rows (thread.ts
    // `service`). A group sends by chat id, so the label stays its name.
    const listService = info.service || thread.service;
    return stampFolder({
      ...thread,
      aliases,
      guid: group ? groupInfo?.guid ?? thread.guid : "",
      name: group
          ? (namedGroup(groupInfo?.name, thread.chat, aliases)
            || namedGroup(info.name, thread.chat, aliases)
            || (groupInfo?.participants.length
              ? groupName(thread.chat, groupInfo, knownParticipantNames)
              : namedGroup(thread.name, thread.chat, aliases) || thread.chat))
        : (info.last_name || info.name || thread.name || thread.chat),
      service: group ? listService : thread.service || listService,
      last_text: info.last === thread.last_ts ? info.last_text : messagePreview(thread.last_text),
      pinned,
      pin_order,
      muted: info.muted === true,
      ...(info.pin_name ? { pin_name: info.pin_name } : {}),
      ...(group && (namedGroup(groupInfo?.name, thread.chat, aliases) || namedGroup(info.name, thread.chat, aliases))
        ? { named: true } : {}),
      ...(group ? {
        participants: groupInfo
          ? groupParticipants(groupInfo, knownParticipantNames)
          : thread.participants ?? [],
        ...(groupInfo?.speakers ? { speakers: groupInfo.speakers } : {}),
      } : {}),
    }, info.folder);
  };
  const have = new Set(threads.map((t) => t.chat));
  const out = threads.map(applyPin);
  for (const c of chats) {
    if (have.has(c.id)) continue;
    have.add(c.id);
    const group = isGroupChat(c.id);
    const aliases = c.aliases ?? [c.id];
    const groupInfo = groups[c.id]
      ?? aliases.map((alias) => groups[alias]).find((value) => value !== undefined);
    const name = group
        ? (namedGroup(groupInfo?.name, c.id, aliases) || namedGroup(c.name, c.id, aliases)
          || groupName(c.id, groupInfo, participantNames))
      : (c.last_name || c.name || c.id);
    out.push(stampFolder({
      chat: c.id,
      aliases,
      guid: group ? groupInfo?.guid ?? "" : "",
      name,
      handle: group ? c.last_handle || c.id : c.id,
      service: c.service,
      last_ts: c.last,
      last_text: c.last_text,
      last_from_me: c.last_from_me,
      count: 0,
      unread: aliases.reduce((sum, alias) => sum + (unreadCounts[alias] ?? 0), 0),
      pinned: c.pinned === true,
      pin_order: Number.isInteger(c.pin_order) ? Number(c.pin_order) : null,
      muted: c.muted === true,
      ...(c.pin_name ? { pin_name: c.pin_name } : {}),
      ...(group && (namedGroup(groupInfo?.name, c.id, aliases) || namedGroup(c.name, c.id, aliases)) ? { named: true } : {}),
      ...(group ? { participants: groupParticipants(groupInfo) } : {}),
      ...(group && groupInfo?.speakers ? { speakers: groupInfo.speakers } : {}),
    }, c.folder));
  }
  return out.sort(compareThreads);
}

export function fetchGroups(runner = spawnSync): Record<string, GroupInfo> | null {
  const res = bridgeRun(["--json", "groups"], runner);
  if (res.status !== 0) return null;
  try {
    const rows = JSON.parse(res.stdout as string);
    if (!Array.isArray(rows)) return null;
    const out: Record<string, GroupInfo> = {};
    for (const r of rows) {
      if (!r || typeof r.chat !== "string") continue;
      const participantNames = r.participant_names && typeof r.participant_names === "object"
        && !Array.isArray(r.participant_names)
        ? Object.fromEntries(Object.entries(r.participant_names)
          .filter(([handle, name]) => typeof handle === "string" && handle.length <= 320
            && typeof name === "string" && name.length <= 160)
          .slice(0, 64)) as Record<string, string>
        : {};
      out[r.chat] = {
        name: typeof r.name === "string" ? r.name : "",
        guid: typeof r.guid === "string" ? r.guid : "",
        participants: Array.isArray(r.participants)
          ? r.participants.filter((h: unknown) => typeof h === "string")
          : typeof r.participants === "string" ? r.participants.split(",").filter(Boolean) : [],
        ...(handleList(r.speakers).length ? { speakers: handleList(r.speakers) } : {}),
        ...(Object.keys(participantNames).length ? { participantNames } : {}),
        ...(Object.keys(nameMap(r.participant_short_names)).length
          ? {participantShortNames:nameMap(r.participant_short_names)} : {}),
      };
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * Whether something just arrived in a group nobody has told us about. Without its people the
 * notification bore the sender's name alone and a stranger's silhouette, for as long as Blip stayed
 * closed. Only a message that just arrived asks, so a group the Mac never lists costs one lookup per
 * message and not one per poll.
 */
export function newGroupWrote(msgs: ImsgMessage[], watermark: string, groups: Record<string, GroupInfo>,
  aliases: Record<string, string> = {}, seenRow?: number): boolean {
  const isNew = arrivedSince(watermark, seenRow);
  return msgs.some((m) => {
    const chat = chatKey(m);
    return isNew(m) && isGroupChat(chat) && !groups[chat] && !groups[aliases[chat] ?? chat];
  });
}

// ---------------------------------------------------------------- main

export function runReadAction(args: string[], runner = spawnSync): { ok: boolean; error: string; unsupported?: boolean } {
  try {
    const r = runner(shimPath("imsg-read"), args, { encoding: "utf8", timeout: 180000 });
    const ok = r.status === 0;
    // Only `--all` can be unsupported (no Mark All as Read menu item on that Messages).
    const unsupported = !ok && args[0] === "--all" && r.status === READ_UNSUPPORTED_EXIT;
    try {
      const log = pushReadLogPath();
      mkdirSync(dirname(log), { recursive: true, mode: 0o700 });
      appendFileSync(log, `${new Date().toISOString()} ${args.join(" ")} exit=${r.status ?? "timeout"} ${String(r.stderr || r.stdout).trim().replace(/[\r\n]/g, " ").slice(0, 240)}\n`, { mode: 0o600 });
      const lines = readFileSync(log, "utf8");
      if (lines.length > 65536) writeFileSync(log, lines.split("\n").slice(-101).join("\n"), { mode: 0o600 });
    } catch { /* read intent remains durable even if diagnostics cannot be saved */ }
    // Status only: no message contents. Keep errors visible until retry succeeds.
    return { ok, error: ok ? "" : String(r.stderr || r.stdout || "Mac read action failed").trim().slice(-240),
      ...(unsupported ? { unsupported: true } : {}) };
  } catch { return { ok: false, error: "Mac read action could not start" }; }
}

/** How long a poll waits for a read action it just started. A normal action ends
 *  in 1 to 3 s, so the poll that started it still reports the outcome. One that
 *  has not ended by then is left running and a later poll picks it up, so a hung
 *  imsg-read (180 s timeout) delays one poll by this much instead of three minutes. */
export function readActionGraceMs(env = process.env): number {
  const n = Number(env.BLIP_READ_GRACE_MS);
  return Number.isFinite(n) && n >= 0 ? Math.min(Math.floor(n), 60000) : 5000;
}

/** A process's start time from /proc, or "" when it is gone (a zombie is gone).
 *  Pid plus start time names one process; a pid alone gets recycled. */
export function processStartTime(pid: number): string {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const f = stat.slice(stat.lastIndexOf(")") + 2).split(" "); // the name may hold spaces
    return f[0] === "Z" || f[0] === "X" ? "" : f[19] ?? "";
  } catch { return ""; }
}

const donePath = (path: string, token: string) => `${path}.${token}.done`;

export function loadReadAction(path = READ_ACTION_PATH): ReadAction | null {
  const read = (file: string) => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return undefined; } };
  const raw = read(path);
  const marker = raw && typeof raw === "object" ? parseReadAction({ ...raw, done: undefined }) : null;
  if (!marker) return null;
  // Liveness BEFORE the result: a worker that reports and exits between the two
  // looks is then "alive" or has its result, never "gone without reporting".
  const alive = marker.pid ? processStartTime(marker.pid) === marker.pidStart : undefined;
  const done = read(donePath(path, marker.token));
  return (done && parseReadAction({ ...marker, done })) || { ...marker, ...(alive === undefined ? {} : { alive }) };
}

function writeAtomic(path: string, value: unknown): boolean {
  const temp = `${path}.${process.pid}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(temp, JSON.stringify(value), { mode: 0o600 });
    renameSync(temp, path);
    return true;
  } catch {
    try { unlinkSync(temp); } catch { /* temp may not exist */ }
    return false;
  }
}

export function saveReadAction(action: ReadAction, path = READ_ACTION_PATH): boolean {
  return writeAtomic(path, action);
}

/** Remove the marker and every result file, orphans from replaced actions included. */
export function clearReadAction(path = READ_ACTION_PATH): void {
  try { unlinkSync(path); } catch { /* already gone */ }
  try {
    for (const name of readdirSync(dirname(path))) {
      if (name.startsWith(`${basename(path)}.`) && name.endsWith(".done")) unlinkSync(join(dirname(path), name));
    }
  } catch { /* a leftover result file is never read: its token is gone */ }
}

/** Is an imsg-read worker still at work? */
export function readActionRunning(path = READ_ACTION_PATH): boolean {
  const action = loadReadAction(path);
  return action !== null && !settleReadAction({}, action, Date.now()).settled;
}

/** Start imsg-read in its own process and return at once. The marker is written
 *  FIRST (so a poll that sees it never starts a second action, which also keeps
 *  Messages' process-global selection to one user), the worker reports into its own
 *  result file when imsg-read ends, and only the collector turns that into state.json. */
export function startReadAction(chat: string, unread: boolean, seen: string, attempts: number, args: string[], now = Date.now()): boolean {
  clearReadAction();
  const marker: ReadAction = { chat, unread, seen, attempts, token: randomUUID(), startedAt: now };
  if (!saveReadAction(marker)) return false;
  try {
    const child = spawn(process.execPath, [import.meta.path, "--read-worker", marker.token, "--", ...args],
      { detached: true, stdio: "ignore" });
    child.on("error", () => { /* the deadline turns a worker that never ran into a retry */ });
    child.unref();
    const pidStart = child.pid ? processStartTime(child.pid) : "";
    // Without this the marker still works, on the deadline alone.
    if (pidStart) saveReadAction({ ...marker, pid: child.pid, pidStart });
    return true;
  } catch {
    clearReadAction();
    return false;
  }
}

/** The worker half: run imsg-read (its 180 s timeout is its own), then report. */
export function runReadWorker(token: string, args: string[]): number {
  if (!["--all", "--unread", "--chat"].includes(args[0] ?? "")) return 2;
  const result = runReadAction(args);
  // A marker that was replaced or cleared while this ran belongs to someone else.
  if (loadReadAction()?.token === token) {
    writeAtomic(donePath(READ_ACTION_PATH, token), { ok: result.ok, error: result.error, at: Date.now(),
      ...(result.unsupported ? { unsupported: true } : {}) });
  }
  return 0;
}

function sleepMs(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** hide_spam / hide_unknown in bridge.conf, read the way the shim reads them (comments and
 *  white space dropped, quotes stripped, the last line for a key wins, on|yes|true|1). The
 *  shim turns them into flags on EVERY imsg call, `read-state` included, so with either on
 *  the Mac's unread snapshot is silent about those senders. Not tapback-actions' confOn:
 *  that module brings the emoji catalogue, and this runs on every poll. */
export function hidesSenders(path = BRIDGE_CONF): boolean {
  const on = confSwitches(path);
  return on("hide_spam") || on("hide_unknown");
}

/** Unknown senders are "Hidden", and security codes are offered. Then a stranger's message is still asked for, and
 *  looked at for a code only: of one Mac's 104 codes in three months, 90 came from a sender it did not know. */
export function codesOnlyFromStrangers(path = BRIDGE_CONF): boolean {
  const on = confSwitches(path);
  return on("hide_unknown") && on("otp_autofill");
}

function confSwitches(path: string): (key: string) => boolean {
  const value: Record<string, string> = {};
  try {
    for (const raw of readFileSync(path, "utf8").split("\n")) {
      const line = raw.replace(/#.*/, "").replace(/\s+/g, "");
      const eq = line.indexOf("=");
      if (eq < 0) continue;
      value[line.slice(0, eq)] = line.slice(eq + 1).replace(/^["']/, "").replace(/["']$/, "").toLowerCase();
    }
  } catch { return () => false; }
  return (key) => ["on", "yes", "true", "1"].includes(value[key] ?? "");
}

/** How many conversations the Mac itself still counts unread, or undefined when this poll
 *  cannot say. "ALL CAUGHT UP" in Blip is not the same thing: under the default
 *  push_read=all a conversation read in Blip is still unread on the Mac and the phone, and
 *  under push_read=thread a service conversation that cannot be opened one at a time keeps
 *  only a local read mark. Mark-all is the gesture that reaches both, so the view offers it
 *  while this is above zero, and takes the link away when the Mac has nothing left. With
 *  senders hidden the snapshot leaves them out, so there is no saying: undefined keeps the
 *  link, as a missing snapshot does. */
export function macUnreadCount(snapshot: ReadSnapshot | null, hidden: boolean): number | undefined {
  if (!snapshot || hidden) return undefined;
  let n = 0;
  for (const row of Object.values(snapshot)) if (row.unread > 0) n++;
  return n;
}

/** The complete unread snapshot. It runs on EVERY poll, so it rides the persistent
 *  channel like `recent` does: one-shot it paid a Python start and a database open
 *  (~90 ms) on top of the query. A channel answer of 64 means the Mac's `serve`
 *  predates `read-state` (the client was updated before the bridge); ask one-shot
 *  instead of reporting the snapshot unavailable. */
/** `mac`, when given, also learns what else the Mac says in that answer: `screening`, Messages' own
 *  "Screen unknown senders" switch. An older bridge does not say, and then it stays unset. */
export function fetchReadSnapshot(runner = spawnSync, mac: { screening?: boolean } = {}): ReadSnapshot | null {
  try {
    const argv = ["--json", "read-state"];
    const opts = { timeout: 20000, maxBuffer: 16 * 1024 * 1024 };
    let r = bridgeRun(argv, runner, opts);
    if (r.status === 64) {
      const slow = runner(shimPath("imsg"), argv, { encoding: "utf8", ...opts });
      r = { status: slow.status, stdout: String(slow.stdout ?? ""), stderr: String(slow.stderr ?? "") };
    }
    if (r.status !== 0) return null;
    const said = JSON.parse(String(r.stdout));
    if (typeof said?.screening === "boolean") mac.screening = said.screening;
    return parseReadSnapshot(said);
  } catch { return null; }
}

// ---------------------------------------------------------------- Mac login session

/** Is anyone logged in at the gateway Mac's screen? Sends cannot start Messages without a
 *  GUI session (Launch Services error -10810, the 10 Nov WindowServer crash), while reads
 *  keep working, so Blip used to find out only when a send failed. The answer is remembered
 *  for a few seconds in its own file: no message content, just a state and a clock. */
export const MAC_SESSION_PATH = `${HOME}/.local/state/blip/mac-session.json`;
export type MacSession = "ok" | "signed-out" | "unknown";
export const MAC_SESSION_FRESH_MS = 20_000;

/** "unknown" is the default for anything that is not a clear yes or no: an older bridge, an
 *  unreadable reply, a probe that could not run. Only a definite `gui:false` says signed-out,
 *  because a banner that cries wolf is worse than none. */
export function parseMacSession(stdout: string): MacSession {
  try {
    const v = JSON.parse(stdout);
    if (!v || v.version !== 1) return "unknown";
    return v.gui === true ? "ok" : v.gui === false ? "signed-out" : "unknown";
  } catch { return "unknown"; }
}

export function fetchMacSession(runner = spawnSync): MacSession {
  try {
    const r = bridgeRun(["--json", "session"], runner, { timeout: 8000, maxBuffer: 4096 });
    return r.status === 0 ? parseMacSession(String(r.stdout)) : "unknown";
  } catch { return "unknown"; }
}

export function checkMacSession(runner = spawnSync, path = MAC_SESSION_PATH, now = Date.now()): MacSession {
  try {
    const c = JSON.parse(readFileSync(path, "utf8"));
    if (typeof c?.at === "number" && now - c.at >= 0 && now - c.at < MAC_SESSION_FRESH_MS &&
        (c.state === "ok" || c.state === "signed-out" || c.state === "unknown")) return c.state;
  } catch { /* no cache, or one that is not ours: ask */ }
  const state = fetchMacSession(runner);
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const temp = `${path}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify({ state, at: now }), { mode: 0o600 });
    renameSync(temp, path);
    sweepStaleTemps(path);
  } catch { /* an unwritable cache only costs one more probe */ }
  return state;
}

/** A failed or overtaken bulk read may only retry the conversations and
 * timestamps the original click covered. Later explicit gestures win,
 * including aliases. `force` expands even an unattempted (`attempts === 0`)
 * mark-all when a newer unread arrived before it could run. */
export function expandFailedMarkAll(
  pending: ReadIntents,
  snapshot: ReadSnapshot,
  force = false,
  chatAliases: Record<string, string> = {},
): ReadIntents {
  const all = pending["*"];
  if (!all || (!force && all.attempts === 0) || !all.seen) return pending;
  const next = { ...pending };
  delete next["*"];
  const unaddressable: string[] = [];
  const scope = all.chats ? new Set(all.chats) : null;
  const clusters = new Map<string, { ids: Set<string>; unread: number; latest: string }>();
  for (const [chat, row] of Object.entries(snapshot)) {
    const canon = chatAliases[chat] ?? chat;
    let cluster = clusters.get(canon);
    if (!cluster) {
      cluster = { ids: new Set([canon, ...aliasesOf(chatAliases, canon)]), unread: 0, latest: "" };
      clusters.set(canon, cluster);
    }
    cluster.ids.add(chat);
    for (const a of row.aliases ?? []) cluster.ids.add(a);
    cluster.unread += row.unread;
    if (row.latest > cluster.latest) cluster.latest = row.latest;
  }
  const { chats: _scopedChats, ...base } = all;
  const unselectable = new Set(spamChatIds(snapshot));
  for (const [canon, cluster] of clusters) {
    if ((scope && ![...cluster.ids].some(id => scope.has(id))) || cluster.unread === 0 ||
        cluster.latest > all.seen || [...cluster.ids].some(id => next[id])) continue;
    if (!macCanSelect(canon, unselectable)) {
      // Business/service identifiers, and conversations Messages keeps in its
      // Spam list, cannot be opened by --chat. Keep the
      // original bounded suppression until the Mac confirms they are read.
      unaddressable.push(canon);
      continue;
    }
    // A missing menu only affects bulk reads. Each addressable cluster
    // gets its own bounded --through retry without the bulk cooldown.
    next[canon] = all.unsupported
      ? { unread: all.unread, seen: cluster.latest, attempts: 0, retryAt: 0 }
      : { ...base, seen: cluster.latest };
  }
  if (unaddressable.length) {
    next["*"] = { unread: false, seen: all.seen, attempts: all.attempts, retryAt: 0, chats: unaddressable };
  }
  return next;
}

export function collect(deep: boolean, markRead = false, readChat = "", seenTs = "", unreadChat = "", explicitRead = false, tellLate = false): BlipOutput {
  if (seenTs && !validReadStamp(seenTs)) throw new Error("invalid read timestamp");
  // When this POLL ran — the output's own metadata, not a message stamp.
  // Distinct from nowTs() below, which is the clock message stamps are
  // measured against and therefore has to be in the wire format.
  const producedAt = new Date().toISOString();
  const markThrough = markRead ? nowTs() : "";
  const state = loadState();
  const readPush = pushReadPolicy();
  let pendingReads = readPush === "off" ? {} : { ...state.pendingReads };
  // As the last snapshot left it; refreshed below the moment this poll's arrives.
  let unselectable: ReadonlySet<string> = new Set(state.unselectable ?? []);
  // Persist explicit intent before any network call. An offline click survives
  // the collector exiting and is retried after reconnection.
  if (readPush !== "off") {
    // Stamp the click. Attempt --all once; failed/interrupted attempts become
    // timestamp-bounded per-chat retries, so newer arrivals stay unread.
    if (markRead) pendingReads = queueReadIntent(pendingReads, "*", false, markThrough);
    if (unreadChat && macCanSelect(unreadChat, unselectable)) pendingReads = queueReadIntent(pendingReads, unreadChat, true);
    if ((explicitRead || (readPush === "thread" && (state.unreadCounts[readChat] ?? 0) > 0)) && readChat && readChat !== unreadChat && macCanSelect(readChat, unselectable)) pendingReads = queueReadIntent(pendingReads, readChat, false, seenTs);
  }
  if (JSON.stringify(pendingReads) !== JSON.stringify(state.pendingReads ?? {}) &&
      !saveState({ ...state, pendingReads })) {
    throw new Error("state write failed; read action was not queued");
  }
  // Fold in a finished action BEFORE anything reads the queue. `base` is the state
  // the result is saved into; the marker goes only after that save succeeded.
  // Returns the action still outstanding, or null when the next one may start.
  let syncError = "";
  let settledErrorChat = "";
  const settle = (base: BlipState): ReadAction | null => {
    const action = loadReadAction();
    if (!action) return null;
    const r = settleReadAction(pendingReads, action, Date.now());
    if (!r.settled) return action;
    pendingReads = r.pending;
    if (r.error) {
      syncError = r.error;
      settledErrorChat = action.chat;
    }
    if (!saveState({ ...base, pendingReads })) {
      syncError = "read acknowledgement could not be saved; will verify again";
      return action;
    }
    clearReadAction();
    return null;
  };
  const outstanding = readPush === "off" ? null : settle(state);
  const hasNewerUnread = (snapshot: ReadSnapshot, seen: string) =>
    Boolean(seen) && Object.values(snapshot).some(r => r.unread > 0 && r.latest > seen);
  const mac: { screening?: boolean } = {};
  const remoteReads = fetchReadSnapshot(spawnSync, mac);
  if (remoteReads) unselectable = new Set(spamChatIds(remoteReads));
  // as the Mac stood when this poll asked: a push this poll starts shows in the next one,
  // which the watcher brings within a second (a read on the Mac writes chat.db)
  const macUnread = macUnreadCount(remoteReads, hidesSenders());
  // Per-chat catch-up. A single global oldest-unread cutoff made every poll
  // walk the whole history; windowCutoff stays at the watermark and stale
  // chats are fetched on their own below.
  const cutoff = windowCutoff(state);
  const fetched = fetchMessagesAfter(cutoff, deep ? DEEP_WINDOW : POLL_WINDOW);

  if (!fetched.ok) {
    return {
      ok: false,
      online: fetched.online,
      error: fetched.error,
      ts: producedAt,
      unread: 0,
      threads: [],
      toast: [],
      failures: [],
      links: [],
      persisted: true,
      // Reported on the failure path too: it comes from a local file, needs no
      // Mac, and "why are reads not reaching my phone" is asked precisely when
      // something is broken. Without it `status` says read_push=? exactly then.
      readPush: pushReadPolicy(),
      // The widget guards both with Array.isArray/=== true, so these were never
      // a crash — but BlipOutput declares them required and this return did not
      // carry them, so the type was lying about the failure path.
      codes: [],
      deep: false,
    };
  }

  // Reconcile every outstanding unread the window did not reach, one bounded
  // fetch per conversation, oldest boundary first. A chat left unverified — the
  // fetch failed, the conversation has more rows than the limit, or it sat past
  // the per-poll cap — keeps the count it already had (never fewer), which is
  // what the capped global walk did for the same chats before.
  const blocked = buildBlockedSet(loadBlocklist());
  const stale = staleUnreadChats(state.unreadOldest, state.unreadCounts, minTs(fetched.msgs, ""))
    .filter((chat) => !isBlockedChatId(chat, blocked, state.chatAliases));
  const unverified = new Set<string>(stale.slice(CATCHUP_MAX_CHATS));
  let caughtUp = fetched.msgs;
  for (const chat of stale.slice(0, CATCHUP_MAX_CHATS)) {
    const rows = fetchChatBack(chat, state.unreadOldest[chat] ?? "");
    if (!rows.ok) { unverified.add(chat); continue; }
    caughtUp = mergeCatchupRows(caughtUp, rows.msgs);
    if (rows.capped) unverified.add(chat);
  }

  const highest = maxTs(fetched.msgs, state.watermark);
  // A message can carry a FUTURE timestamp (timezone skew — a "Sep 1
  // 08:53" birthday text arrived Aug 31 morning). A read mark taken from
  // the GLOBAL max therefore poisoned unrelated threads: anything arriving
  // before that future instant could never badge. So the global mark is
  // clamped to the local clock, and each chat that reaches past it gets a
  // PER-CHAT mark at its own max — every visible message is covered,
  // nothing beyond now leaks onto other threads.
  const now = nowTs();
  const chatMax: Record<string, string> = {};
  for (const m of fetched.msgs) {
    if (m.scheduled === true) continue;   // a queued Send Later is not seen yet
    const c = chatKey(m);
    if (!chatMax[c] || m.ts > chatMax[c]!) chatMax[c] = m.ts;
  }
  // Fetch raw chat metadata first so chatAliases is fresh BEFORE mutelist,
  // blocklist, readChat, and unreadChat run.
  const rawListed = (deep || fetched.capped) ? fetchChats() : null;
  const chatAliases = { ...(rawListed ? aliasesFromChats(rawListed) : state.chatAliases) };
  for (const [chat, row] of Object.entries(remoteReads ?? {})) {
    // read_state.py clusters 1:1 DMs only and emits retired group rows as
    // top-level keys with aliases:[]; never wipe group aliases from imsg chats.
    if (isGroupChat(chat)) continue;
    delete chatAliases[chat];
    for (const alias of row.aliases ?? []) chatAliases[alias] = chat;
  }
  // A snapshot taken while a worker is running can reflect the state BEFORE
  // that action. It cannot acknowledge a later, opposite gesture. Keep polling
  // the inbox, but wait for a post-action snapshot to reconcile the queue.
  if (remoteReads && !outstanding) {
    // Per-chat expansion opens each conversation on the Mac (--chat brings
    // Messages forward). Only push_read=thread promises that; under `all` a
    // failed mark-all stays one bounded --all (and drops if newer mail arrived
    // so an unbounded --all never wipes post-click unreads).
    const bulk = pendingReads["*"];
    if (bulk) {
      const newer = hasNewerUnread(remoteReads, bulk.seen);
      if (readPush === "thread" && (bulk.attempts > 0 || newer)) {
        pendingReads = expandFailedMarkAll(pendingReads, remoteReads, newer, chatAliases);
      } else if (readPush === "all" && newer) {
        const next = { ...pendingReads };
        delete next["*"];
        pendingReads = next;
      }
    }
    pendingReads = reconcileReadIntents(pendingReads, remoteReads, chatAliases);
    if (settledErrorChat && !(settledErrorChat in pendingReads)) {
      syncError = "";
    }
  }
  const canonReadChat = readChat ? (chatAliases[readChat] ?? readChat) : "";
  const canonUnreadChat = unreadChat ? (chatAliases[unreadChat] ?? unreadChat) : "";

  // Badge counts against readMark (what the user has seen); toasts fire against
  // watermark (what the collector has seen). See BlipState.
  const readMark = markRead ? (highest <= markThrough ? highest : markThrough) : state.readMark;
  // Opening one conversation clears only that thread's dot — marked with
  // THAT chat's newest ts, never the global max.
  // Under thread sync, confirmed Mac state replaces historical local marks for
  // chats that Messages can push; non-pushable chats keep local readMarks.
  // Under push_read=all, keep unreadSince while Mac shows unread or push is
  // pending, and retire it once the Mac reports unread === 0.
  const readMarks = remoteReads && readPush === "thread"
    ? Object.fromEntries(Object.entries(state.readMarks).filter(([chat]) => !macCanSelect(chat, unselectable)))
    : { ...state.readMarks };
  const unreadSince: Record<string, string> = remoteReads && readPush === "thread"
    ? Object.fromEntries(Object.entries(state.unreadSince).filter(([chat]) => !macCanSelect(chat, unselectable)))
    : { ...state.unreadSince };
  // An intent queued before the Mac's snapshot said Messages cannot select its
  // conversation can never land: it would retry every two minutes for good and keep
  // the red banner up. It becomes the local mark such a conversation keeps instead,
  // so the dot stays exactly as the reader left it. Not while its worker runs.
  for (const [chat, intent] of Object.entries(pendingReads)) {
    if (chat === "*" || !canPushChat(chat) || macCanSelect(chatAliases[chat] ?? chat, unselectable)) continue;
    if (outstanding && outstanding.chat === chat) continue;
    if (intent.unread) {
      unreadSince[chat] ||= stampBefore(now) || now;
      delete readMarks[chat];
    } else if (intent.seen && (readMarks[chat] ?? "") < intent.seen) {
      readMarks[chat] = intent.seen;
    }
    const next = { ...pendingReads };
    delete next[chat];
    pendingReads = next;
    if (settledErrorChat === chat) syncError = "";
  }
  if (remoteReads && readPush === "all") {
    for (const c of Object.keys(unreadSince)) {
      const canon = chatAliases[c] ?? c;
      const pendingUnread = Boolean(pendingReads[c]?.unread || pendingReads[canon]?.unread);
      const row = remoteReads[c] ?? remoteReads[canon];
      if (!pendingUnread && macCanSelect(canon, unselectable) && row && row.unread === 0) {
        delete unreadSince[c];
      }
    }
  }
  if (markRead) {
    for (const [c, ts] of Object.entries(chatMax)) {
      // A row arriving during this fetch must survive the next poll too.
      if (remoteReads && ts > markThrough) continue;
      readMarks[c] = ts > markThrough ? ts : markThrough;
    }
    for (const c of Object.keys(unreadSince)) delete unreadSince[c];
  }
  if (canonUnreadChat) {
    const cluster = [...new Set([canonUnreadChat, unreadChat, ...aliasesOf(chatAliases, canonUnreadChat)])].filter(Boolean);
    const inbound = cluster.map((c) => lastInboundTs(fetched.msgs, c)).filter(Boolean).sort().at(-1) || "";
    const clusterMax = cluster.map((c) => chatMax[c] || "").filter(Boolean).sort().at(-1) || "";
    const pivot = inbound || clusterMax || now;
    const since = stampBefore(pivot) || "1970-01-01T00:00:00Z";
    for (const a of cluster) {
      unreadSince[a] = since;
      delete readMarks[a];
    }
  }
  if (canonReadChat && canonReadChat !== canonUnreadChat) {
    const cluster = [...new Set([canonReadChat, readChat, ...aliasesOf(chatAliases, canonReadChat)])].filter(Boolean);
    const own = cluster.map((c) => chatMax[c] ?? "").filter(Boolean).sort().at(-1) || "";
    const mark = seenTs !== "" ? seenTs : (own > now ? own : now);
    for (const a of cluster) {
      delete unreadSince[a];
      if (mark > (readMarks[a] ?? "")) readMarks[a] = mark;
    }
  }
  // Group metadata is ~1000 rows; refresh it only on a deep (panel) fetch, or for a group made
  // since the last one, and keep the last good copy if the lookup fails.
  const groups = (deep || newGroupWrote(fetched.msgs, state.watermark, state.groups, chatAliases, state.seenRow) ? fetchGroups() : null)
    ?? state.groups;
  // persist only on two independent twins; one may be a coincidence (#6)
  const selfChats = [...new Set([...state.selfChats, ...detectSelfChats(fetched.msgs, 2)])];
  // The mute list cuts here, upstream of every count: a muted conversation is
  // absent from the ledger, the thread list and the toasts alike, exactly as
  // if the Mac had never received it. Read fresh each poll, like the allowlist.
  const mute = loadMutelist();
  // The catch-up rows join HERE, where the ledger is counted — not in the
  // watermark, the failure ring or the toast gates above: every one of them is
  // older than the watermark by construction, and a message that scrolled out
  // of the window months ago must not toast now.
  const deduped = dedupeSelfEcho(caughtUp, selfChats);
  const { muted: mutedRaw, muteKey } = resolveMuted(deduped, mute, state);
  const mutedSet = new Set<string>(mutedRaw);
  for (const m of mutedRaw) {
    const canon = chatAliases[m] ?? m;
    mutedSet.add(canon);
    for (const a of aliasesOf(chatAliases, canon)) mutedSet.add(a);
  }
  const muted = [...mutedSet];
  const msgs = dropBlockedMessages(dropMuted(deduped, muted), blocked, chatAliases);
  let exactCounts = unreadCounts(msgs, state.readMark, readMarks, selfChats, unreadSince);
  let exactOldest = unreadOldest(msgs, state.readMark, readMarks, selfChats, unreadSince);
  // Deep runs complete the sidebar from `imsg chats`. A capped catch-up
  // needs that list too: otherwise a chat hide_spam dropped in SQL is
  // restored from the ledger (Astra B#3) and pins every later poll.
  const listed = rawListed
    ? dropBlockedChats(dropMutedChats(rawListed, mute, muted), blocked)
    : null;
  if (fetched.capped) {
    const inWindow = new Set(msgs.map(chatKey));
    const kept = keepCappedUnread(
      exactCounts, exactOldest,
      state.unreadCounts, state.unreadOldest,
      inWindow, visibleLedgerChats(msgs, listed),
    );
    exactCounts = kept.counts;
    exactOldest = kept.oldest;
  }
  if (unverified.size) {
    const kept = keepUnverifiedUnread(
      exactCounts, exactOldest, state.unreadCounts, state.unreadOldest, unverified,
    );
    exactCounts = kept.counts;
    exactOldest = kept.oldest;
  }
  if (markRead) {
    exactCounts = {};
    exactOldest = {};
  }
  // Per-chat counts were already calculated through --seen above. Do not
  // zero them wholesale: that would hide arrivals newer than the rendered view.
  // Prune per-thread marks the global mark (or confirmed Mac read) has overtaken:
  // they no longer affect any count and would otherwise accumulate forever.
  for (const [chat, ts] of Object.entries(readMarks)) {
    const canon = chatAliases[chat] ?? chat;
    if (isBlockedChatId(chat, blocked, chatAliases)) {
      delete readMarks[chat];
      continue;
    }
    if (!remoteReads && ts <= readMark) {
      delete readMarks[chat];
    } else if (remoteReads && readPush !== "thread" && ts <= readMark) {
      delete readMarks[chat];
    } else if (remoteReads) {
      const cluster = [...new Set([canon, chat, ...aliasesOf(chatAliases, canon)])];
      const clusterRows = cluster.map((id) => remoteReads[id]).filter((r): r is RemoteRead => Boolean(r));
      if (clusterRows.length > 0 && clusterRows.every((r) => r.unread === 0 && r.latest <= ts)) {
        delete readMarks[chat];
      }
    }
  }
  const windowThreads = buildThreads(msgs, readMark, readMarks, groups, exactCounts, unreadSince);
  // A shallow poll returns the window's rows; the widget keeps its last
  // complete list in memory (it skips identical assignments anyway).
  const chats = deep ? listed : null;
  const pins = chats ? pinsFromChats(chats) : { ...state.pins };
  for (const pChat of Object.keys(pins)) {
    if (isBlockedChatId(pChat, blocked, chatAliases)) delete pins[pChat];
  }
  // Purge blocked chats from pendingReads and unreadSince so blocked threads
  // never retry on the Mac forever.
  for (const key of Object.keys(pendingReads)) {
    if (key !== "*" && isBlockedChatId(key, blocked, chatAliases)) {
      const next = { ...pendingReads };
      delete next[key];
      pendingReads = next;
    }
  }
  if (pendingReads["*"]?.chats) {
    const kept = pendingReads["*"].chats.filter((c) => !isBlockedChatId(c, blocked, chatAliases));
    if (kept.length === 0) {
      const next = { ...pendingReads };
      delete next["*"];
      pendingReads = next;
    } else if (kept.length !== pendingReads["*"].chats.length) {
      pendingReads = { ...pendingReads, "*": { ...pendingReads["*"], chats: kept } };
    }
  }
  for (const key of Object.keys(unreadSince)) {
    if (isBlockedChatId(key, blocked, chatAliases)) delete unreadSince[key];
  }
  if (remoteReads) {
    exactCounts = {};
    exactOldest = {};
    const bulk = pendingReads["*"];
    const bulkScope = bulk?.chats ? new Set(bulk.chats) : null;
    for (const [chat, row] of Object.entries(remoteReads)) {
      if (selfChats.includes(chat) || muted.includes(chat) || mute.includes(chat)
          || isBlockedChatId(chat, blocked, chatAliases)) continue;
      const canonical = chatAliases[chat] ?? chat;
      if (selfChats.includes(canonical) || muted.includes(canonical) || mute.includes(canonical)
          || isBlockedChatId(canonical, blocked, chatAliases)) continue;
      if (row.unread > 0) {
        exactCounts[chat] = row.unread;
        exactOldest[chat] = row.oldest;
      }
      const reading = canonical === canonReadChat && canonReadChat !== canonUnreadChat;
      // Compare to the visible snapshot BEFORE advancing any read mark. An
      // unseen inbound must keep its dot and must not be cleared on the Mac.
      if (reading && readPush === "thread" && row.unread > 0 && seenTs && row.latest <= seenTs && macCanSelect(canonReadChat, unselectable)) {
        pendingReads = queueReadIntent(pendingReads, canonReadChat, false, seenTs);
      }
      const intent = pendingReads[canonical] ?? pendingReads[chat] ??
        (bulk && (!bulkScope || bulkScope.has(chat)) ? bulk : undefined);
      const localMark = readMarks[chat] || readMarks[canonical] || "";
      const forcedUnread = Boolean(unreadSince[chat] || unreadSince[canonical] || intent?.unread);
      if ((markRead && row.latest <= markThrough) || (reading && seenTs && row.latest <= seenTs) ||
          // Outside per-thread sync, the global mark is what mark-all and the
          // first-run adoption write. It covers chats the recent window never
          // fetched, including when the Mac push failed or push_read is off.
          // Exempt explicit Mark as Unread (forcedUnread) so it survives Poll 2
          // under push_read=all.
          (readPush !== "thread" && !forcedUnread && row.latest <= readMark) ||
          ((readPush !== "thread" || !macCanSelect(canonical, unselectable)) && localMark && row.latest <= localMark) ||
          (intent && !intent.unread && intent.seen !== "" && row.latest <= intent.seen)) {
        delete exactCounts[chat]; delete exactOldest[chat];
      }
    }
  } else if (readPush === "thread" && canonReadChat && macCanSelect(canonReadChat, unselectable) && canonReadChat !== canonUnreadChat) {
    // Older/offline bridges still retain the transition until it is verified.
    const before = unreadCounts(msgs, state.readMark, state.readMarks, selfChats, state.unreadSince);
    if (seenTs && lastInboundTs(msgs, canonReadChat) > seenTs) {
      delete pendingReads[canonReadChat];
    } else if ((before[canonReadChat] ?? 0) > 0 || (state.unreadCounts[canonReadChat] ?? 0) > 0) {
      pendingReads = queueReadIntent(pendingReads, canonReadChat, false, seenTs);
    }
  }
  exactCounts = foldChatRecord(exactCounts, chatAliases, (a, b) => a + b);
  exactOldest = foldChatRecord(exactOldest, chatAliases, (a, b) => (a < b ? a : b));
  // A manual unread is a floor on the conversation total, not an extra
  // inbound message per phone number or email address in that conversation.
  const ensureUnread = (chat: string, since: string) => {
    const canonical = chatAliases[chat] ?? chat;
    if (mutedSet.has(canonical) || mute.includes(canonical) || selfChats.includes(canonical)) return;
    exactCounts[canonical] = Math.max(1, exactCounts[canonical] ?? 0);
    exactOldest[canonical] ||= since || now;
  };
  if (!remoteReads && canonUnreadChat) ensureUnread(canonUnreadChat, unreadSince[canonUnreadChat]!);
  if (readPush === "off" || (readPush === "all" && !remoteReads)) {
    for (const [chat, since] of Object.entries(unreadSince)) ensureUnread(chat, since);
  } else {
    for (const [chat, since] of Object.entries(unreadSince)) {
      if (!macCanSelect(chatAliases[chat] ?? chat, unselectable)) ensureUnread(chat, since);
    }
  }
  for (const [chat, intent] of Object.entries(pendingReads)) {
    if (intent.unread) ensureUnread(chat, unreadSince[chat] || now);
  }
  for (const chat of Object.keys(exactCounts)) {
    if (isBlockedChatId(chat, blocked, chatAliases)) {
      delete exactCounts[chat];
      delete exactOldest[chat];
    }
  }
  const foldedWindow = foldThreadAliases(windowThreads, chatAliases)
    .filter((t) => !isBlockedChatId(t.chat, blocked, chatAliases))
    .map(t => ({ ...t, unread: exactCounts[t.chat] ?? 0 }));
  // A deep list replaces both maps. A shallow poll only moves chats it can see,
  // and a chat already filed in Messages stays there.
  const priorFolders = validFolders(state.folders);
  const priorInbox = validInbox(state.inboxIds);
  const listedFolders = chats ? foldersFromChats(chats) : null;
  const remembered = listedFolders ?? rememberFolders(priorFolders, priorInbox, foldedWindow, chatAliases);
  const folderMap = remembered.folders;
  const inboxIds = remembered.inbox;
  const alertsOff = messagesMutedIds(listed, state.alertsOff ?? [])
    .filter((c) => !isBlockedChatId(c, blocked, chatAliases));
  const threads = chats
    ? mergeChats(foldedWindow, chats, groups, exactCounts)
    : applyAlertsOff(applyPins(applyFolders(foldedWindow, folderMap, inboxIds), pins), alertsOff);
  // The conversation on screen covers its alias rows, exactly as the read
  // marks above do: a message arriving under a retired chat row is the same
  // conversation you are looking at.
  const readingNow = canonReadChat ? [canonReadChat, ...aliasesOf(chatAliases, canonReadChat)] : [];
  const quiet = new Set(wholeConversations(alertsOff, chatAliases));
  const previews = notifyPreview();
  const toast = labelToasts(selectToasts(msgs, state.watermark, loadAllowlist(), state.toasted, readingNow,
    { all: notifyAll(), deny: wholeConversations(loadDenylist(), chatAliases), self: selfChats,
      folder: (chat) => folderOf(chat, folderMap, chatAliases) }, state.seenRow)
    .filter((t) => !quiet.has(t.chat)), threads, chatAliases, previews !== "off" ? msgs : [], previews === "keep");
  const mine = dropBlockedMessages(fetched.msgs, blocked, chatAliases);
  const failures = selectFailures(mine, state.toasted, now);
  const late = tellLate ? selectLate(mine, state.toasted, now) : { notices: [], keys: [] };
  const links = selectIncomingLinks(msgs, state.watermark, state.toasted, selfChats, state.seenRow)
    .filter((l) => !inOtherFolder(l.chat, folderMap, chatAliases));
  // The mute list again, over these rows: `muted` is worked out from what is in the list, and they are not.
  const hidden = codesOnlyFromStrangers() ? fetchStrangersForCodes() : [];
  const strangers = dropBlockedMessages(dropMuted(hidden, [...muted, ...mutedChats(hidden, mute)]), blocked, chatAliases);
  const codes = selectCodes(strangers.length > 0 ? [...msgs, ...strangers] : msgs, state.watermark, state.toasted, selfChats, Date.now(), state.seenRow);
  // Header/badge count conversations with a blue dot, not inbound rows.
  // Two chats with two unread messages each used to say "4 UNREAD".
  const unread = inboxUnread(exactCounts, folderMap, chatAliases);

  // Both marks advance only on a good fetch, so an outage cannot silently
  // swallow the messages that arrived during it.
  // A row dated tomorrow (tz skew) must not become the mark everything is
  // measured against — nothing would badge or toast until "tomorrow" (Astra B#4).
  const highestNow = highest <= now ? highest : now;
  const nextState: BlipState = {
    pendingReads,
    watermark: highestNow,
    // This poll's own highest, never the highest ever: another Mac's database counts from somewhere else.
    seenRow: newestRow(fetched.msgs) ?? state.seenRow,
    // First ever run: adopt the current high-water rather than reporting the
    // whole preview window as unread the moment the plugin is installed.
    readMark: !markRead && state.readMark === "" ? highestNow : readMark,
    unreadCounts: exactCounts,
    unreadOldest: exactOldest,
    unreadInitialized: true,
    selfChats,
    readMarks,
    unreadSince,
    groups,
    chatAliases,
    pins,
    alertsOff,
    mutedChats: muted.slice(0, 4000),
    muteKey,
    unselectable: [...unselectable],
    ...(Object.keys(folderMap).length > 0 ? { folders: folderMap } : {}),
    ...(inboxIds.length > 0 ? { inboxIds } : {}),
    toasted: [...state.toasted.filter((k) => !late.keys.includes(k)), ...toast.map((t) => t.key), ...failures.map((f) => f.key),
      ...links.map((l) => l.key), ...codes.map((c) => c.key), ...late.keys],
  };
  const persisted = saveState(nextState);

  // The action itself runs in its own process (startReadAction), so one hung Mac
  // call cannot stall polling. This collector is still the only writer of
  // state.json: it persists the attempt BEFORE the action starts and folds the
  // result in when it is done, here or on a later poll. One action at a time.
  if (persisted && readPush !== "off") {
    if (!settle(nextState) && !outstanding) {
      // An attempted bulk action needs a complete snapshot before it can be
      // expanded (push_read=thread) or retried safely (push_read=all, only
      // when no unread newer than all.seen has arrived). Never repeat an
      // unbounded --all blindly or over newer arrivals.
      const all = pendingReads["*"];
      const canRunBulk = Boolean(
        all && !all.chats && (
          (all.attempts === 0 && (markRead || remoteReads)) ||
          (readPush === "all" && remoteReads && !hasNewerUnread(remoteReads, all.seen))
        ),
      );
      const candidates = canRunBulk ? [["*", all!] as const]
        : all && !all.chats ? [] : Object.entries(pendingReads).filter(([chat]) => chat !== "*");
      const due = candidates.filter(([, r]) => r.retryAt <= Date.now())
        .sort((a, b) => a[1].retryAt - b[1].retryAt)[0];
      if (due) {
        const [chat, intent] = due;
        // Persist the attempt before touching Messages. An interrupted --all
        // must also resume as bounded per-chat work, never another --all.
        pendingReads[chat] = retryReadIntent(intent, Date.now());
        if (!saveState({ ...nextState, pendingReads })) {
          syncError = "read attempt could not be saved; action was not started";
        } else {
          const args = chat === "*" ? ["--all"]
            : [intent.unread ? "--unread" : "--chat", chat,
              ...(!intent.unread && intent.seen ? ["--through", intent.seen] : [])];
          const started = Date.now();
          if (!startReadAction(chat, intent.unread, intent.seen, pendingReads[chat]!.attempts, args, started)) {
            syncError = "read action could not be started; will retry";
          } else {
            // Same-poll outcome for the common case; a slow one is picked up later.
            const until = started + readActionGraceMs();
            for (;;) {
              if (!settle(nextState) || Date.now() >= until) break;
              sleepMs(50);
            }
          }
        }
      }
    }
  }
  const syncStatus = classifyReadSync({ persisted, remoteReads, pendingReads, syncError });
  const staying = (list: Toast[]): Toast[] => notifyStay() ? list.map((t) => ({ ...t, stay: true as const })) : list;
  return {
    ok: true,
    online: true,
    error: syncStatus.error,
    ts: producedAt,
    unread,
    unreadCounts: remoteReads ? exactCounts : undefined,
    unreadOldest: exactOldest,
    threads,
    folders: folderMap,
    inbox: inboxIds,
    // Never emit notifications that could not be committed to the dedupe ring.
    toast: persisted ? staying(toast) : [],
    failures: persisted ? staying([...failures, ...late.notices]) : [],
    links: persisted ? links : [],
    codes: persisted ? codes : [],
    persisted,
    deep: chats !== null,
    // Which reads reach the Mac. Surfaced so `status` can say it: the default
    // ("all") pushes ONLY on the mark-all gesture, so reading a conversation
    // clears it here and leaves the iPhone's badge alone — correct by design
    // and impossible to tell apart from a broken push without this (Fred,
    // 2026-09-08: "they are not marking them read on my iphone").
    readPush,
    // Cached for 20 s, so this is one probe in about four polls, not one per poll.
    macSession: checkMacSession(),
    ...(syncStatus.notice ? { readSync: syncStatus.notice } : {}),
    ...(macUnread !== undefined ? { macUnread } : {}),
    ...(mac.screening !== undefined ? { macScreening: mac.screening } : {}),
  };
}

if (import.meta.main && process.argv[2] === "--read-worker") {
  const sep = process.argv.indexOf("--");
  process.exit(runReadWorker(String(process.argv[3] ?? ""), sep > 0 ? process.argv.slice(sep + 1) : []));
} else if (import.meta.main) {
  const deep = process.argv.includes("--deep");
  const markRead = process.argv.includes("--mark-read");
  const ri = process.argv.indexOf("--read");
  let readChat = ri >= 0 ? String(process.argv[ri + 1] ?? "") : "";
  const si = process.argv.indexOf("--seen");
  const seenTs = si >= 0 ? String(process.argv[si + 1] ?? "") : "";
  const ui = process.argv.indexOf("--mark-unread");
  let unreadChat = ui >= 0 ? String(process.argv[ui + 1] ?? "") : "";
  const ai = process.argv.indexOf("--act");
  const act = ai >= 0 ? String(process.argv[ai + 1] ?? "") : "";
  const ti = process.argv.indexOf("--target");
  const actTarget = ti >= 0 ? String(process.argv[ti + 1] ?? "") : "";
  try {
    let actionError = "";
    if (act === "unread" && actTarget) unreadChat = unreadChat || actTarget;
    if (act === "read" && actTarget) readChat = readChat || actTarget;
    if (act && actTarget && act !== "unread" && act !== "read") {
      // The Mac takes one Messages action at a time. Waiting on a slow read here
      // would stall this poll for the full 60 s and then fail anyway.
      const did = readActionRunning()
        ? { ok: false, error: "Messages is still working on a read update; try again shortly" }
        : conversationAct(act, actTarget);
      if (!did.ok) {
        actionError = act === "block"
          ? `Blocked in Blip; Apple Messages sync failed: ${did.error}`
          : did.error;
      }
    }
    const out = collect(deep, markRead, readChat, seenTs, unreadChat, act === "read", process.argv.includes("--late"));
    if (actionError) out.error = actionError;
    console.log(JSON.stringify(out));
  } catch (e) {
    console.log(
      JSON.stringify({
        ok: false, online: false, error: String(e), ts: new Date().toISOString(),
        unread: 0, threads: [], toast: [], failures: [], persisted: false,
      }),
    );
  }
}
