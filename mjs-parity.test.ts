import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = import.meta.dir;

const PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["inbox.ts", "Inbox.mjs"],
  ["address-links.ts", "AddressLinks.mjs"],
  ["audio-waveform.ts", "AudioWaveform.mjs"],
  ["avatar-size.ts", "AvatarSize.mjs"],
  ["bin-dir.ts", "BinDir.mjs"],
  ["card-color.ts", "CardColor.mjs"],
  ["city-policy.ts", "City.mjs"],
  ["emoji-picker.ts", "EmojiPicker.mjs"],
  ["emoji-text.ts", "EmojiText.mjs"],
  ["message-queue.ts", "MessageQueue.mjs"],
  ["event-links.ts", "EventLinks.mjs"],
  ["facetime-actions.ts", "FaceTimeActions.mjs"],
  ["group-avatar.ts", "GroupAvatar.mjs"],
  ["list-keys.ts", "ListKeys.mjs"],
  ["list-landing.ts", "ListLanding.mjs"],
  ["message-actions.ts", "MessageActions.mjs"],
  ["missing-files.ts", "MissingFiles.mjs"],
  ["new-conversation.ts", "NewConversation.mjs"],
  ["panel-size.ts", "PanelSize.mjs"],
  ["read-sync-qml.ts", "ReadSync.mjs"],
  ["screen-leader.ts", "ScreenLeader.mjs"],
  ["send-state.ts", "SendState.mjs"],
  ["sidebar-width.ts", "SidebarWidth.mjs"],
  ["settings.ts", "Settings.mjs"],
  ["source-id.ts", "SourceId.mjs"],
  ["stickers.ts", "Stickers.mjs"],
  ["tapback-actions.ts", "TapbackActions.mjs"],
  ["track-links.ts", "TrackLinks.mjs"],
  ["typing-state.ts", "TypingState.mjs"],
  ["sms-draft.ts", "SmsDraft.mjs"],
  ["wheel-travel.ts", "WheelTravel.mjs"],
];

describe("QML .mjs mirror parity", () => {
  test("every shipped .mjs file is covered by the parity table", () => {
    const onDisk = readdirSync(ROOT).filter((f) => f.endsWith(".mjs")).sort();
    const mapped = PAIRS.map(([, mjs]) => mjs).sort();
    expect(onDisk).toEqual(mapped);
  });

  for (const [tsFile, mjsFile] of PAIRS) {
    test(`${mjsFile} uses catch bindings supported by Qt`, () => {
      expect(readFileSync(join(ROOT, mjsFile), "utf8")).not.toMatch(/\bcatch\s*\{/);
    });
    test(`${mjsFile} matches ${tsFile} exports`, async () => {
      const tsMod = await import(join(ROOT, tsFile));
      const mjsMod = await import(join(ROOT, mjsFile));
      const tsKeys = Object.keys(tsMod).sort();
      const mjsKeys = Object.keys(mjsMod).sort();
      expect(mjsKeys).toEqual(tsKeys);
    });
  }
});

describe("CLI modules avoid top-level await", () => {
  test("every root .ts module can be loaded without top-level await breaking require()", () => {
    const cliModules = readdirSync(ROOT)
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    const offenders: string[] = [];
    for (const file of cliModules) {
      const src = readFileSync(join(ROOT, file), "utf8");
      const mainIdx = src.indexOf("if (import.meta.main)");
      if (mainIdx < 0) continue;
      const tail = src.slice(mainIdx);
      // An async IIFE `if (import.meta.main) { (async () => { ... })(); }` is safe;
      // bare `await` or `for await` directly inside `if (import.meta.main)` turns the
      // module into an async module and breaks CJS `require()` under Bun 1.3.13+.
      if (/\bawait\b/.test(tail) && !/\(async\s*\(/.test(tail) && !/async\s+function\b/.test(tail)) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });
});
