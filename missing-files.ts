// Files the Mac does not have. With Messages in iCloud a Mac keeps only some of its attachments on its disk, and
// imsg-download has its Messages fetch one again (icloud_attachments=on). A fetch that came back without its file
// waits here until the Mac has it, and then runs as it was asked for. AttachmentDownloads.qml carries that out,
// one at a time. QML reads this as MissingFiles.mjs:
//   bun build missing-files.ts --target browser --format esm --outfile MissingFiles.mjs

/** What BlipView's fetch queue holds. */
export interface FetchJob {
  id: string; name: string; mime: string;
  /** the attachment, where `id` is not it: a video's first frame is kept under a name of its own */
  source?: string;
  /** what somebody clicked; "" for what Blip fetches by itself */
  action: string;
  chat?: string; bytes?: number | null; sticker?: boolean; auto?: boolean; poster?: boolean;
  /** the Mac has been asked for this one, and is not asked twice */
  asked?: boolean;
}

/** The largest file the Mac is sent for without a click. imsg-download takes the photos up to this size along. */
export const AUTO_MAX = 32 * 1024 * 1024;

export const fileOf = (job: FetchJob): string => job.source || job.id;

/** Whether the Mac is asked for it at all. A sticker and a link card's picture are not in the conversation as
 *  files, and the second has no size. */
export function canAsk(job: FetchJob): boolean {
  if (job.asked || job.sticker) return false;
  return job.action !== "" || typeof job.bytes === "number" && job.bytes > 0 && job.bytes <= AUTO_MAX;
}

/** The list with one more. A click on one that Blip was waiting for by itself makes it a clicked one. */
export function added(jobs: FetchJob[], job: FetchJob): FetchJob[] {
  if (!jobs.some((j) => j.id === job.id)) return jobs.concat([job]);
  if (job.action === "") return jobs;
  return jobs.map((j) => (j.id === job.id ? job : j));
}

/** The one to ask for now: what was clicked, then what is on screen, and nothing by itself while `held`. */
export function nextJob(jobs: FetchJob[], inSight: (file: string) => boolean, held: boolean): FetchJob | null {
  return jobs.find((j) => j.action !== "") ?? (held ? undefined : jobs.find((j) => inSight(fileOf(j)))) ?? null;
}

/** Another conversation is open. What was clicked goes on: Forward clicks, and leaves. */
export function clickedOnly(jobs: FetchJob[]): FetchJob[] { return jobs.filter((j) => j.action !== ""); }

/** Whether this file is on its way, for the mark on its chip. */
export function waits(jobs: FetchJob[], file: string, held: boolean): boolean {
  return jobs.some((j) => fileOf(j) === file && (j.action !== "" || !held));
}
