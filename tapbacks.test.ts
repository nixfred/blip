import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// imsg-react performs Messages' own tapback actions, named in the Mac's
// language. It is opt-in: the shim refuses it before anything reaches the Mac
// unless bridge.conf says tapbacks=on. A fake ssh records what would be sent.
describe("blip-shim: tapbacks=on gates imsg-react", () => {
  const shim = new URL("./bridge/linux/blip-shim", import.meta.url).pathname;

  function run(tool: string, conf: string) {
    const dir = mkdtempSync(join(tmpdir(), "blip-tapbacks-"));
    copyFileSync(shim, join(dir, tool));
    chmodSync(join(dir, tool), 0o755);
    writeFileSync(join(dir, "ssh"), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${dir}/ssh.log"\n`);
    chmodSync(join(dir, "ssh"), 0o755);
    writeFileSync(join(dir, "bridge.conf"), `host=mac.example\nkey=${dir}/no-key\n${conf}`);
    const r = spawnSync(join(dir, tool), ["--guid", "ABC", "love"], {
      encoding: "utf8",
      env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir, BLIP_BRIDGE_CONF: join(dir, "bridge.conf") },
    });
    const log = existsSync(join(dir, "ssh.log")) ? readFileSync(join(dir, "ssh.log"), "utf8") : "";
    rmSync(dir, { recursive: true, force: true });
    return { code: r.status, err: r.stderr, log };
  }

  test("off by default: refused with EX_CONFIG, the Mac is never contacted", () => {
    for (const conf of ["", "tapbacks=off\n", "tapbacks=\n", "tapbacks=maybe\n"]) {
      const r = run("imsg-react", conf);
      expect(r.code).toBe(78);
      expect(r.err).toContain("tapbacks=on");
      expect(r.log).toBe("");
    }
  });

  test("replies have their own gate, and tapbacks=on does not open it", () => {
    for (const conf of ["", "replies=off\n", "tapbacks=on\n"]) {
      const r = run("imsg-reply", conf);
      expect(r.code).toBe(78);
      expect(r.err).toContain("replies=on");
      expect(r.log).toBe("");
    }
    const r = run("imsg-reply", "replies=on\n");
    expect(r.code).toBe(0);
    expect(r.log).toContain("imsg-reply '--guid' 'ABC'");
  });

  test("undo send has its own gate, and tapbacks=on does not open it", () => {
    for (const conf of ["", "unsend=off\n", "tapbacks=on\n", "replies=on\n"]) {
      const r = run("imsg-unsend", conf);
      expect(r.code).toBe(78);
      expect(r.err).toContain("unsend=on");
      expect(r.log).toBe("");
    }
    const r = run("imsg-unsend", "unsend=on\n");
    expect(r.code).toBe(0);
    expect(r.log).toContain("imsg-unsend '--guid' 'ABC'");
  });

  test("tapbacks=on passes it through like any bridge tool", () => {
    for (const conf of ["tapbacks=on\n", "tapbacks=ON\n", 'tapbacks="yes"\n', "tapbacks=1\n"]) {
      const r = run("imsg-react", conf);
      expect(r.code).toBe(0);
      expect(r.log).toContain("imsg-react '--guid' 'ABC' 'love'");
    }
  });

  test("the menu reads the key exactly as the shim does", () => {
    const { tapbacksOn } = require("./tapback-actions") as typeof import("./tapback-actions");
    for (const conf of [
      "tapbacks=on\n", "tapbacks = on # yes\n", "tapbacks='True'\n", "tapbacks=on\ntapbacks=off\n",
      "tapbacks=off\ntapbacks=1\n", "# tapbacks=on\n", "tapbacks=onward\n", "tapbacks=\n", "tap backs=on\n",
    ]) {
      expect({ conf, on: run("imsg-react", conf).code === 0 }).toEqual({ conf, on: tapbacksOn(conf) });
    }
  });

  test("editing has its own gate", () => {
    for (const conf of ["", "edit=off\n", "unsend=on\nreplies=on\n"]) {
      const r = run("imsg-edit", conf);
      expect([r.code, r.log]).toEqual([78, ""]);
      expect(r.err).toContain("edit=on");
    }
    expect(run("imsg-edit", "edit=on\n").log).toContain("imsg-edit '--guid' 'ABC'");
  });
  test("deleting has its own gate", () => {
    for (const conf of ["", "delete=off\n", "edit=on\nunsend=on\n"]) {
      const r = run("imsg-delete", conf);
      expect([r.code, r.log]).toEqual([78, ""]);
      expect(r.err).toContain("delete=on");
    }
    expect(run("imsg-delete", "delete=on\n").log).toContain("imsg-delete '--guid' 'ABC'");
  });
  test("getting files back from iCloud has its own gate", () => {
    for (const conf of ["", "icloud_attachments=off\n", "tapbacks=on\ndelete=on\n"]) {
      const r = run("imsg-download", conf);
      expect([r.code, r.log]).toEqual([78, ""]);
      expect(r.err).toContain("icloud_attachments=on");
    }
    expect(run("imsg-download", "icloud_attachments=on\n").log).toContain("imsg-download '--guid' 'ABC'");
  });
  test("the Mac opens a page only when it is told it may, and never with previews off", () => {
    for (const conf of ["", "mac_link_cards=off\n", "link_previews=on\n", "mac_link_cards=on\nlink_previews=off\n", "link_previews=NO\nmac_link_cards=1\n"]) {
      const r = run("link-card", conf);
      expect([conf, r.code, r.log]).toEqual([conf, 78, ""]);
    }
    expect(run("link-card", "").err).toContain("mac_link_cards=on");
    expect(run("link-card", "mac_link_cards=on\n").code).toBe(0);
  });
  test("the key gates nothing else", () => {
    const r = run("imsg", "");
    expect(r.code).toBe(0);
    expect(r.log).toContain("imsg '--guid' 'ABC' 'love'");
  });

  test("the confined key's dispatch knows the tool", () => {
    const dispatch = readFileSync(new URL("./bridge/mac/blip-dispatch", import.meta.url), "utf8");
    expect(dispatch).toMatch(/TOOLS = \{[^}]*"imsg-react"/);
    expect(dispatch).toMatch(/TOOLS = \{[^}]*"imsg-unsend"/);
    expect(dispatch).toMatch(/TOOLS = \{[^}]*"imsg-edit"/);
    expect(dispatch).toMatch(/TOOLS = \{[^}]*"imsg-delete"/);
    expect(dispatch).toMatch(/TOOLS = \{[^}]*"imsg-download"/);
    expect(dispatch).toMatch(/TOOLS = \{[^}]*"link-card"/);
    const install = readFileSync(new URL("./bridge/mac/install.sh", import.meta.url), "utf8");
    expect(install).toMatch(/for t in [^;]*\bimsg-react\b/);
    expect(install).toMatch(/for t in [^;]*\bimsg-unsend\b/);
    expect(install).toMatch(/for t in [^;]*\bimsg-edit\b/);
    expect(install).toMatch(/for t in [^;]*\bimsg-delete\b/);
    expect(install).toMatch(/for t in [^;]*\bimsg-download\b/);
    expect(install).toMatch(/for t in [^;]*\blink-card link-card\.js\b/);
    const health = readFileSync(new URL("./bridge/mac/imsg", import.meta.url), "utf8");
    expect(health).toMatch(/for tool in \([^)]*"imsg-edit"[^)]*"link-card"\)/);
  });
});

