import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cleanTitle,
  downloadGif,
  fetchAllowedHttps,
  filterGifRecents,
  getGifStatus,
  gifDimensions,
  gifDraftLabel,
  isAllowedGifUrl,
  isGifBytes,
  loadGifConfig,
  loadGifRecents,
  parseGiphyResults,
  parseKlipyResults,
  recordGifRecent,
  resolveOnlineProvider,
  saveGifKey,
  scanLocalGifs,
  searchGifs,
  type GifConfig,
  type GifFetcher,
  type GifItem,
} from "./gif-search";

/** Minimal valid GIF89a header + logical screen descriptor (w x h). */
function fakeGif(width = 320, height = 240, extra = 16): Uint8Array {
  const b = new Uint8Array(14 + extra);
  b.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0); // GIF89a
  b[6] = width & 0xff;
  b[7] = (width >> 8) & 0xff;
  b[8] = height & 0xff;
  b[9] = (height >> 8) & 0xff;
  b[b.length - 1] = 0x3b; // trailer
  return b;
}

function withTempDir<T>(fn: (dir: string) => T | Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "blip-gif-test-"));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => rmSync(dir, { recursive: true, force: true }));
}

describe("gif-search validation and URL allowlist", () => {
  test("accepts only HTTPS provider hosts and blocks spoofing, HTTP, ports, and IPs", () => {
    expect(isAllowedGifUrl("https://api.klipy.com/v2/search?q=hi", "klipy")).toBe(true);
    expect(isAllowedGifUrl("https://static1.klipy.com/media/abc.gif?sig=1", "klipy")).toBe(true);
    expect(isAllowedGifUrl("https://media4.giphy.com/media/xyz/giphy.gif?cid=1", "giphy")).toBe(true);
    expect(isAllowedGifUrl("https://i.giphy.com/xyz.gif", "giphy")).toBe(true);

    // Cross-provider or spoofed suffix
    expect(isAllowedGifUrl("https://media.giphy.com/a.gif", "klipy")).toBe(false);
    expect(isAllowedGifUrl("https://klipy.com.evil.example/a.gif", "klipy")).toBe(false);
    expect(isAllowedGifUrl("https://notgiphy.com/a.gif", "giphy")).toBe(false);
    // HTTP downgrade, credentials, custom ports, raw IPs
    expect(isAllowedGifUrl("http://media.giphy.com/a.gif", "giphy")).toBe(false);
    expect(isAllowedGifUrl("https://user:pass@media.giphy.com/a.gif", "giphy")).toBe(false);
    expect(isAllowedGifUrl("https://media.giphy.com:8443/a.gif", "giphy")).toBe(false);
    expect(isAllowedGifUrl("https://127.0.0.1/a.gif", "giphy")).toBe(false);
    expect(isAllowedGifUrl("file:///etc/passwd", "klipy")).toBe(false);
  });

  test("magic-byte and dimension helpers accept GIF87a/GIF89a and reject non-GIFs", () => {
    const g89 = fakeGif(480, 270);
    expect(isGifBytes(g89)).toBe(true);
    expect(gifDimensions(g89)).toEqual({ width: 480, height: 270 });

    const g87 = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x37, 0x61, 100, 0, 50, 0]);
    expect(isGifBytes(g87)).toBe(true);
    expect(gifDimensions(g87)).toEqual({ width: 100, height: 50 });

    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const html = new TextEncoder().encode("<html>nope</html>");
    expect(isGifBytes(png)).toBe(false);
    expect(isGifBytes(html)).toBe(false);
    expect(isGifBytes(new Uint8Array([0x47, 0x49]))).toBe(false);
  });

  test("cleanTitle and gifDraftLabel strip control/bidi chars and yield safe filenames", () => {
    expect(cleanTitle("  Party \u202eCat\x07!!  ")).toBe("Party Cat!!");
    expect(cleanTitle("")).toBe("GIF");
    expect(gifDraftLabel("Excited Cat Dancing!")).toBe("excited-cat-dancing.gif");
    expect(gifDraftLabel("   ", "my_funny_dog.gif")).toBe("my-funny-dog.gif");
    expect(gifDraftLabel("!!!")).toBe("animation.gif");
  });
});

