// settings.ts
var GAINS = [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
var toggle = (key, label, hint, more = {}) => Object.assign({ key, label, hint, kind: "switch", fallback: "off" }, more);
var BAR_CLICKS = [
  { value: "read", label: "Mark all as read" },
  { value: "refresh", label: "Refresh" },
  { value: "menu", label: "Open a menu" },
  { value: "app", label: "Open app window" },
  { value: "off", label: "Nothing" }
];
var SECTIONS = [
  { title: "Notifications", rows: [
    { key: "notify", label: "Notify me about", kind: "choice", fallback: "allowed", choices: [
      { value: "all", label: "Everyone", hint: "Every conversation, except the ones you silence. Right-click a conversation to silence it." },
      { value: "allowed", label: "People I allow", hint: "Nobody, until you turn them on. Right-click a person's conversation to allow them." }
    ] },
    { key: "notify_preview", label: "Display message contents", kind: "choice", fallback: "off", choices: [
      { value: "off", label: "Off", hint: "A notification says who wrote, not what they wrote. Open Blip to read it." },
      { value: "on", label: "On screen", hint: "Displays the message text temporarily, while the initial notification is open." },
      { value: "keep", label: "Keep", hint: "Displays the message text, and again if the notification history is replayed, which requires storing the message contents in a file on this computer." }
    ] },
    toggle("notify_stay", "Keep them up until I act", "A notification stays on screen until you click or dismiss it."),
    toggle("auto_share_links", "Pop up Share Link when a link arrives", "A QR code, and buttons to open it, copy it or send it to a device. Only while Blip is open."),
    { key: "bar_right_click", label: "Right-click on the bar icon", kind: "choice", fallback: "read", choices: BAR_CLICKS },
    { key: "bar_middle_click", label: "Middle-click on the bar icon", kind: "choice", fallback: "refresh", choices: BAR_CLICKS }
  ] },
  { title: "Senders", rows: [
    { key: "unknown_senders", label: "Unknown senders", kind: "mac", fallback: "", hint: "The Mac has not said yet which of these it is.", choices: [
      { value: "everyone", label: "Show", hint: "Shown with all other messages. Also turns screening off in Messages on the Mac, which needs Accessibility." },
      { value: "list", label: "Separate", hint: "Shown separately behind the Unknown button at the top. Also turns screening on in Messages on the Mac, which needs Accessibility." },
      { value: "out", label: "Hidden", hint: "Not listed, searched or notified about. Messages marks who is unknown even while its own screening is off. Security codes are still offered if that is on below." }
    ] },
    toggle("otp_autofill", "Offer security codes", "A code that arrives is offered at the field waiting for it."),
    toggle("hide_spam", "Keep spam out of Blip", "What Messages has put in its own Spam list; Blip does not decide what is spam. None of it is listed, searched or notified about, security codes included.")
  ] },
  { title: "Messages", note: "All of these need Accessibility for Blip on the Mac.", rows: [
    { key: "push_read", label: "Mark as read on the Mac", kind: "choice", fallback: "all", choices: [
      { value: "thread", label: "Each chat", hint: "Reading a conversation here opens it in Messages on the Mac, which marks it as read there." },
      { value: "all", label: "Mark all", hint: "Only “Mark all read” reaches the Mac. Reading one conversation here does not." },
      { value: "off", label: "Never", hint: "What you read here stays unread on the Mac." }
    ] },
    toggle("tapbacks", "Send tapbacks"),
    toggle("replies", "Send inline replies"),
    toggle("unsend", "Undo Send, for two minutes"),
    toggle("edit", "Edit messages, for fifteen minutes"),
    toggle("delete", "Delete messages"),
    toggle("icloud_attachments", "Get missing files from iCloud"),
    toggle("facetime", "FaceTime links"),
    toggle("link_card_send", "Send links with a preview")
  ] },
  { title: "Look & feel", rows: [
    {
      key: "ui_font",
      label: "Font",
      kind: "choice",
      fallback: "auto",
      choices: [{ value: "auto", label: "Messages" }, { value: "theme", label: "Omarchy" }]
    },
    {
      key: "ui_font_size",
      label: "Text size",
      kind: "number",
      fallback: "0",
      none: "Desktop",
      from: 12,
      stops: [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24]
    },
    { key: "spell", label: "Spelling", kind: "text", fallback: "en_US", hint: "Dictionaries, as in en_US,nb_NO, or off." },
    { key: "scroll_gain", label: "Wheel speed", kind: "number", fallback: "1", stops: GAINS },
    {
      key: "scroll_accel",
      label: "Wheel acceleration",
      kind: "number",
      fallback: "1",
      none: "None",
      hint: "How much further a fast spin moves.",
      stops: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    },
    toggle("smooth_scroll", "Smooth wheel scrolling"),
    { key: "touchpad_scroll_gain", label: "Touchpad speed", kind: "number", fallback: "1", stops: GAINS },
    toggle("touchpad_momentum", "Touchpad momentum", "A list coasts on after a flick."),
    toggle("typing", "Show when someone is typing", "Needs Accessibility for Blip on the Mac.")
  ] },
  { title: "Places & links", rows: [
    toggle("shared_city", "Show a friend's shared city", "From Find My on the Mac, unlocked and with Accessibility."),
    toggle("shared_place", "Show other shared places", "A named place or a street, as Find My writes it.", { needs: "shared_city" }),
    toggle("map_window", "Open addresses in a small window", undefined, { fallback: "on" }),
    toggle("track_window", "Open package links in a small window", undefined, { fallback: "on" }),
    toggle("place_search", "Suggest places for an event", "What you type as its location goes to photon.komoot.io."),
    toggle("link_previews", "Link previews", "Showing one can contact the linked site.", { fallback: "on" }),
    toggle("mac_link_cards", "Let the Mac make link cards", "Links you sent and posts on X are opened on the Mac.", { needs: "link_previews" }),
    toggle("sms_links", "Open text-message links in Blip", "Clicking “Text us” on a web page opens that number here, ready for you to write. Nothing is sent by itself. Run scripts/blip-setup once after turning this on."),
    { key: "country_code", label: "Country code", kind: "text", fallback: "1", hint: "For numbers typed without one: 1, 44, 49…" }
  ] }
];
var BY_KEY = {};
for (const section of SECTIONS)
  for (const row of section.rows)
    if (row.kind !== "mac")
      BY_KEY[row.key] = row;
BY_KEY.hide_unknown = toggle("hide_unknown", "Unknown senders");
function settingFor(key) {
  return typeof key === "string" && Object.prototype.hasOwnProperty.call(BY_KEY, key) ? BY_KEY[key] : null;
}
var FIRST_WINS = ["spell", "country_code"];
var line = (key) => new RegExp("^(\\s*" + key + "\\s*=\\s*)([^#\\r]*?)(\\s*(?:#[^\\r]*)?\\r?)$");
function written(conf, key) {
  const at = line(key);
  const found = String(conf || "").split(`
`).map((l) => at.exec(l)).filter((m2) => m2 !== null);
  if (!found.length)
    return null;
  const m = FIRST_WINS.indexOf(key) >= 0 ? found[0] : found[found.length - 1];
  return m[2].replace(/^(["'])(.*)\1$/, "$2").trim();
}
function meaning(key, value) {
  const s = settingFor(key);
  if (!s)
    return "";
  const v = (value ?? "").trim();
  const low = v.toLowerCase();
  if (s.kind === "switch") {
    if (s.fallback === "off")
      return /^(on|yes|true|1)$/.test(low) ? "on" : "off";
    return /^(off|no|false|0)$/.test(low) || /^(map|track)_window$/.test(key) && low === "browser" ? "off" : "on";
  }
  if (s.kind === "choice") {
    if (key === "push_read" && /^(no|false|0)$/.test(low))
      return "off";
    if (key === "push_read" && low === "chat")
      return "thread";
    if (key === "notify_preview" && /^(yes|true|1)$/.test(low))
      return "on";
    return s.choices.some((c) => c.value === low) ? low : s.fallback;
  }
  if (s.kind === "number") {
    if (!/^\d*\.?\d+$/.test(v) || key === "ui_font_size" && !/^\d+$/.test(v))
      return s.fallback;
    const n = Number(v);
    if (!isFinite(n) || n <= 0)
      return s.fallback;
    return String(Math.min(s.stops[s.stops.length - 1], Math.max(s.stops[0], n)));
  }
  if (key === "country_code")
    return /^\d{1,3}/.exec(v)?.[0] ?? s.fallback;
  if (/^(off|no|false|0)$/i.test(v))
    return "off";
  return /^[A-Za-z0-9_, -]+$/.test(v) && v.replace(/[, ]/g, "") !== "" ? v : s.fallback;
}
function settingValue(conf, key) {
  const own = written(conf, key);
  const then = key === "bar_right_click" ? "menu" : key === "bar_middle_click" ? "app" : "";
  return own === null && then !== "" && /^menu$/i.test(written(conf, "bar_clicks") ?? "") ? then : meaning(key, own);
}
function acceptSetting(key, value) {
  const s = settingFor(key);
  if (!s || typeof value !== "string" || value.length > 120)
    return null;
  const v = value.trim();
  if (s.kind === "switch")
    return v === "on" || v === "off" ? v : null;
  if (s.kind === "choice")
    return s.choices.some((c) => c.value === v) ? v : null;
  if (s.kind === "number")
    return v === s.fallback || s.stops.some((n) => String(n) === v) ? v : null;
  if (s.key === "country_code")
    return /^\d{1,3}$/.test(v) ? v : null;
  return /^[A-Za-z0-9_-]+( *, *[A-Za-z0-9_-]+)*$/.test(v) ? v.replace(/ /g, "") : null;
}
function withSetting(conf, key, value) {
  const at = line(key);
  let found = false;
  const lines = conf.split(`
`).map((l) => {
    const m = at.exec(l);
    if (!m)
      return l;
    found = true;
    return m[1] + value + m[3];
  });
  if (found)
    return lines.join(`
`);
  return conf + (conf === "" || conf.endsWith(`
`) ? "" : `
`) + key + "=" + value + `
`;
}
function nextStop(key, value, direction) {
  const s = settingFor(key);
  if (!s || !s.stops)
    return value;
  const now = value === s.fallback && s.from ? s.from : Number(value);
  const ahead = direction > 0 ? s.stops.filter((n) => n > now) : s.stops.filter((n) => n < now).reverse();
  return ahead.length ? String(ahead[0]) : value;
}
function unknownSenders(hidden, screening) {
  return hidden === "on" ? "out" : screening === "on" ? "list" : screening === "off" ? "everyone" : "";
}
function askUnknownSenders(answer) {
  return answer === "out" ? { hide: "on", screening: "" } : answer === "list" ? { hide: "off", screening: "on" } : answer === "everyone" ? { hide: "off", screening: "off" } : null;
}
export {
  withSetting,
  unknownSenders,
  settingValue,
  settingFor,
  nextStop,
  meaning,
  askUnknownSenders,
  acceptSetting,
  SECTIONS
};
