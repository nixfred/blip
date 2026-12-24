// Rebuild: bun build sms-draft.ts --target browser --format esm --outfile SmsDraft.mjs
export type SmsDraft = { digits: string; body: string };
export const MAX_DRAFT_FRAME = 8192;

/** URI body is untrusted input, never a command. Only literal text is accepted. */
export function validDraftBody(body: unknown): body is string {
  return typeof body === "string" && body.length <= 2048 && body.trim() !== ""
    && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(body)
    && !body.trim().startsWith("/attach ");
}

/** Extract one body; do not form-decode '+' or accept ambiguous duplicate fields. */
export function normalizeSmsUri(url: string): string {
  return url.trim().split("#", 1)[0]!;
}

export function extractSmsBody(url: string): string | null {
  const match = /^(sms|smsto):([\s\S]*)$/i.exec(normalizeSmsUri(url));
  if (!match) return null;
  const rest = match[2]!.replace(/^\/\//, "");
  let fields: string[];
  if (match[1]!.toLowerCase() === "smsto") {
    const colon = rest.indexOf(":");
    fields = colon < 0 ? [] : [rest.slice(colon + 1)];
  } else {
    const tail = /[?&;]([\s\S]*)$/.exec(rest)?.[1] ?? "";
    fields = tail.split(/[&;]/).filter(f => /^body=/i.test(f)).map(f => f.slice(5));
  }
  if (fields.length !== 1) return null;
  try {
    const body = decodeURIComponent(fields[0]!).replace(/\r\n?/g, "\n");
    return validDraftBody(body) ? body : null;
  } catch (_e) { return null; }
}

/** Only one bounded, complete JSON frame, and only one normalised recipient. */
export function parseDraftFrame(frame: string): SmsDraft | null {
  if (typeof frame !== "string" || frame.length > MAX_DRAFT_FRAME) return null;
  try {
    const d = JSON.parse(frame);
    if (!d || typeof d.digits !== "string" || !/^[0-9]{3,15}$/.test(d.digits)
        || !validDraftBody(d.body)) return null;
    return { digits: d.digits, body: d.body };
  } catch (_e) { return null; }
}

/** Never replace an existing draft, attachment, or reply with external text. */
export function canPrefillDraft(existing: unknown, attachments: number, replying: boolean): boolean {
  return String(existing ?? "") === "" && attachments === 0 && !replying;
}
