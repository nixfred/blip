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
    expect(dispatch).toMatch(/TOOLS = \{[^}]*"link-card"/);
    const install = readFileSync(new URL("./bridge/mac/install.sh", import.meta.url), "utf8");
    expect(install).toMatch(/for t in [^;]*\bimsg-react\b/);
    expect(install).toMatch(/for t in [^;]*\bimsg-unsend\b/);
    expect(install).toMatch(/for t in [^;]*\bimsg-edit\b/);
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
    expect(view).toContain('SourceId.bridgeArgv(chat, "imsg-unsend", hostWidget.binDir)');
    expect(view).toContain('concat(["--guid", String(message.guid || ""), "--yes"])');
    expect(view).toContain('root.note = "Undoing send…"');
    expect(menu).toContain('text: "Undo Send"');
    expect(menu).toContain("visible: menu.canUnsend && menu.textRowsShown");
    expect(menu).toContain("enabled: visible && !menu.unsendBusy");
    expect(menu.indexOf('text: "Copy message"')).toBeLessThan(menu.indexOf('text: "Undo Send"'));
  });

  test("offered only for a bubble the tool acts on, and one at a time until chat.db has answered", () => {
    expect(view).toContain("tapbacksShown: root.tapbacksOn && TapbackActions.canTapback(root.messageContext, root.activeIsGroup)");
    expect(view).toContain("readonly property bool tapbacksBusy: (hostWidget ? hostWidget.tapbackRunning === true : false) || pendingTapback !== null");
    expect(view).toContain("tapbacksBusy: root.tapbacksBusy");
    expect(view).toContain("if (root.tapbacksBusy || !root.tapbacksOn || !hostWidget || !TapbackActions.canTapback(message, root.activeIsGroup)) return");
    expect(widget).toContain("if (reactProc.running) return false");
    expect(menu).toContain("visible: menu.tapbacksShown");
    expect(menu).toContain("busy: menu.tapbacksBusy");
    expect(picker).toContain("enabled: !picker.busy");
  });

  test("spawned through the conversation's source, add or remove decided by tapback-actions.ts", () => {
    expect(view).toContain('SourceId.bridgeArgv(chat, "imsg-react", hostWidget.binDir)');
    // the pending pill and the tool are told the same thing
    expect(view).toContain("TapbackActions.pendingTapback(chat, String(message.guid), kind, current)");
    expect(view).toContain("TapbackActions.tapbackRequest(String(message.guid), kind, current)");
    expect(view).toContain('if (!request) { root.note = "That reaction is not supported"; return }');
    expect(view).toContain("hostWidget.runTapback(chat, argv, request.stdin)");
    expect(widget).toContain("if (body) reactProc.write(body)");
    expect(widget).toContain("reactProc.stdinEnabled = false");
  });

  test("keyboard: r, t or Ctrl+E on the selected bubble opens the menu, 1–6 in it pick a tapback", () => {
    // the bubbles have the keyboard then, not the draft: scripts/test-message-keys-ui.py presses them
    const keys = view.slice(view.indexOf("function historyKey(event)"), view.indexOf("function moveBubbleCursor("));
    expect(keys).toContain("if (key === Qt.Key_E) { if (shift) { if (once) startEdit(b) } else if (b) openMessageMenuAt(b, bubbleCursorItem); return true }");
    expect(keys).toContain("key === Qt.Key_R || key === Qt.Key_T) { if (b && !event.isAutoRepeat) openMessageMenuAt(b, bubbleCursorItem) }");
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
    // the number keys go through the same signal and busy gate as a click
    const strip = picker.slice(picker.indexOf("Keys.onPressed"), picker.indexOf("contentItem: Column"));
    expect(strip).toContain("choose(kind)");
    expect(menu).toContain("onChosen: function(kind) { menu.pickTapback(kind) }");
    expect(picker).toContain("else picker.choose(entry.kind)");
    const pick = menu.slice(menu.indexOf("function pickTapback"), menu.indexOf("onOpened:"));
    expect(pick.indexOf("if (menu.tapbacksBusy) return")).toBeLessThan(pick.indexOf("menu.tapbackRequested(kind)"));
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

  test("drawn at once as pending; chat.db settles it, a failure takes it away", () => {
    // The run belongs to BarWidget: the popout and the window are destroyed on
    // close, and a run owned by the view died with it, failure unsaid.
    expect(view).not.toContain("id: reactProc");
    const proc = widget.slice(widget.indexOf("id: reactProc"), widget.indexOf("// ------------------------------------------------------------ toasts"));
    expect(proc).toContain("if (code === 0) root.tapbackExited(root.tapbackChat, true)");
    expect(proc).toContain("root.tapbackFailed(root.tapbackChat, TapbackActions.tapbackFailure(code, reactProc.lastErr))");
    expect(proc).toContain("reactProc.sawStderr = true");
    // a tool that never started emits no exited: caught the way the collector is
    expect(proc).toContain("reactProc.sawExit = true");
    expect(proc).toContain("if (!reactProc.sawExit && !reactProc.running) root.tapbackFailed(root.tapbackChat, TapbackActions.TAPBACK_NOT_STARTED)");
    // a failure waits per conversation until a view showing it takes it
    expect(widget).toContain("f[chat] = text");
    expect(widget).toContain("function takeTapbackFailure(chat)");
    const exited = view.slice(view.indexOf("function onTapbackExited"), view.indexOf("// Attachment fetcher"));
    expect(exited).toContain("Object.assign({}, root.pendingTapback, { done: true })");
    expect(exited).toContain("if (!root.inThread || String(root.active.chat) !== chat) root.pendingTapback = null");
    // the tool saw the row: the load starts at once, and after done, so it may settle the pill
    expect(exited.indexOf("{ done: true })")).toBeLessThan(exited.indexOf("root.requestThreadLoad(chat)"));
    const failed = exited.slice(exited.indexOf("} else {"));
    expect(failed).toContain("root.pendingTapback = null");
    // A hidden surface (closed popout) must never steal takeTapbackFailure from the visible window.
    expect(failed).toContain("if (root.surfaceOpen && root.inThread && root.active && String(root.active.chat) === chat)");
    expect(failed).toContain("root.hostWidget.takeTapbackFailure(chat)");
    // opening the conversation later, in either surface, says it there
    const show = view.slice(view.indexOf("function showThread"), view.indexOf("clearAttachments()", view.indexOf("function showThread")));
    expect(show.indexOf('note = ""')).toBeLessThan(show.indexOf("hostWidget.takeTapbackFailure(String(t.chat))"));
    // a new tapback drops an older failure for the same conversation
    expect(view).toContain("hostWidget.takeTapbackFailure(chat)\n    root.pendingTapback = TapbackActions.pendingTapback(");
    // the dimmed pill is the only "on its way"; the status line speaks only for a failure
    expect(view).not.toContain('"tapback…"');
    expect(view).toContain('if (root.note.indexOf("tapback: ") === 0) root.note = ""');
    // every load settles against what it read, knowing whether it started after the tool's exit
    expect(view).toContain("root.threadTapbackDone = !!(root.pendingTapback && root.pendingTapback.done)");
    expect(view).toContain("root.pendingTapback = TapbackActions.pendingAfterLoad(root.pendingTapback, root.threadRunningChat, list, root.threadTapbackDone)");
    // a failed load settles too (as not showing the bubble), or the menu stays busy
    const loader = view.slice(view.indexOf("id: threadProc"), view.indexOf("id: sendProc"));
    expect(loader.split("TapbackActions.pendingAfterLoad(root.pendingTapback, root.threadRunningChat, [], root.threadTapbackDone)").length).toBe(3);
    expect(view).toContain("if (root.threadTapbackDone && root.pendingTapback && root.pendingTapback.chat === root.threadRunningChat) {");
    // the text bubble's pill and the room left for it both draw through shownTapbacks
    expect(view).toContain("readonly property var shownTapbacks: TapbackActions.shownTapbacks(modelData, root.pendingTapback)");
    expect(view).toContain("TapbackPill { mine: bubbleRow.mine; tapbacks: bubbleRow.shownTapbacks }");
    expect(view).toContain("+ (bubbleRow.shownTapbacks.length === 0 ? 0");
    expect(view).toContain("opacity: (tapbacks || []).some(function(t) { return t.pending === true }) ? 0.45 : 1");
  });
});
