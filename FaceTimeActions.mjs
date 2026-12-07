// facetime-actions.ts
var FT_URL = /^https:\/\/facetime\.apple\.com\/join#[A-Za-z0-9=&_%+\-./]+$/;
var MAX_URL_LEN = 512;
var SHIM_UNREACHABLE = "unreachable — the iMessage bridge is offline";
var FACETIME_NOT_STARTED = "facetime: imsg-facetime did not start; re-run blip-setup";
var CHROMIUM_BROWSERS = [
  "chromium",
  "brave",
  "brave-browser",
  "google-chrome-stable",
  "google-chrome",
  "vivaldi",
  "microsoft-edge"
];
function facetimeOn(conf) {
  let v = "";
  for (const raw of String(conf || "").split(`
`)) {
    const line = raw.replace(/#.*/, "").replace(/\s+/g, "");
    const eq = line.indexOf("=");
    if (eq < 0 || line.slice(0, eq).toLowerCase() !== "facetime")
      continue;
    v = line.slice(eq + 1).replace(/^"/, "").replace(/"$/, "").replace(/^'/, "").replace(/'$/, "");
  }
  const low = v.toLowerCase();
  return low === "on" || low === "yes" || low === "true" || low === "1";
}
function isFaceTimeUrl(url) {
  const s = String(url || "");
  return s.length > 0 && s.length <= MAX_URL_LEN && FT_URL.test(s);
}
function canStartFaceTime(thread, online, sendable) {
  if (!thread || !online || !sendable)
    return false;
  return String(thread.chat || "").trim() !== "";
}
function browserArgs(browser, url, profileDir) {
  if (!isFaceTimeUrl(url))
    return [];
  const base = String(browser || "").split("/").pop() || "";
  if (CHROMIUM_BROWSERS.indexOf(base.toLowerCase()) >= 0) {
    return [
      "--app=" + url,
      "--user-data-dir=" + profileDir,
      "--class=blip-facetime",
      "--no-first-run",
      "--no-default-browser-check"
    ];
  }
  return [url];
}
function facetimeStatusLabel(phase) {
  switch (String(phase || "")) {
    case "creating":
      return "Creating FaceTime link…";
    case "sending":
      return "Sending FaceTime link…";
    case "opening":
      return "Opening FaceTime…";
    case "hosting":
      return "FaceTime ready · click Join in the call window";
    case "joined":
      return "FaceTime anchored · click Join in the call window";
    case "approved":
      return "FaceTime call active";
    case "ending":
      return "Ending FaceTime…";
    default:
      return "";
  }
}
function facetimeFailure(code, stderr) {
  const err = String(stderr || "");
  const line = err.split(`
`).map((l) => l.trim()).filter((l) => l !== "").pop() || "";
  if (code === 255 || code === 69 && (err.includes(SHIM_UNREACHABLE) || !/^(?:imsg-facetime|imsg-send|facetime):/m.test(err))) {
    return "facetime: Mac unreachable";
  }
  const why = line.replace(/^(?:imsg-facetime|imsg-send|facetime):\s*/, "").slice(0, 200);
  return "facetime: " + (why || "imsg-facetime exit " + code);
}
export {
  FACETIME_NOT_STARTED,
  browserArgs,
  canStartFaceTime,
  facetimeFailure,
  facetimeOn,
  facetimeStatusLabel,
  isFaceTimeUrl
};
