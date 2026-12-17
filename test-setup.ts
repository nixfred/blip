// Protect the real bridge, queue and state file too. Some paths (notably
// ~/bin and ~/.local/state/blip) are based on HOME even when XDG is set.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const home = mkdtempSync(join(tmpdir(), "blip-test-home-"));
process.env.HOME = home;
for (const key of ["XDG_CACHE_HOME", "XDG_CONFIG_HOME", "XDG_STATE_HOME", "XDG_DATA_HOME", "XDG_RUNTIME_DIR"]) {
  process.env[key] = mkdtempSync(join(home, key + "-"));
}

// Labels are rendered in LOCAL time from UTC wire stamps, so an unpinned TZ
// would make every clock/day assertion depend on where the test ran. Pin it;
// the tests that are ABOUT the conversion set their own zone explicitly.
process.env.TZ = "UTC";