describe("gif-search config and atomic 0600 key storage", () => {
  test("env > gif.conf > bridge.conf precedence and atomic saveGifKey", () =>
    withTempDir((dir) => {
      const gifConf = join(dir, "gif.conf");
      const bridgeConf = join(dir, "bridge.conf");
      writeFileSync(bridgeConf, "klipy_key=aaaaaaaa_bridge\ngif_rating=g\n", { mode: 0o600 });

      // Fallback from bridge.conf
      const cfg1 = loadGifConfig({ gifConfPath: gifConf, bridgeConfPath: bridgeConf, env: {}, defaultLocalDirs: [] });
      expect(cfg1.klipyKey).toBe("aaaaaaaa_bridge");
      expect(cfg1.rating).toBe("g");
      expect(resolveOnlineProvider(cfg1)).toBe("klipy");

      // Save GIPHY key -> atomic 0600, switches active provider to giphy
      const saved = saveGifKey("giphy", "bbbbbbbb_saved", gifConf);
      expect(saved.ok).toBe(true);
      expect(lstatSync(gifConf).mode & 0o777).toBe(0o600);

      const cfg2 = loadGifConfig({ gifConfPath: gifConf, bridgeConfPath: bridgeConf, env: {}, defaultLocalDirs: [] });
      expect(cfg2.giphyKey).toBe("bbbbbbbb_saved");
      expect(cfg2.provider).toBe("giphy");
      expect(resolveOnlineProvider(cfg2)).toBe("giphy");

      // Env overrides file
      const cfg3 = loadGifConfig({
        gifConfPath: gifConf,
        bridgeConfPath: bridgeConf,
        env: { GIPHY_API_KEY: "cccccccc_env" },
        defaultLocalDirs: [],
      });
      expect(cfg3.giphyKey).toBe("cccccccc_env");

      // Status never leaks the key string
      const st = getGifStatus({ gifConfPath: gifConf, bridgeConfPath: bridgeConf, recentsPath: join(dir, "r.json"), env: {}, defaultLocalDirs: [] });
      expect(st.hasGiphyKey).toBe(true);
      expect(st.hasKlipyKey).toBe(true);
      expect(JSON.stringify(st)).not.toContain("bbbbbbbb_saved");
      expect(JSON.stringify(st)).not.toContain("aaaaaaaa_bridge");

      // Clearing key removes it cleanly
      expect(saveGifKey("giphy", "", gifConf).ok).toBe(true);
      expect(readFileSync(gifConf, "utf8")).not.toContain("bbbbbbbb_saved");
    }));

  test("saveGifKey rejects malformed keys and unknown providers", () =>
    withTempDir((dir) => {
      const gifConf = join(dir, "gif.conf");
      expect(saveGifKey("tenor", "validkey123456", gifConf).ok).toBe(false);
      expect(saveGifKey("klipy", "short", gifConf).ok).toBe(false);
      expect(saveGifKey("klipy", "has space in key", gifConf).ok).toBe(false);
      expect(saveGifKey("giphy", "bad\ninjection=1", gifConf).ok).toBe(false);
    }));
});

