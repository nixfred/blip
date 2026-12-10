// Where the Linux-side bridge shims live: `bin_dir=` in bridge.conf, default ~/bin.
// Pure (no fs) so the QML renderer and the TypeScript spawners agree on one answer.
// Rebuild the QML module: bun build bin-dir.ts --target browser --format esm --outfile BinDir.mjs

/** The shim directory named by bridge.conf text. Parsed, never sourced:
 *  whitespace is dropped (as the shim drops it), quotes stripped, and `~`,
 *  `~/…`, `$HOME/…`, `${HOME}/…` expand to `home`. Anything that is not then a
 *  plain absolute path (no `..`, no shell characters) means the default. */
export function parseBinDir(conf: string, home: string): string {
  const fallback = home + "/bin";
  let raw: string | null = null;
  for (const line of String(conf || "").split(/\r?\n/)) {
    const clean = line.replace(/#.*$/, "");
    const m = /^[ \t]*bin_dir[ \t]*=[ \t]*(.*?)[ \t]*$/.exec(clean);
    if (m) raw = m[1]!;
  }
  if (raw === null) return fallback;
  let v = raw.replace(/\s+/g, "").replace(/^(['"])(.*)\1$/, "$2");
  if (v === "~" || v === "$HOME" || v === "${HOME}") v = home;
  else {
    const pre = /^(~|\$HOME|\$\{HOME\})\//.exec(v);
    if (pre) v = home + v.slice(pre[1]!.length);
  }
  v = v.replace(/\/+$/, "");
  if (!/^\/[A-Za-z0-9._\/-]+$/.test(v) || /(^|\/)\.\.(\/|$)/.test(v)) return fallback;
  return v;
}
