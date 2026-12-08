// The walkie source: a second Source for source-id.ts, answering for
// walkie seat conversations (`walkie:<uuid>`, see walkie-address.ts).
//
// It is deliberately NOT registered in EXTRA_SOURCES. Stock Blip ships one
// source and every id resolves to the Mac shim byte-identically (#70);
// this module changes nothing until a seat installs the walkie daemon and
// adds the one line — `EXTRA_SOURCES = [WALKIE]` — in source-id.ts. The
// seam's own contract is that a fork adds a source by adding an entry;
// this is the entry, with its routing proven by walkie-source.test.ts
// against both the stock list and the extended one.
//
// The adapter contract mirrors blip-shim: the source answers through ONE
// program in bin_dir, `walkie`, dispatched by bridge-tool name —
// `walkie imsg`, `walkie imsg-send`, … — the way blip-shim dispatches the
// same names to the Mac. The daemon behind the program is external (it is
// the seat's own call daemon; see docs/WALKIE.md) exactly as the Mac tools
// are external to Blip. Conversation content and call media never pass
// through this layer; it only decides where a spawn goes.

import type { BridgeTool, Source } from "./source-id";
import { isWalkieId } from "./walkie-address";

/** The adapter program a walkie seat puts in bin_dir. */
export const WALKIE_PROGRAM = "walkie";

/** The walkie seat source. Owns exactly the `walkie:<uuid>` ids — a shape
 *  the Mac never hands out — and nothing else. */
export const WALKIE: Source = {
  id: "walkie",
  owns: (chat: string) => isWalkieId(chat),
  argv: (tool: BridgeTool, binDir: string) => [`${binDir}/${WALKIE_PROGRAM}`, tool],
};