// The JXA half runs only on a Mac, but the label matcher is plain JS and
// decides which bubble gets touched: a loose match lands on a neighbour.
describe("imsg-react: bubble label matching", () => {
  const src = readFileSync(new URL("./bridge/mac/imsg-react", import.meta.url), "utf8");
  const fn = (name: string) => {
    const start = src.indexOf(`function ${name}(`);
    return src.slice(start, src.indexOf("\n}\n", start) + 2);
  };
  const norm = src.slice(src.indexOf("function norm("), src.indexOf("\n", src.indexOf("function norm(")));
  const { parseLabel, bodyIs, linkBodyIs } = new Function(
    `${norm}\n${fn("parseLabel")}\n${fn("bodyIs")}\n${fn("stripReactionSuffix")}\n${fn("linkBodyIs")}\nreturn { parseLabel, bodyIs, linkBodyIs };`,
  )();
  const matches = (label: string, text: string) => {
    const L = parseLabel(label);
    return !!L && bodyIs(L.body, text);
  };
  const matchesLink = (label: string, q: { text: string; link: { hosts: string[]; title: string } }) => {
    const L = parseLabel(label);
    return !!L && linkBodyIs(L.body, q);
  };

  test("the text alone, or followed by its tapback annotation", () => {
    expect(matches("Ann, ok, 18:03", "ok")).toBe(true);
    expect(matches("Ann, ok, 2 reactions, You laughed at this, 18:03", "ok")).toBe(true);
    expect(matches("Ann, ok, 1 reaction, Bo loved this, 6:03 PM", "ok")).toBe(true);
    expect(matches("Ann, ok, 3 reactions, Latest: Bo loved this, 18:03", "ok")).toBe(true);
    expect(matches("Ann, ok, 3 reactions, 2 hearts, 1 thumb up, 18:03", "ok")).toBe(true);
    expect(matches("Ann, ok, 2 reactions, 1 sticker, Bo reacted with 🔥, 18:03", "ok")).toBe(true);
    expect(matches("Ann, a, b, 18:03", "a, b")).toBe(true);
  });

  test("never a longer text that starts the same way", () => {
    expect(matches("Ann, ok, see you, 18:03", "ok")).toBe(false);
    expect(matches("Ann, ok, I loved this, 18:03", "ok")).toBe(false);
    expect(matches("Ann, ok, Latest: I loved this, 18:03", "ok")).toBe(false);
    expect(matches("Ann, ok, 2 hearts, 18:03", "ok")).toBe(false);
    expect(matches("Ann, ok, 2 reactions, and more, 18:03", "ok")).toBe(false);
    expect(matches("Ann, okay, 18:03", "ok")).toBe(false);
  });

  test("12-hour clocks read as 24-hour", () => {
    expect(parseLabel("Ann, ok, 6:03 PM").time).toBe("18:03");
    expect(parseLabel("Ann, ok, 12:05 AM").time).toBe("00:05");
  });

  test("link bubbles and rich-link cards match host, title+host, image count, and reactions", () => {
    const bare = { text: "https://www.example.com/x", link: { hosts: ["example.com"], title: "" } };
    expect(matchesLink("Your iMessage, example.com, 10:26 AM", bare)).toBe(true);
    expect(matchesLink("Your iMessage, example.com, You loved this, 10:26 AM", bare)).toBe(true);
    expect(matchesLink("Ann, Example Domain, example.com, 1 image, 10:26 AM", bare)).toBe(true);
    expect(matchesLink("Ann, https://www.example.com/x, 10:26 AM", bare)).toBe(true);
    expect(matchesLink("Ann, other.com, 10:26 AM", bare)).toBe(false);

    const card = {
      text: "https://on.soundcloud.com/abc",
      link: { hosts: ["soundcloud.com", "on.soundcloud.com"], title: "Track Title" },
    };
    expect(matchesLink("Ann, Track Title, soundcloud.com, 1 image, 9:46 AM", card)).toBe(true);
    expect(matchesLink("Ann, Track Title, soundcloud.com, 1 image, 1 reaction, You liked this, 9:46 AM", card)).toBe(true);
    expect(matchesLink("Ann, soundcloud.com, 9:46 AM", card)).toBe(true);
    expect(matchesLink("Ann, Track Title, other.com, 9:46 AM", card)).toBe(false);

    // A shared post says the post after the site (macOS 27.3).
    const post = {
      text: "https://x.com/avabrooks/status/2134000000000000001?s=42",
      link: { hosts: ["x.com"], title: "Ava Brooks (@avabrooks) 110 likes · 6 replies" },
    };
    const said = "Your iMessage, Ava Brooks (@avabrooks)\n110 likes · 6 replies, x.com, Some words: What a view, really.";
    expect(matchesLink(`${said}, 8:27 PM`, post)).toBe(true);
    expect(matchesLink(`${said}, 1 reaction, Ann loved this, 8:27 PM`, post)).toBe(true);
    expect(matchesLink("Your iMessage, Dev Shah (@devshah) 2 likes, x.com, Some words: What a view, really., 8:27 PM", post)).toBe(false);
    expect(matchesLink("Your iMessage, Ava Brooks (@avabrooks) 110 likes · 6 replies, x.community, Hm, 8:27 PM", post)).toBe(false);
    expect(matchesLink("Your iMessage, x.com, Some words: no title to go by, 8:27 PM", post)).toBe(false);
  });
});

