// bin-dir.ts
function parseBinDir(conf, home) {
  const fallback = home + "/bin";
  let raw = null;
  for (const line of String(conf || "").split(/\r?\n/)) {
    const clean = line.replace(/#.*$/, "");
    const m = /^[ \t]*bin_dir[ \t]*=[ \t]*(.*?)[ \t]*$/.exec(clean);
    if (m)
      raw = m[1];
  }
  if (raw === null)
    return fallback;
  let v = raw.replace(/\s+/g, "").replace(/^(['"])(.*)\1$/, "$2");
  if (v === "~" || v === "$HOME" || v === "${HOME}")
    v = home;
  else {
    const pre = /^(~|\$HOME|\$\{HOME\})\//.exec(v);
    if (pre)
      v = home + v.slice(pre[1].length);
  }
  v = v.replace(/\/+$/, "");
  if (!/^\/[A-Za-z0-9._\/-]+$/.test(v) || /(^|\/)\.\.(\/|$)/.test(v))
    return fallback;
  return v;
}
export {
  parseBinDir
};
