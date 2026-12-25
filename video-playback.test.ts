import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cacheFileName, fetchAttachment } from "./fetch";
import { chooseTracks, videoContainer, videoPlayback } from "./video-playback";

const dir = mkdtempSync(join(tmpdir(), "blip-video-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const picture = { index: 0, codec_type: "video", codec_name: "hevc", width: 1920, height: 1080 };

describe("what a video is, by its bytes", () => {
  const box = (type: string) => Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from(type + "qt  ")]);
  test("an MP4 or QuickTime file starts with one of their boxes", () => {
    for (const type of ["ftyp", "moov", "wide", "mdat"]) expect(videoContainer(box(type))).toBe(true);
  });
  test("a playlist, a web page or nothing at all does not", () => {
    expect(videoContainer(Buffer.from("#EXTM3U\nhttp://example.com/a.ts"))).toBe(false);
    expect(videoContainer(Buffer.from("<html><body>ftyp"))).toBe(false);
    expect(videoContainer(Buffer.alloc(0))).toBe(false);
  });
});

describe("the tracks that are played", () => {
  test("an iPhone's video: the picture and the plain sound, not the spatial one or the data", () => {
    expect(chooseTracks({ streams: [picture, { index: 1, codec_type: "audio", codec_name: "unknown" },
      { index: 2, codec_type: "audio", codec_name: "aac" }, { index: 3, codec_type: "data" }] }))
      .toEqual({ picture: 0, sound: 2, copySound: true, hlg: false });
  });
  test("a silent video plays, and sound MP4 players may not know is made AAC", () => {
    expect(chooseTracks({ streams: [picture] })).toEqual({ picture: 0, sound: -1, copySound: false, hlg: false });
    expect(chooseTracks({ streams: [picture, { index: 1, codec_type: "audio", codec_name: "alac" }] })!.copySound).toBe(false);
  });
  test("another codec, a huge frame, a cover picture or no picture is left to the desktop's player", () => {
    expect(chooseTracks({ streams: [{ ...picture, codec_name: "prores" }] })).toBeNull();
    expect(chooseTracks({ streams: [{ ...picture, width: 16384 }] })).toBeNull();
    expect(chooseTracks({ streams: [{ ...picture, disposition: { attached_pic: 1 } }] })).toBeNull();
    expect(chooseTracks({ streams: [] })).toBeNull();
    expect(chooseTracks(null)).toBeNull();
  });
});

describe("the copy that is played", () => {
  test("a file that is no video never reaches ffprobe", () => {
    const file = join(dir, "7-orig-clip.mov");
    writeFileSync(file, "#EXTM3U\nhttp://example.com/a.ts");
    let ran = 0;
    expect(videoPlayback(file, () => { ran++; return { status: 0, stdout: "" }; }).playable).toBe(false);
    expect(ran).toBe(0);
  });
  test("only a fetched original is taken", () => {
    expect(videoPlayback(join(dir, "clip.mov"), () => { throw new Error("ran"); }).playable).toBe(false);
  });
  test("a real clip is copied once, private, and its turn is kept", () => {
    const file = join(dir, "9-orig-clip.mov"), flat = join(dir, "flat.mov");
    const made = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=64x32:r=10:d=0.5", "-f", "lavfi", "-i", "sine=d=0.5",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", flat]);
    expect(made.status).toBe(0);
    expect(spawnSync("ffmpeg", ["-v", "error", "-display_rotation", "90", "-i", flat, "-c", "copy", file]).status).toBe(0);
    const got = videoPlayback(file);
    expect(got.playable).toBe(true);
    const out = join(dir, "9-play-clip.mp4");
    expect(got.playbackUrl).toBe("file://" + out);
    expect(statSync(out).mode & 0o777).toBe(0o600);
    expect(String(spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream_side_data=rotation", "-of", "csv=p=0", out]).stdout)).toContain("90");
    expect(videoPlayback(file, () => { throw new Error("made again"); })).toEqual(got);
  });
  test("an iPhone's HDR picture is relabelled, never re-encoded, and no other one is", () => {
    const copyOf = (id: string, stream: object) => {
      const file = join(dir, id + "-orig-clip.mov");
      writeFileSync(file, Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from("ftypqt  ")]));
      const calls: string[][] = [];
      videoPlayback(file, (_: string, args: string[]) => { calls.push(args); return calls.length === 1 ? { status: 0, stdout: JSON.stringify({ streams: [stream] }) } : { status: 1 }; });
      expect(calls[0].join(" ")).toContain("color_transfer");
      return calls[1].join(" ");
    };
    const hdr = copyOf("5", { ...picture, color_transfer: "arib-std-b67" });
    expect(hdr).toContain("-c:v copy -bsf:v hevc_metadata=transfer_characteristics=1");
    for (const other of [picture, { ...picture, color_transfer: "bt709" }, { ...picture, codec_name: "h264", color_transfer: "arib-std-b67" }])
      expect(copyOf("6", other)).not.toContain("-bsf:v");
  });
  test("a failed copy leaves nothing behind", () => {
    const file = join(dir, "8-orig-clip.mov");
    writeFileSync(file, Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from("ftypqt  ")]));
    let call = 0;
    const got = videoPlayback(file, () => ++call === 1 ? { status: 0, stdout: JSON.stringify({ streams: [picture] }) } : { status: 1 });
    expect(got.playable).toBe(false);
    expect(call).toBe(2);
    expect(existsSync(join(dir, "8-play-clip.mp4"))).toBe(false);
    expect(spawnSync("ls", [dir]).stdout.toString()).not.toContain(".tmp-");
  });
});

test("a first frame has a cache name of its own", () => {
  expect(cacheFileName("5", "IMG_1.MOV", "video/quicktime", false, false, true)).toBe("5-poster-IMG_1.jpg");
  expect(cacheFileName("5", "IMG_1.MOV", "video/quicktime")).toBe("5-orig-IMG_1.mov");
});

describe("asking the Mac for a first frame", () => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xd9]), Buffer.alloc(8)]);
  const asked: string[][] = [];
  const mac = (bytes: Buffer) => ((tool: string, args: string[]) => {
    if (tool.endsWith("imsg")) asked.push(args);
    return { status: 0, stdout: bytes, stderr: "" };
  }) as any;
  test("asks for the picture, not the video", () => {
    const got = fetchAttachment("770001", "IMG_1.MOV", "video/quicktime", mac(jpeg), 5242880, false, true);
    expect(got.ok).toBe(true);
    expect(got.renderMime).toBe("image/jpeg");
    expect(got.path).toEndWith("770001-poster-IMG_1.jpg");
    expect(asked).toEqual([["attachment", "770001", "--poster", "--max-dim", "1600"]]);
  });
  test("anything but a picture is refused, and only a video has one", () => {
    expect(fetchAttachment("770002", "a.mov", "video/quicktime", mac(Buffer.from("0000ftypqt  ")), 5242880, false, true).ok).toBe(false);
    expect(fetchAttachment("770003", "a.pdf", "application/pdf", mac(jpeg), 5242880, false, true).ok).toBe(false);
  });
});