describe("KLIPY v2 and GIPHY v1 parsers", () => {
  test("parseKlipyResults supports dims array, drops disallowed URLs, and downsizes oversized GIFs", () => {
    const payload = JSON.stringify({
      next: "cursor-24",
      results: [
        {
          id: "k1",
          content_description: "Celebration Dance",
          media_formats: {
            tinygif: { url: "https://static.klipy.com/k1-tiny.gif?t=1", dims: [220, 160], size: 120000 },
            mediumgif: { url: "https://static.klipy.com/k1-med.gif", dims: [400, 300], size: 1_500_000 },
            gif: { url: "https://static.klipy.com/k1-huge.gif", dims: [800, 600], size: 22_000_000 },
          },
        },
        {
          id: "k-evil",
          content_description: "Spoofed",
          media_formats: {
            tinygif: { url: "https://evil.example/a.gif", dims: [100, 100] },
            gif: { url: "https://evil.example/a.gif", dims: [100, 100] },
          },
        },
      ],
    });
    const parsed = parseKlipyResults(payload);
    expect(parsed.apiError).toBe("");
    expect(parsed.nextCursor).toBe("cursor-24");
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]).toEqual({
      id: "k1",
      title: "Celebration Dance",
      provider: "klipy",
      previewUrl: "https://static.klipy.com/k1-tiny.gif?t=1",
      // Oversized 22 MB full gif automatically steps down to mediumgif
      sendUrl: "https://static.klipy.com/k1-med.gif",
      fallbackUrl: "https://static.klipy.com/k1-tiny.gif?t=1",
      width: 220,
      height: 160,
    });
  });

  test("parseKlipyResults surfaces invalid API key errors cleanly", () => {
    const parsed = parseKlipyResults(JSON.stringify({
      result: false,
      errors: { message: ["The provided API key is invalid."] },
    }));
    expect(parsed.items).toEqual([]);
    expect(parsed.apiError).toContain("KLIPY API key was rejected");
  });

  test("parseGiphyResults extracts URLs, preserves query params, computes nextCursor, and blocks bad hosts", () => {
    const payload = JSON.stringify({
      data: [
        {
          id: "g1",
          title: "Thumbs Up Cat",
          images: {
            fixed_width: { url: "https://media2.giphy.com/media/g1/200w.gif?cid=abc", width: "200", height: "150", size: "150000" },
            downsized: { url: "https://media2.giphy.com/media/g1/downsized.gif?cid=abc", width: "360", height: "270", size: "900000" },
            original: { url: "https://media2.giphy.com/media/g1/giphy.gif?cid=abc", width: "480", height: "360", size: "2400000" },
          },
        },
        {
          id: "g-bad",
          title: "Injected",
          images: {
            original: { url: "http://media2.giphy.com/media/bad/giphy.gif", width: "200", height: "200" },
          },
        },
      ],
      pagination: { offset: 0, count: 24, total_count: 100 },
      meta: { status: 200, msg: "OK" },
    });
    const parsed = parseGiphyResults(payload);
    expect(parsed.apiError).toBe("");
    expect(parsed.nextCursor).toBe("24");
    expect(parsed.items).toHaveLength(1);
    expect(parsed.items[0]).toEqual({
      id: "g1",
      title: "Thumbs Up Cat",
      provider: "giphy",
      previewUrl: "https://media2.giphy.com/media/g1/200w.gif?cid=abc",
      sendUrl: "https://media2.giphy.com/media/g1/giphy.gif?cid=abc",
      fallbackUrl: "https://media2.giphy.com/media/g1/downsized.gif?cid=abc",
      width: 200,
      height: 150,
    });
  });
});

