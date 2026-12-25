/**
 * A received video, made ready to play inside its bubble.
 *
 * Qt never opens the file that was received. Its container is checked by its first bytes (a MIME type
 * alone could hide a playlist), read by ffprobe and ffmpeg with the demuxer named, and its first picture
 * and sound tracks are copied, not re-encoded, into a plain MP4 beside it. That also leaves out what an
 * iPhone adds (spatial audio, metadata tracks). Anything unexpected is no playback here, and the view
 * hands the original to the desktop's player instead.
 *
 * An iPhone's HDR (HLG) picture is called an ordinary one in the copy. Qt draws HLG that the graphics chip
 * decoded partly transparent (measured, 6.12.1), so what lies under the video showed through it, and HLG is
 * made to look right on a screen that takes it for ordinary video. Only the label changes, not the picture.
 */
import { spawnSync } from "node:child_process";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, renameSync, unlinkSync, utimesSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

export interface VideoPlayback { playable: boolean; playbackUrl: string }

const NONE: VideoPlayback = { playable: false, playbackUrl: "" };
const PICTURE = ["h264", "hevc"];
const SOUND = ["aac", "alac", "mp3", "ac3", "eac3"];
const MAX_SIDE = 4096;

/** An MP4 or QuickTime file by its first box, not by what the sender called it. */
export function videoContainer(head: Buffer): boolean {
  if (head.length < 12) return false;
  return ["ftyp", "moov", "wide", "mdat", "free", "skip"].includes(head.toString("latin1", 4, 8));
}

function readHead(path: string): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.uid !== process.getuid!()) return Buffer.alloc(0);
    const head = Buffer.alloc(12);
    return head.subarray(0, readSync(fd, head, 0, 12, 0));
  } finally { closeSync(fd); }
}

/** Which tracks to copy, or null for a video that is not played here. */
export function chooseTracks(probe: any): { picture: number; sound: number; copySound: boolean; hlg: boolean } | null {
  const streams = Array.isArray(probe?.streams) ? probe.streams.slice(0, 32) : [];
  const ok = (s: any) => Number.isInteger(s?.index) && s.index >= 0 && s.index < 64;
  const picture = streams.find((s: any) => ok(s) && s.codec_type === "video" && s?.disposition?.attached_pic !== 1);
  if (!picture || !PICTURE.includes(String(picture.codec_name))) return null;
  const w = Number(picture.width), h = Number(picture.height);
  if (!(w > 0 && h > 0 && w <= MAX_SIDE && h <= MAX_SIDE)) return null;
  const sounds = streams.filter((s: any) => ok(s) && s.codec_type === "audio");
  const sound = sounds.find((s: any) => SOUND.includes(String(s.codec_name)));
  return { picture: picture.index, hlg: picture.codec_name === "hevc" && picture.color_transfer === "arib-std-b67", sound: sound ? sound.index : -1, copySound: !!sound && ["aac", "mp3", "ac3", "eac3"].includes(String(sound.codec_name)) };
}

/** `file` is a fetched original in the media cache: `<id>-orig-<name>`; what is played is `<id>-play-<name>.mp4`. */
export function videoPlayback(file: string, runner: any = spawnSync): VideoPlayback {
  const name = basename(file);
  if (!/^[0-9]{1,18}-orig-/.test(name)) return NONE;
  const out = join(dirname(file), name.replace("-orig-", "-play-").replace(/\.[^.]{1,8}$/, "") + ".mp4");
  const done = { playable: true, playbackUrl: pathToFileURL(out).href };
  try {
    const st = lstatSync(out);
    if (st.isFile() && st.size > 0) {
      const now = new Date();
      utimesSync(out, now, now);
      return done;
    }
  } catch { /* not made yet */ }
  const tmp = `${out}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    if (!videoContainer(readHead(file))) return NONE;
    const safe = ["-v", "error", "-protocol_whitelist", "file", "-f", "mov"];
    const probe = runner("ffprobe", [...safe, "-show_entries",
      "stream=index,codec_type,codec_name,width,height,color_transfer:stream_disposition=attached_pic", "-of", "json", "-i", file],
    { timeout: 10000, maxBuffer: 1 << 20 });
    if (probe.status !== 0) return NONE;
    const tracks = chooseTracks(JSON.parse(String(probe.stdout)));
    if (!tracks) return NONE;
    // a file of our own first: ffmpeg would make it with the umask's mode
    closeSync(openSync(tmp, "wx", 0o600));
    const made = runner("ffmpeg", ["-nostdin", "-y", ...safe, "-i", file, "-map", `0:${tracks.picture}`,
      ...(tracks.sound >= 0 ? ["-map", `0:${tracks.sound}`] : []), "-map_metadata", "-1", "-map_chapters", "-1",
      "-c:v", "copy", ...(tracks.hlg ? ["-bsf:v", "hevc_metadata=transfer_characteristics=1"] : []), ...(tracks.sound >= 0 ? ["-c:a", tracks.copySound ? "copy" : "aac"] : []),
      "-movflags", "+faststart", "-f", "mp4", tmp], { timeout: 60000, maxBuffer: 1 << 20 });
    if (made.status !== 0 || lstatSync(tmp).size <= 0) return NONE;
    renameSync(tmp, out);
    return done;
  } catch { return NONE; }
  finally { try { unlinkSync(tmp); } catch { /* moved into place, or never made */ } }
}
