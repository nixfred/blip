import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { createConnection } from "node:net";
import type { SmsDraft } from "./sms-draft";

export type DraftDelivery = "shown" | "kept" | "unavailable" | "uncertain";

/** Check the parent before listening as well as before handing over a draft. */
export function draftEndpoint(env = process.env): string | null {
  const dir = env.XDG_RUNTIME_DIR;
  const display = env.WAYLAND_DISPLAY;
  if (!dir || !display || !dir.startsWith("/")) return null;
  try {
    const st = lstatSync(dir);
    if (!st.isDirectory() || st.uid !== process.getuid!() || (st.mode & 0o077)) return null;
    return join(dir, "blip-sms-draft-" + createHash("md5").update(display).digest("hex").slice(0, 16) + ".sock");
  } catch { return null; }
}

/** The launcher also checks that the listener belongs to this account. */
export function draftSocketPath(env = process.env): string | null {
  const path = draftEndpoint(env);
  if (!path) return null;
  try {
    const sock = lstatSync(path);
    return sock.isSocket() && sock.uid === process.getuid!() ? path : null;
  } catch { return null; }
}

// The bar asks only for a safe listening path. Never read or print any draft.
if (import.meta.main) {
  const path = draftEndpoint();
  if (path) process.stdout.write(path);
  else process.exitCode = 1;
}

/** One attempt. After connecting, never retry/fall back: the draft might already be visible. */
export function deliverSmsDraft(path: string, draft: SmsDraft): Promise<DraftDelivery> {
  return new Promise(resolve => {
    let connected = false;
    let settled = false;
    let reply = "";
    const sock = createConnection(path);
    const finish = (value: DraftDelivery) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sock.destroy();
      resolve(value);
    };
    const timer = setTimeout(() => finish(connected ? "uncertain" : "unavailable"), 2000);
    sock.on("connect", () => {
      connected = true;
      sock.write(JSON.stringify(draft) + "\n");
    });
    sock.on("data", data => {
      reply += data.toString("utf8");
      if (reply.length > 32) return finish("uncertain");
      if (reply.includes("\n")) {
        const answer = reply.trim();
        finish(answer === "shown" || answer === "kept" ? answer : "uncertain");
      }
    });
    sock.on("error", () => finish(connected ? "uncertain" : "unavailable"));
    sock.on("close", () => finish(connected ? "uncertain" : "unavailable"));
  });
}
