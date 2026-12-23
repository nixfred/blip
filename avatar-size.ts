/** Custom contact picture sizing (`avatar_size=` in bridge.conf).
 *
 *  Pinned avatars default to 56 px (clamped 32..88 px) so a 3x3 pinned grid
 *  leaves room for unpinned conversations in both the popout and the window.
 *  List-row and group-sender avatars scale proportionally from the same setting.
 */

export const DEFAULT_AVATAR_SIZE = 56;
export const MIN_AVATAR_SIZE = 32;
export const MAX_AVATAR_SIZE = 88;
export const AVATAR_SIZE_STEP = 4;

export function clampAvatarSize(value: unknown): number {
  const n = typeof value === "number" ? value : Number(String(value ?? "").trim());
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_AVATAR_SIZE;
  return Math.max(MIN_AVATAR_SIZE, Math.min(MAX_AVATAR_SIZE, Math.round(n)));
}

export function parseAvatarSize(confText: string): number {
  let raw = "";
  for (const line of String(confText || "").split(/\r?\n/)) {
    const clean = line.replace(/#.*/, "").trim();
    const match = clean.match(/^avatar_size\s*=\s*(.*)$/);
    if (!match) continue;
    raw = match[1].trim().replace(/^["']|["']$/g, "").trim();
  }
  if (!/^\d+$/.test(raw)) return DEFAULT_AVATAR_SIZE;
  return clampAvatarSize(Number(raw));
}

export function avatarSizes(pinSize: unknown): { pin: number; row: number; sender: number } {
  const pin = clampAvatarSize(pinSize);
  const row = Math.max(28, Math.min(44, Math.round(pin * 0.65)));
  const sender = Math.max(22, Math.min(28, Math.round(pin * 0.5)));
  return { pin, row, sender };
}

/** Update or append `avatar_size=<N>` while preserving comments, order, and other keys. */
export function updateAvatarSizeConf(confText: string, size: number): string {
  const clamped = clampAvatarSize(size);
  const entry = `avatar_size=${clamped}`;
  const raw = String(confText || "");
  if (raw === "") return `${entry}\n`;
  const hasTrailingNewline = raw.endsWith("\n");
  const lines = (hasTrailingNewline ? raw.slice(0, -1) : raw).split("\n");
  let lastIndex = -1;
  for (let i = 0; i < lines.length; i++) {
    const clean = lines[i].replace(/#.*/, "").trim();
    if (/^avatar_size\s*=/.test(clean)) lastIndex = i;
  }
  if (lastIndex >= 0) {
    const commentMatch = lines[lastIndex].match(/(\s*#.*)$/);
    const comment = commentMatch ? commentMatch[1] : "";
    lines[lastIndex] = `${entry}${comment}`;
  } else {
    lines.push(entry);
  }
  return `${lines.join("\n")}\n`;
}
