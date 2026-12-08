// Rebuild the QML module: bun build window-keys.ts --target browser --format esm --outfile WindowKeys.mjs
/**
 * What a key does in the app window while the conversation LIST has the
 * keyboard (Jon, 2026-12-08).
 *
 * The window shows the cursor row's conversation beside the list, and opens
 * with the cursor on whoever wrote last. So typing is the start of a reply:
 * the draft takes the keyboard and the character. That leaves no room for
 * bare-letter shortcuts there. "no", "u up?" and "5 min" are replies, not New
 * Message, Mark as Unread and "open the fifth conversation". Those two actions
 * move to Ctrl; "/" stays the search key; the digits are gone from the window
 * (Ctrl+1 to Ctrl+9 open the pinned conversations already).
 *
 * The popout is not this. Its list shows no conversation to reply to and keeps
 * its single letters (handleTextKey in BlipView).
 */

// Qt::KeyboardModifier and Qt::Key, as QML hands them over in a key event.
const SHIFT = 0x02000000;
const CTRL = 0x04000000;
const ALT = 0x08000000;
const META = 0x10000000;
const KEY_SLASH = 0x2f;
const KEY_N = 0x4e;
const KEY_U = 0x55;

export type ListKeyAction = "search" | "new" | "unread" | "type" | "";
export interface ListKey { action: ListKeyAction; text: string }

const NOTHING: ListKey = { action: "", text: "" };

/** The text a key press types, "" when it types nothing a reply could start
 *  with: no text at all (arrows, F-keys), a control character (Backspace, Tab,
 *  Esc, any Ctrl+letter), or only white space. The space bar on a list is not
 *  the first word of a message. */
export function typedText(text: unknown): string {
  if (typeof text !== "string" || text === "") return "";
  if (/[\u0000-\u001f\u007f-\u009f]/.test(text)) return "";
  return text.trim() === "" ? "" : text;
}

/** One key press, by Qt key code, the text it carries and the modifiers held. */
export function windowListKey(key: unknown, text: unknown, modifiers: unknown): ListKey {
  const mods = typeof modifiers === "number" ? modifiers : 0;
  const held = mods & (CTRL | ALT | META);
  if (held === CTRL) {
    // By key code: a shortcut passed on by the compositor arrives with no text.
    if (mods & SHIFT) return NOTHING;
    if (key === KEY_N) return { action: "new", text: "" };
    if (key === KEY_U) return { action: "unread", text: "" };
    return NOTHING;
  }
  if (held !== 0) return NOTHING;   // Alt and Super chords are never typing (AltGr is neither)
  const typed = typedText(text);
  if (typed === "/" || (typed === "" && text === "" && key === KEY_SLASH && !(mods & SHIFT))) {
    return { action: "search", text: "" };
  }
  return typed === "" ? NOTHING : { action: "type", text: typed };
}

/** What the empty draft says. The hint is shown exactly when it is true: the
 *  list has the keyboard and a key typed there lands here. */
export const TYPE_TO_REPLY_HINT = "Start typing to focus and reply";
export function composePlaceholder(attachments: unknown, sendable: unknown, typeToReply: unknown): string {
  if (typeof attachments === "number" && attachments > 0) return "caption (optional) — Enter sends the file";
  if (sendable !== true) return "Read-only — group id unknown";
  return typeToReply === true ? TYPE_TO_REPLY_HINT : "iMessage";
}
