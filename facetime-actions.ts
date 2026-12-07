// Outgoing FaceTime Web Links and incoming FaceTime link launching.
// Opt-in with `facetime=on` in bridge.conf (matching blip-shim's gate on
// imsg-facetime); incoming facetime.apple.com links open in Blip's standalone
// browser window even when `facetime=off` because opening a local URL touches
// nothing on the Mac.
//
// Pure (no fs), shared with QML. Rebuild the QML module:
//   bun build facetime-actions.ts --target browser --format esm --outfile FaceTimeActions.mjs

const FT_URL = /^https:\/\/facetime\.apple\.com\/join#[A-Za-z0-9=&_%+\-./]+$/;
const MAX_URL_LEN = 512;
const SHIM_UNREACHABLE = "unreachable — the iMessage bridge is offline";

export const FACETIME_NOT_STARTED = "facetime: imsg-facetime did not start; re-run blip-setup";

const CHROMIUM_BROWSERS = [
  "chromium",
  "brave",
  "brave-browser",
  "google-chrome-stable",
  "google-chrome",
  "vivaldi",
  "microsoft-edge",
];

/** `facetime=` read the way blip-shim reads it: comments and whitespace
 *  dropped, one pair of quotes stripped, last line wins, on/yes/true/1. */
export function facetimeOn(conf: string): boolean {
  let v = "";
  for (const raw of String(conf || "").split("\n")) {
    const line = raw.replace(/#.*/, "").replace(/\s+/g, "");
    const eq = line.indexOf("=");
    if (eq < 0 || line.slice(0, eq).toLowerCase() !== "facetime") continue;
    v = line.slice(eq + 1).replace(/^"/, "").replace(/"$/, "").replace(/^'/, "").replace(/'$/, "");
  }
  const low = v.toLowerCase();
  return low === "on" || low === "yes" || low === "true" || low === "1";
}

/** Strict FaceTime join link check; mirrors bridge/mac/imsg-facetime. */
export function isFaceTimeUrl(url: string): boolean {
  const s = String(url || "");
  return s.length > 0 && s.length <= MAX_URL_LEN && FT_URL.test(s);
}

/** True when a thread can start a FaceTime Web Link call: online, sendable
 *  (so the link can actually be delivered to the conversation), non-empty id. */
export function canStartFaceTime(
  thread: { chat?: string; guid?: string } | null,
  online: boolean,
  sendable: boolean,
): boolean {
  if (!thread || !online || !sendable) return false;
  return String(thread.chat || "").trim() !== "";
}

/** Chromium-family `--app` window args with a dedicated Blip FaceTime profile
 *  so the spawned process stays alive for the exact lifetime of the call window
 *  (and remembers camera/mic permission across calls). */
export function browserArgs(browser: string, url: string, profileDir: string): string[] {
  if (!isFaceTimeUrl(url)) return [];
  const base = String(browser || "").split("/").pop() || "";
  if (CHROMIUM_BROWSERS.indexOf(base.toLowerCase()) >= 0) {
    return [
      "--app=" + url,
      "--user-data-dir=" + profileDir,
      "--class=blip-facetime",
      "--no-first-run",
      "--no-default-browser-check",
    ];
  }
  return [url];
}

/** Human-readable status banner for the active FaceTime lifecycle phase. */
export function facetimeStatusLabel(phase: string): string {
  switch (String(phase || "")) {
    case "creating": return "Creating FaceTime link…";
    case "sending": return "Sending FaceTime link…";
    case "opening": return "Opening FaceTime…";
    case "hosting": return "FaceTime ready · click Join in the call window";
    case "joined": return "FaceTime anchored · click Join in the call window";
    case "approved": return "FaceTime call active";
    case "ending": return "Ending FaceTime…";
    default: return "";
  }
}

/** One status line for a failed FaceTime run. Mirrors tapbackFailure():
 *  255 is ssh unreachable; 69 is unreachable only with the shim's marker or
 *  when neither imsg-facetime nor imsg-send wrote a reason. */
export function facetimeFailure(code: number, stderr: string): string {
  const err = String(stderr || "");
  const line = err.split("\n").map((l) => l.trim()).filter((l) => l !== "").pop() || "";
  if (
    code === 255
    || (code === 69 && (err.includes(SHIM_UNREACHABLE) || !/^(?:imsg-facetime|imsg-send|facetime):/m.test(err)))
  ) {
    return "facetime: Mac unreachable";
  }
  const why = line.replace(/^(?:imsg-facetime|imsg-send|facetime):\s*/, "").slice(0, 200);
  return "facetime: " + (why || "imsg-facetime exit " + code);
}