// The menu half. QML has no unit tests; these pin the wiring the logic in
// tapback-actions.ts depends on.
describe("message menu: tapbacks", () => {
  const view = readFileSync(new URL("./BlipView.qml", import.meta.url), "utf8");
  const widget = readFileSync(new URL("./BarWidget.qml", import.meta.url), "utf8");
  const menu = readFileSync(new URL("./MessageMenu.qml", import.meta.url), "utf8");
  const picker = readFileSync(new URL("./ReactionPicker.qml", import.meta.url), "utf8");

  test("off by default, from the same parser as the tests above", () => {
    expect(widget).toContain("property bool tapbacks: false");
    expect(widget).toContain("root.tapbacks = TapbackActions.tapbacksOn(t)");
    expect(widget).toContain("root.tapbacks = false;");
    expect(view).toContain("readonly property bool tapbacksOn: hostWidget ? hostWidget.tapbacks === true : false");
    expect(widget).toContain("property bool unsend: false");
    expect(widget).toContain("root.unsend = TapbackActions.unsendOn(t)");
    expect(widget).toContain("root.unsend = false;");
    expect(view).toContain("readonly property bool unsendOn: hostWidget ? hostWidget.unsend === true : false");
    expect(view).toContain('hostWidget.act({ kind: "unsend", chat: String(root.active.chat), guid: String(message.guid) })');
    expect(menu).toContain('text: "Undo send"');
    expect(menu).toContain("visible: menu.canUnsend && menu.textRowsShown");
    expect(menu.indexOf('text: "Copy message"')).toBeLessThan(menu.indexOf('text: "Undo send"'));
  });

  test("offered only for a bubble the tool acts on, and never made to wait", () => {
    expect(view).toContain("tapbacksShown: root.tapbacksOn && TapbackActions.canTapback(root.messageContext, root.activeIsGroup)");
    expect(view).toContain("if (!root.tapbacksOn || !hostWidget || !TapbackActions.canTapback(message, root.activeIsGroup)) return");
    expect(menu).toContain("visible: menu.tapbacksShown");
    for (const file of [view, menu, picker]) expect(file).not.toMatch(/tapbacksBusy|unsendBusy|picker\.busy/);
  });

  test("keyboard: r or Ctrl+E on the selected bubble opens the menu, 1–6 in it pick a tapback", () => {
    // the bubbles have the keyboard then, not the draft: scripts/test-message-keys-ui.py presses them
    const keys = view.slice(view.indexOf("function historyKey(event)"), view.indexOf("function moveBubbleCursor("));
    expect(keys).toContain("if (key === Qt.Key_E) { if (shift) { if (once) startEdit(b) } else if (b) openMessageMenuAt(b, bubbleCursorItem); return true }");
    expect(keys).toContain("key === Qt.Key_R) { if (b && !event.isAutoRepeat) openMessageMenuAt(b, bubbleCursorItem) }");
    expect(view).toContain("messageMenu.keyHints = true");
    expect(view).toContain("historyKeys.forceActiveFocus()\n        Qt.callLater(root.settleHistoryKeys)");
    // the row has the keys on open, and Menu's Up/Down reach it: Qt skips an
    // item without activeFocusOnTab and gives focus only to a MenuItem
    expect(menu).toMatch(/if \(menu\.tapbacksShown\)\s*\{?\s*menu\.currentIndex = 0/);
    expect(menu).toContain("onCurrentIndexChanged: if (menu.currentIndex === 0 && menu.tapbacksShown) tapbackStrip.forceActiveFocus()");
    expect(menu).toContain("    activeFocusOnTab: menu.tapbacksShown");
    expect(menu.indexOf("id: tapbackStrip")).toBeLessThan(menu.indexOf("\n  MessageRow {"));
    // a marked cell is a classic, or one of the emoji used lately in the row under the strip
    expect(picker).toContain("var kind = !marked ? TapbackActions.tapbackForKey(event.text)");
    expect(picker).toContain(": cursor >= TapbackActions.TAPBACK_STRIP ? TapbackActions.emojiKind(quick[cursor - TapbackActions.TAPBACK_STRIP] || \"\")");
    expect(picker).toContain(": TapbackActions.TAPBACKS[cursor].kind");
    // the number keys go through the same signal as a click
    const strip = picker.slice(picker.indexOf("Keys.onPressed"), picker.indexOf("contentItem: Column"));
    expect(strip).toContain("choose(kind)");
    expect(menu).toContain("onChosen: function(kind) { menu.pickTapback(kind) }");
    expect(picker).toContain("else picker.choose(entry.kind)");
    // Left/Right mark one along the row, Enter/Space pick it; unmarked, Enter stays the menu's
    expect(strip).toContain("cursor = TapbackActions.moveTapbackCursorRows(cursor, event.key === Qt.Key_Right ? 1 : -1, quickShown)");
    // Down/Up move between the strip and the row under it; a key that is not the picker's is not accepted, so the menu has it
    expect(strip).toContain("var next = TapbackActions.stepTapbackRow(cursor, event.key === Qt.Key_Down ? 1 : -1, quickShown)");
    expect(strip).toContain("if (next === null) return");
    expect(picker).toContain("readonly property int quickShown: expanded ? 0 : quick.length");
    expect(picker).toContain("picker.activeFocus && picker.cursor === TapbackActions.TAPBACK_STRIP + recent.index");
    expect(strip).toContain("var marked = cursor >= 0 && (event.key === Qt.Key_Return || event.key === Qt.Key_Enter || event.key === Qt.Key_Space)");
    expect(menu).toContain("tapbackStrip.reset(menu.keyHints)");
    expect(picker).toContain("cursor = TapbackActions.initialTapbackCursor(currentKind, keyboard, quick.map(function(e) { return TapbackActions.emojiKind(e) }))");
    expect(picker).toContain("picker.activeFocus && picker.cursor === classic.index");
  });

  test("an open menu survives a reload and follows its message (Ctrl+E while a tapback lands)", () => {
    // parented to the bubble's row, the menu closed when the Repeater rebuilt it
    const at = view.slice(view.indexOf("function openMessageMenuAt"), view.indexOf("readonly property bool tapbacksOn"));
    expect(at).toContain("messageMenu.popup(root, at.x, at.y)");
    expect(at).not.toContain("messageMenu.popup(item");
    const changed = view.slice(view.indexOf("onBubblesChanged: {"), view.indexOf("property bool pinToBottom"));
    expect(changed).toContain("var m = MessageActions.bubbleIndexByGuid(bubbles, menuGuid)");
    expect(changed).toContain("if (m >= 0) messageContext = bubbles[m]");
    expect(changed).toContain("else messageMenu.close()");
  });

  test("the selected bubble stays selected when its tapback lands (a reload)", () => {
    expect(view).toContain("var keep = bubbleCursorGuid");
    expect(view).toContain("if (keep !== \"\") Qt.callLater(root.restoreBubbleCursor, keep)");
    expect(view).toContain("var i = MessageActions.bubbleIndexByGuid(bubbles, guid)");
    expect(view).not.toContain("onBubblesChanged: clearBubbleCursor()");
  });

  test("shown at once; the run belongs to BarWidget, and every load settles against what it read", () => {
    // the popout and the window are destroyed on close: scripts/test-action-queue-ui.py runs the queue itself
    expect(widget).toContain("ActionQueue {");
    expect(view).not.toMatch(/bridgeArgv\([^)]*"imsg-(react|edit|unsend|delete)"/);
    expect(view).toContain("root.threadActsDone = MessageQueue.doneIds(root.acts)");
    const loader = view.slice(view.indexOf("id: threadProc"), view.indexOf("// imsg-react runs in hostWidget"));
    expect(loader).toContain("hostWidget.setActs(left.acts)");
    const settled = loader.indexOf("MessageQueue.afterLoad(root.acts, root.threadRunningChat, list, root.threadActsDone, TapbackActions.myTapback)");
    expect(settled).toBeGreaterThan(0);
    expect(settled).toBeLessThan(loader.indexOf("list = MessageQueue.overlay(list, left.acts, root.threadRunningChat)"));
    expect(loader.indexOf("list = MessageQueue.overlay(")).toBeLessThan(loader.indexOf("var j = JSON.stringify(list)"));
    expect(view).toContain("TapbackPill { mine: bubbleRow.mine; tapbacks: bubbleRow.shownTapbacks; row: bubbleRow }");
    expect(view).toContain("+ (bubbleRow.shownTapbacks.length === 0 ? 0");
  });
  test("a refusal is loud: on the message, on the status line, and as a notification elsewhere", () => {
    expect(view).toContain('objectName: "blipRefused"');
    expect(view).toContain('!root.refusalInSight(a.guid))\n        root.note = MessageQueue.refusal(a) + ": " + a.reason');
    expect(view).toContain('visible: !!refusedRow.refused && refusedRow.refused.final !== true');
    // fixed words only: a notification can be kept on disk
    expect(widget).toContain('root.fireToasts([{ chat: a.chat, name: "⚠ " + MessageQueue.refusal(a), refused: true,');
    expect(widget.split("root.fireToasts([{ chat: a.chat,")[1]!.split("}])")[0]).not.toMatch(/reason|text|words/);
  });
});
