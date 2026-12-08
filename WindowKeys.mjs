// window-keys.ts
var SHIFT = 33554432;
var CTRL = 67108864;
var ALT = 134217728;
var META = 268435456;
var KEY_SLASH = 47;
var KEY_N = 78;
var KEY_U = 85;
var NOTHING = { action: "", text: "" };
function typedText(text) {
  if (typeof text !== "string" || text === "")
    return "";
  if (/[\u0000-\u001f\u007f-\u009f]/.test(text))
    return "";
  return text.trim() === "" ? "" : text;
}
function windowListKey(key, text, modifiers) {
  const mods = typeof modifiers === "number" ? modifiers : 0;
  const held = mods & (CTRL | ALT | META);
  if (held === CTRL) {
    if (mods & SHIFT)
      return NOTHING;
    if (key === KEY_N)
      return { action: "new", text: "" };
    if (key === KEY_U)
      return { action: "unread", text: "" };
    return NOTHING;
  }
  if (held !== 0)
    return NOTHING;
  const typed = typedText(text);
  if (typed === "/" || typed === "" && text === "" && key === KEY_SLASH && !(mods & SHIFT)) {
    return { action: "search", text: "" };
  }
  return typed === "" ? NOTHING : { action: "type", text: typed };
}
var TYPE_TO_REPLY_HINT = "Start typing to focus and reply";
function composePlaceholder(attachments, sendable, typeToReply) {
  if (typeof attachments === "number" && attachments > 0)
    return "caption (optional) — Enter sends the file";
  if (sendable !== true)
    return "Read-only — group id unknown";
  return typeToReply === true ? TYPE_TO_REPLY_HINT : "iMessage";
}
export {
  windowListKey,
  typedText,
  composePlaceholder,
  TYPE_TO_REPLY_HINT
};