describe("local GIF scanner and recents", () => {
  test("scans valid .gif files, filters by query tokens, and rejects symlinks and non-GIFs", () =>
    withTempDir((dir) => {
      const gifsDir = join(dir, "gifs");
      const outside = join(dir, "outside.gif");
      mkdirSync(gifsDir, { mode: 0o700 });
      writeFileSync(join(gifsDir, "happy_cat_dance.gif"), fakeGif(300, 200));
      writeFileSync(join(gifsDir, "sad-trombone.gif"), fakeGif(160, 120));
      writeFileSync(join(gifsDir, "not-a-gif.gif"), Buffer.from("PNG fake bytes"));
      writeFileSync(outside, fakeGif(100, 100));
      symlinkSync(outside, join(gifsDir, "escape.gif"));

      const all = scanLocalGifs([gifsDir]);
      expect(all.map((g) => g.title).sort()).toEqual(["happy cat dance", "sad trombone"]);
      const cat = scanLocalGifs([gifsDir], "dance cat");
      expect(cat).toHaveLength(1);
      expect(cat[0]!.width).toBe(300);
      expect(cat[0]!.height).toBe(200);
    }));

  test("recents deduplicate, cap at 24, filter by query, and write 0600", () =>
    withTempDir((dir) => {
      const recentsPath = join(dir, "gif-recents.json");
      for (let i = 0; i < 28; i++) {
        recordGifRecent(
          {
            id: `g-${i}`,
            title: i === 27 ? "Victory Dance" : `Clip ${i}`,
            provider: "giphy",
            previewUrl: `https://media.giphy.com/media/${i}/200w.gif`,
            sendUrl: `https://media.giphy.com/media/${i}/giphy.gif`,
            width: 200,
            height: 150,
          },
          recentsPath,
          [],
          1000 + i,
        );
      }
      expect(lstatSync(recentsPath).mode & 0o777).toBe(0o600);
      const loaded = loadGifRecents(recentsPath, []);
      expect(loaded).toHaveLength(24);
      expect(loaded[0]!.id).toBe("g-27");
      expect(filterGifRecents(loaded, "victory")).toHaveLength(1);

      // Re-using an existing item moves it to the front without duplicating
      recordGifRecent(loaded[5]!, recentsPath, [], 9999);
      const after = loadGifRecents(recentsPath, []);
      expect(after).toHaveLength(24);
      expect(after[0]!.id).toBe(loaded[5]!.id);
    }));
});

