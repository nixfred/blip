import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fetchAttachment } from "./fetch";
import { added, AUTO_MAX, canAsk, clickedOnly, fileOf, nextJob, waits, type FetchJob } from "./missing-files";

const job = (id: string, more: Partial<FetchJob> = {}): FetchJob =>
  ({ id, name: `IMG_${id}.HEIC`, mime: "image/heic", action: "", bytes: 2e6, ...more });
const all = () => true;

test("the Mac is sent for what was clicked, and by itself only for a file of a known, ordinary size", () => {
  expect(canAsk(job("1"))).toBe(true);
  expect(canAsk(job("1", { bytes: AUTO_MAX }))).toBe(true);
  for (const bytes of [AUTO_MAX + 1, 0, null, undefined]) {
    expect(canAsk(job("1", { bytes }))).toBe(false);
    expect(canAsk(job("1", { bytes, action: "open" }))).toBe(true);
  }
  expect(canAsk(job("1", { sticker: true, action: "preview" }))).toBe(false);
  expect(canAsk(job("1", { asked: true, action: "open" }))).toBe(false);      // once
});

test("a click goes first and wherever it is; by itself only what is on screen, and nothing while held", () => {
  const jobs = [job("1"), job("2"), job("3", { action: "save" })];
  expect(nextJob(jobs, () => false, true)?.id).toBe("3");
  const own = clickedOnly([]).concat(jobs.slice(0, 2));
  expect(nextJob(own, all, false)?.id).toBe("1");
  expect(nextJob(own, (file) => file === "2", false)?.id).toBe("2");
  expect(nextJob(own, () => false, false)).toBe(null);
  expect(nextJob(own, all, true)).toBe(null);
  expect(nextJob([], all, false)).toBe(null);
});

test("a click on one that waits by itself makes it a clicked one, in its place and once", () => {
  let jobs = added(added([], job("1")), job("2"));
  expect(added(jobs, job("1"))).toBe(jobs);
  jobs = added(jobs, job("1", { action: "open", auto: false }));
  expect(jobs.map((j) => j.id + j.action)).toEqual(["1open", "2"]);
  expect(added(jobs, job("1"))[0]!.action).toBe("open");                       // the next reload takes nothing back
});

test("leaving the conversation leaves what nobody clicked", () => {
  expect(clickedOnly([job("1"), job("2", { action: "forward" })]).map((j) => j.id)).toEqual(["2"]);
});

test("a video's first frame waits for the video", () => {
  const poster = job("7-poster", { source: "7", mime: "video/quicktime", poster: true });
  expect(fileOf(poster)).toBe("7");
  expect(nextJob([poster], (file) => file === "7", false)).toBe(poster);
  expect(waits([poster], "7", false)).toBe(true);
});

test("the mark on a chip is on what is on its way, not on what is held back", () => {
  expect(waits([job("1")], "1", true)).toBe(false);
  expect(waits([job("1", { action: "open" })], "1", true)).toBe(true);
  expect(waits([job("1")], "2", false)).toBe(false);
});

test("fetch.ts tells a file that is in iCloud from every other failure, in the bridge's own words", () => {
  const said = (stderr: string, status = 1) =>
    fetchAttachment("990000000000000001", "IMG_1.HEIC", "image/heic", (() => ({ status, stdout: Buffer.alloc(0), stderr })) as never);
  const bridge = readFileSync(new URL("./bridge/mac/imsg", import.meta.url), "utf8");
  for (const words of ["error: attachment not downloaded on the Mac yet (Messages in iCloud)", "error: attachment file missing on disk"]) {
    expect(bridge).toContain(`sys.exit("${words}")`);
    expect(said(words + "\n")).toMatchObject({ ok: false, online: true, missing: true, error: words });
  }
  for (const words of ["error: no such visible attachment", "error: attachment exceeds 104857600 bytes", ""])
    expect(said(words).missing).toBeUndefined();
  expect(said("error: attachment file missing on disk", 69)).toMatchObject({ online: false, error: "Mac unreachable" });
  expect(said("error: attachment file missing on disk", 69).missing).toBeUndefined();
});

test("the Mac takes along what Blip would ask for next: the two sizes are one", () => {
  const tool = readFileSync(new URL("./bridge/mac/imsg-download", import.meta.url), "utf8");
  const view = readFileSync(new URL("./BlipView.qml", import.meta.url), "utf8");
  const size = (text: string, at: RegExp) => at.exec(text)![1]!.split("*").reduce((n, x) => n * Number(x), 1);
  expect(size(tool, /^SIBLING_MAX = ([\d *]+\d)/m)).toBe(AUTO_MAX);
  expect(size(view, /autoFetchMaxSource: ([\d *]+\d)/)).toBe(AUTO_MAX);
});