describe("searchGifs and downloadGif end-to-end with mocked fetcher", () => {
  test("online search reports missing key without hitting network, and queries KLIPY when configured", async () => {
    const emptyCfg: GifConfig = { provider: "auto", klipyKey: "", giphyKey: "", rating: "pg", localDirs: [] };
    const noKey = await searchGifs({ tab: "online", query: "cats" }, { config: emptyCfg });
    expect(noKey.ok).toBe(false);
    expect(noKey.hasKey).toBe(false);

    const seenUrls: string[] = [];
    const fetcher: GifFetcher = async (url) => {
      seenUrls.push(url);
      return {
        status: 200,
        url,
        contentType: "application/json",
        body: new TextEncoder().encode(JSON.stringify({
          results: [{
            id: "k9",
            content_description: "Laser Cat",
            media_formats: {
              tinygif: { url: "https://static.klipy.com/k9-tiny.gif", dims: [180, 140] },
              gif: { url: "https://static.klipy.com/k9.gif", dims: [400, 300] },
            },
          }],
        })),
      };
    };
    const cfg: GifConfig = { provider: "klipy", klipyKey: "aaaaaaaa_test", giphyKey: "", rating: "pg", localDirs: [] };
    const res = await searchGifs({ tab: "online", query: "laser cat" }, { config: cfg, fetcher });
    expect(res.ok).toBe(true);
    expect(res.provider).toBe("klipy");
    expect(res.items).toHaveLength(1);
    expect(seenUrls[0]).toContain("https://api.klipy.com/v2/search?");
    expect(seenUrls[0]).toContain("q=laser+cat");
  });

  test("downloadGif stages 0600 draft, falls back on oversized primary, and rejects non-GIF payloads", () =>
    withTempDir(async (dir) => {
      const draftDir = join(dir, "runtime");
      const recentsPath = join(dir, "recents.json");
      mkdirSync(draftDir, { mode: 0o700 });
      chmodSync(draftDir, 0o700);
      const cfg: GifConfig = { provider: "giphy", klipyKey: "", giphyKey: "bbbbbbbb_test", rating: "pg", localDirs: [] };

      const item: GifItem = {
        id: "g42",
        title: "High Five!",
        provider: "giphy",
        previewUrl: "https://media.giphy.com/media/g42/200w.gif",
        sendUrl: "https://media.giphy.com/media/g42/original.gif",
        fallbackUrl: "https://media.giphy.com/media/g42/downsized.gif",
        width: 200,
        height: 150,
      };

      // Primary fails size limit -> fallback succeeds
      let calls = 0;
      const fallbackFetcher: GifFetcher = async (url) => {
        calls++;
        if (url.includes("original.gif")) return { error: "Response exceeds 15 MB limit" };
        return { status: 200, url, contentType: "image/gif", body: fakeGif(320, 240, 64) };
      };
      const staged = await downloadGif(item, { config: cfg, draftDir, recentsPath, fetcher: fallbackFetcher });
      expect(staged.ok).toBe(true);
      expect(calls).toBe(2);
      expect(staged.label).toBe("high-five.gif");
      expect(staged.path.startsWith(draftDir)).toBe(true);
      expect(lstatSync(staged.path).mode & 0o777).toBe(0o600);
      expect(isGifBytes(readFileSync(staged.path))).toBe(true);
      expect(loadGifRecents(recentsPath, [])).toHaveLength(1);

      // HTML masquerading as GIF is refused
      const htmlFetcher: GifFetcher = async (url) => ({
        status: 200,
        url,
        contentType: "image/gif",
        body: new TextEncoder().encode("<html>blocked</html>"),
      });
      const rejected = await downloadGif(item, { config: cfg, draftDir, recentsPath, fetcher: htmlFetcher });
      expect(rejected.ok).toBe(false);
      expect(rejected.error).toContain("not a valid GIF");

      // Disallowed host refused before fetcher even runs
      let ran = false;
      const badItem: GifItem = { ...item, sendUrl: "https://evil.example/x.gif", fallbackUrl: undefined };
      const blocked = await downloadGif(badItem, {
        config: cfg,
        draftDir,
        recentsPath,
        fetcher: async () => { ran = true; return { error: "should not run" }; },
      });
      expect(blocked.ok).toBe(false);
      expect(ran).toBe(false);
    }));

  test("downloadGif validates local GIF containment and refuses paths outside localDirs", () =>
    withTempDir(async (dir) => {
      const allowed = join(dir, "Pictures", "GIFs");
      const other = join(dir, "secret.gif");
      mkdirSync(allowed, { recursive: true, mode: 0o700 });
      const goodPath = join(allowed, "party_parrot.gif");
      writeFileSync(goodPath, fakeGif(128, 128));
      writeFileSync(other, fakeGif(128, 128));
      const cfg: GifConfig = { provider: "local", klipyKey: "", giphyKey: "", rating: "pg", localDirs: [allowed] };
      const recentsPath = join(dir, "recents.json");

      const ok = await downloadGif(
        {
          id: `local:${goodPath}`,
          title: "party parrot",
          provider: "local",
          previewUrl: `file://${goodPath}`,
          sendUrl: `file://${goodPath}`,
          localPath: goodPath,
          width: 128,
          height: 128,
        },
        { config: cfg, draftDir: join(dir, "run"), recentsPath },
      );
      expect(ok.ok).toBe(true);
      expect(ok.path).toBe(goodPath);
      expect(ok.label).toBe("party-parrot.gif");

      const bad = await downloadGif(
        {
          id: `local:${other}`,
          title: "secret",
          provider: "local",
          previewUrl: `file://${other}`,
          sendUrl: `file://${other}`,
          localPath: other,
          width: 128,
          height: 128,
        },
        { config: cfg, draftDir: join(dir, "run"), recentsPath },
      );
      expect(bad.ok).toBe(false);
    }));

  test("fetchAllowedHttps blocks private DNS resolutions and disallowed hosts before connecting", async () => {
    const privateRes = await fetchAllowedHttps("https://api.klipy.com/v2/featured", "klipy", {
      timeout: 1000,
      maxBytes: 1024,
      accept: "application/json",
      resolver: (async () => [{ address: "169.254.169.254", family: 4 }]) as never,
    });
    expect("error" in privateRes && privateRes.error).toContain("private address");

    const badHost = await fetchAllowedHttps("https://evil.example/v2/featured", "klipy", {
      timeout: 1000,
      maxBytes: 1024,
      accept: "application/json",
      resolver: (async () => [{ address: "93.184.216.34", family: 4 }]) as never,
    });
    expect("error" in badHost && badHost.error).toContain("disallowed");
  });
});
