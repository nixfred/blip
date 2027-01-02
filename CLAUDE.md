# Blip — agent notes

Blip is an Omarchy (QuickShell/QML) bar plugin that puts iMessage on Linux by
treating a Mac as the gateway. Read this before touching anything.

## Shape

```
(Mac side)    bridge/mac/           VENDORED from claude-on-mac (pin in bridge/BRIDGE-VERSION; refresh with
              imsg imsg-send        scripts/sync-bridge.sh <rev>). Installed to ~/.blip/bin on the Mac by
              contacts tcc-check    bridge/mac/install.sh. Blip is ONE source for release (Fred's rule).
              blip-dispatch         forced-command gate for ~/.ssh/blip_ed25519: only the tools in its TOOLS set run.
                                    imsg: sqlite read of chat.db, `--rich` (tapbacks/read_at/reply_to/
                                    attachments/error), `watch`, `attachment`, `chats`; Recently Deleted hidden.
(Linux side)  bridge/linux/blip-shim installed under each command name by scripts/blip-setup
                                    (bin_dir= in bridge.conf moves them; bin-dir.ts parses it);
                                    reads ~/.config/blip/bridge.conf (host=, remote_bin='$HOME/.blip/bin'
                                    single-quoted, expands on the Mac). No preflight. Exit 69 means offline.
                                    Blip only ever calls the shims via shimPath() (TS) or hostWidget.binDir
                                    (QML) — never a literal ~/bin path. No hostnames in code, ever.
                                    A spawn about ONE conversation (thread, catch-up rows, read push,
                                    avatar, file send, text send) asks source-id.ts which bridge answers:
                                    bridgeFor() (TS) / SourceId.bridgeArgv() (QML). Stock Blip has one
                                    source and every id resolves to the shim above, byte-identical (#70).
contact-review.ts                   bounded read-only contact broker, view models, fingerprint cache.
ContactReview.qml                   compact review and scan, opened from conversations.
collector.ts                        poll → {threads, unread, toast, folders}. Pure functions + one spawn.
inbox.ts                            which list a conversation is on: Messages, Unknown or Spam → Inbox.mjs.
thread.ts                           one conversation → decorated bubbles. Pure + one spawn.
address-find.ts                     where a street address is in a message: three North American shapes, guessed narrowly. Bun only
                                    (its patterns use \p{L}, which QML's engine refuses). linkify() anchors each one as a link.
address-links.ts                    that link, `geo:0,0?q=<address>`, made and read back in one place → AddressLinks.mjs. A click
                                    opens it in the desktop's map, or in OpenStreetMap in the browser when the desktop has none.
date-find.ts                        where a day or a time is in a message and which one it means, from when it was sent. Bun only.
place-search.ts                     places for the event card's Location while it is typed (`place_search=on`): stdin words → Photon.
event-links.ts                      the `blip-event:` link it becomes, and the event's first title → EventLinks.mjs. EventCard.qml
                                    is the card a click opens; calendar-event.ts gives it to the desktop's calendar as an .ics.
track-links.ts                      parcel numbers in a message, each held to its carrier's check digit, and the `blip-track:` link one
                                    becomes → TrackLinks.mjs. It opens the carrier's page through map-window.ts; TrackMenu.qml picks of several.
map-window.ts                       the map as a window of its own: the desktop's web map in a browser app window, placed by a
                                    Hyprland rule (floating, a quarter of the display, centred or beside the popout's card).
                                    Bun only; address on stdin.
TapbackPeople.qml                   whose tapback is whose: the card over a message's pill, on hover, a click, `w` or from its menu.
message-queue.ts                    what was done to a message and is not in chat.db yet (tapback, edit, Undo Send, Delete, Send as Text
                                    Message): laid over the conversation at once, one at a time on the Mac → MessageQueue.mjs. ActionQueue.qml runs it.
missing-files.ts                    files the Mac does not have on its disk (Messages in iCloud): which one its Messages is asked for next, what is
                                    clicked first, then what is on screen → MissingFiles.mjs. AttachmentDownloads.qml runs imsg-download.
transcribe.ts                       a voice message's words (`transcripts=on`), by Voxtype's Whisper on this machine. `--engine whisper` alone can
                                    upload (its `mode = "remote"`, measured on 1.4.1): keep our own config AND `unshare --net`. Sound on
                                    stdin, words on stdout, never a file. Transcripts.qml runs it, on BarWidget, one at a time, only when asked.
voice-record.ts                     a voice message for the draft (`voice_messages=on`): pw-record's sound in memory → an M4A draft, by ffmpeg. It is sent as a
                                    file: Messages did not mark one sent by script (CAF and M4A, macOS 27.3). VoiceRecorder.qml is the strip
                                    over the draft. The microphone lives as long as the helper's stdin, so no view can leave it open.
emoji-text.ts                       which parts of a message are emoji → EmojiText.mjs. A bubble draws one to three
                                    emoji alone large and bare, and emoji among words larger than the words.
QuickLook.qml                       a picture opened from a conversation, in Blip's own window: Esc, Space, q or a click puts it
                                    away, Enter hands it to the desktop's viewer (Omaview closes on q alone).
InboxPanel.qml                      saved messages, search in a conversation, and its photos (a grid, videos too), files and links. A gallery section comes a page
                                    at a time (`search.ts --page`, by time, so no Mac tool changed), and only the pictures on screen are fetched, a few at a time.
SendQueue.qml                       every send but a reply: texts, a draft's files, a new group's first message. On BarWidget, so a hidden window loses none.
rename-group.ts                     a group's new name (JSON on stdin) → `imsg-read --rename`, the name on stdin there too.
RenameGroup.qml                     its card, from the conversation menu; BarWidget owns the ten-second process.
fetch.ts                            attachment id → ~/.cache/blip/att (0700/0600, 500MB LRU).
video-playback.ts                   a fetched video → the plain MP4 a bubble plays (`<id>-play-`): container checked, picture and sound copied, not
                                    re-encoded. VideoSurface.qml draws it, VideoControls.qml is what lies over it.
save-attachment.ts                  Save image… / Save…: a fetched ORIGINAL (`-orig-`/`-jpg-`, never `-prev-`)
                                    → zenity save picker → pinned-folder copy, 0600, link(2) so nothing is
                                    ever replaced ("name (2).ext"). Offered only for openableMime types.
send-state.ts                       shared recipient validation, UTF-8 sizes and retry policy → SendState.mjs
send-file.ts                        local file + caption → imsg-send --file-stdin --text-stdin-bytes N
                                    checks the captured group GUID again against the latest local cache.
ToastAvatar.qml                     the avatar a desktop notification carries: ThreadAvatar drawn to a file beside the photos.
avatar.ts                           handle → ~/.cache/blip/avatars (imsg avatar; JPEG/PNG magic
                                    checked; .none negative marker; 7-day TTL). `--batch`: handles on
                                    stdin, one JSON line each, disk before Mac. `--retry` trusts a .none
                                    for 15 min, never skips it (skipping cost ~45 s per window open).
                                    The url map lives in BarWidget.avatarCache: the window is rebuilt.
emoji-recents.ts                    the emoji used lately: the 21 most recent, most used first, lead the composer's picker, the
                                    list a typed `:` opens and the tapback picker (rides in EmojiPicker.mjs). emoji-recents-store.ts
                                    keeps them in ~/.local/state/blip/emoji-recents.json and starts them from the Mac's own
                                    messages (`history`: one read-only `recent`); EmojiRecents.qml holds them on BarWidget.
paste.ts                            clipboard snapshot → draft image in $XDG_RUNTIME_DIR/blip or text.
BarIcon.qml                         the icons of the top buttons, drawn at the weight of the composer's + and smiley (2 px strokes, the
                                    theme's colour); a font's arrows and dots are hairlines beside those.
ComposerMenu.qml                    the draft's right-click menu, in Blip's colours: hunspell's suggestions for the misspelled word
                                    under the pointer (`spellcheck.ts --suggest`, one word on stdin), then Cut, Copy, Paste, Select All.
list-landing.ts                     where the list cursor starts when Blip opens: the conversation holding the newest
                                    RECEIVED message (the collector's `last_in_ts`) → ListLanding.mjs.
list-keys.ts                        where an arrow takes the list cursor: the pinned tiles are a grid (the tile beside, over
                                    and under), the rows under them a list → ListKeys.mjs.
toast-allowlist.ts                  local allowlist load/set helper; bounded JSON stdin, atomic private writes.
blocklist.ts                        local blocklist (~/.config/blip/blocklist.json, 0600 atomic) + normalized DM matching;
                                    hides blocked 1:1 senders locally while `imsg` also hides Apple Blocked Contacts
                                    (com.apple.cmfsyncagent.plist) and `imsg-read --block` syncs blocks to Apple Messages.
sidebar-width.ts                    how wide the window's list is: 240 to 400, or a 92 rail of avatars → SidebarWidth.mjs.
wheel-travel.ts                     which scroll event is a mouse wheel's (its phase) and how far it moves a list: 120 px a notch,
                                    a finger's pixels 1:1 → WheelTravel.mjs.
screening.ts                        Messages' own "Screen unknown senders" switch, on or off → `imsg-read --screening`.
settings.ts                         what each bridge.conf key in the Settings sheet means and how one line is changed → Settings.mjs.
                                    settings-store.ts writes one ({key, value} on stdin); SettingsPanel.qml draws them; BarMenu.qml
                                    is the bar icon's right-click menu.
sms-handler.ts                      which app the desktop opens `sms:` links with; makes it Blip or not. The key alone does not, so the sheet asks when it opens.
sms-link.ts                         `sms:` link → one phone number → IPC `smslink` (what blip-sms.desktop runs; `sms_links=on`).
BarWidget.qml                       the single poller, badge, toasts, IPC.
Panel.qml                           list view + conversation view + compose. Renders only.
manifest.json                       plugin id nixfred.blip
```

Logic lives in TypeScript where it can be unit-tested (`bun test`). QML renders
what it is handed. Keep it that way.

## Invariants — do not break

- **Never send to a handle for a group.** A group thread's `handle` is whichever
  member spoke last. `resolveSendTarget()` in `send-state.ts` checks the
  chat and confirmed aliases for text, retry, file and FaceTime sends. Groups send
  `--chat-id <full guid>` (`any;+;<32hex>`, or `<Service>;+;chat<digits>` on
  Macs that keep one chat row per service — `imsg groups` returns ONE row per
  identifier, the newest, so an empty shell never wins; #8), DMs send `--to <chat>`.
  A new multi-recipient draft has no GUID yet. Only its first text message uses
  `send-group.ts` → `imsg-send --new-group-stdin --yes` → `group_compose.py`.
  Recipients and body cross bounded stdin; the native Messages composer must
  expose exactly the requested addresses before Return is pressed. This shares
  the read-push UI lock and never falls back to a participant handle. Resolve
  a newly created GUID from the outbound row, exact body, and full participant
  set; ambiguous creation is a failure. Pending sends move to the confirmed
  chat in memory. An uncertain send is never automatically retried.
  Before opening the native composer, look for an existing live group whose
  complete recipient set matches. An addresses deep link can reopen that
  group without a To field, so reuse its verified GUID through the normal
  AppleScript send instead. If several groups have exactly those recipients,
  resume the most recently active one. Confirm the send only in that chat;
  never include groups with extra members or use an old service row's recipients.
- **Keys on the Mac go to one process, never through System Events.** On a macOS 27.3 VM (2026-12-23) its `key code`
  reached nothing and raised nothing: a new group's first message stayed in its field. `press_key` in `imsg-read` posts a
  CGEvent to a pid (Escape in `imsg-react` and `imsg-facetime`); `group_compose.py` does the same for Return inside its
  script, right after its last check. Measured there: a group made and confirmed in 16 s, and a tapback picker closed.
- **Two read marks.** `watermark` = what the collector has seen (drives toasts).
  `readMark` / `readMarks[chat]` = what the user has looked at (drives the badge
  and the blue dots). Collapsing them makes the badge flash and reset.
- **What just arrived is asked of the row's number, not only of its time** (Jon, 2026-12-26, macOS 27.3). A message's
  time is when it was SENT, in whole seconds, so `ts > watermark` alone misses one that lands in the second of the newest
  one seen (4 of 210 landed so in five days) and one that lands after a message sent later: unread, and nothing says so.
  `arrivedSince` (collector.ts) is the one rule for notifications, security codes, the share sheet and a new group's
  lookup, by the highest row number the last poll had (`seenRow`). Three things to keep. At most ten minutes behind the
  mark, because iCloud copies history in under new numbers. The self-thread goes by time alone: its echo lands a moment
  later in the same second. And `seenRow` is that poll's own highest, never the highest ever: another Mac counts from elsewhere.
- **Unread = BOTH sides agree** (1.3.2): Apple-side `is_read`=0 (imsg ≥1.9.0
  `read`; phone-synced via Messages in iCloud) AND newer than the local mark.
  Phone-read clears Blip within a poll; Blip-read also reaches the Mac when
  `push_read=thread` is enabled (DMs and groups, through Messages, never SQL writes).
  Complete read-state snapshots reconcile the Mac independently of the preview
  window; local marks apply to local-only reads. The self-thread never counts.
  The exception to "both sides": under `push_read=thread` the Mac's CONFIRMED state
  replaces the historical local marks for DMs and groups, so Apple-side alone decides
  (a pending intent still overrides it); see "Read sync is an acknowledged, durable
  action queue" below. Tapback rows never count toward the badge, but an incoming reaction DOES
  participate in the read-state snapshot: Messages can mark a reaction unread
  without changing the prior text row.
  chat.db carries GHOST is_read=0 rows years old — never trust is_read alone.
- **Read marks are per-chat, clamped to now, and --seen-based.** A message
  can carry a FUTURE timestamp (tz skew); a mark taken from the global max
  once suppressed unrelated threads until "tomorrow". The panel passes the
  newest VISIBLE activity ts (`--seen`) so mid-round-trip arrivals stay unread.
  A load that showed no message has no `--seen` and reads nothing.
  Rich reactions carry `activity_ts`; decorated bubbles expose `seen_ts` without
  changing their original display timestamp. Pending sends never advance it.
- **Every stamp inside Blip is UTC; local time is a DISPLAY concern.** The
  bridge emits ISO-8601 UTC to the second (`2026-09-07T18:33:12Z`, `fmt_ts`),
  because fixed-width UTC is the one format whose LEXICAL order is
  chronological order — which every watermark, ledger, `maxTs` and `a.ts <
  b.ts` in the collector silently assumes. Naive Mac wall clock broke that
  twice: against a Linux clock in another zone every mark sat ahead of every
  message (nothing unread), and in the DST fall-back hour the Mac's own clock
  repeats, so two messages an hour apart carried the same string. Convert to
  the reader's zone only when rendering — `localDay()`/`formatStamp()` in
  thread.ts, `stampMs()`/`localDay()`/`fmtTime()` in BlipView. NEVER slice a
  date out of a stamp (`ts.slice(0, 10)`) to find its day: that is UTC's day,
  and the divider belongs at the reader's midnight. `imsg`'s plain-text
  renders keep `fmt_ts_local` — a human reading `imsg recent` wants the time
  they remember; every JSON field is `fmt_ts`.
  **Stamps are normalised at the two fetch doors** (`fetchMessages` in
  collector.ts, `loadThread` in thread.ts) via `toUtcStamp`, and `loadState`
  migrates the marks a pre-UTC release wrote. Both halves are load-bearing
  together: migrating the marks while the bridge still emitted naive stamps
  would sort every message BELOW every mark (`" "` < `"T"`) and silently
  empty the badge and the toasts. Legacy stamps are read as Linux-local —
  exact whenever the Mac shared the zone, which is every setup where the old
  format looked right. The suite runs pinned to `TZ=UTC` (test-setup.ts),
  where all of this is invisible; `timezone.test.ts` and
  `bridge/mac/test_wire_time.py` set their own zones and are what actually
  cover it.
- **Reads are optimistic-with-suppression.** Persistent read state moves only
  via collector runs (~1 s), so BarWidget applies reads to the local model
  IMMEDIATELY and remembers them in `localReads[chat]` (thread last_ts at
  read time, 60 s TTL). Every collector result is filtered through that
  ledger — a poll in flight when the user opened a thread must not resurrect
  the dot for one round-trip. A chat only shows unread again when a NEWER
  inbound exists. Refreshes carry `activeReadChat()` so a message landing in
  the conversation being READ is counted read in the same run — never
  flashed. Same-chat read refreshes coalesce in the queue.
- **Sends are optimistic.** `send()` draws the bubble (`pending: true`,
  "Sending…") and clears the field BEFORE imsg-send runs; text sends queue.
  `pendingSends` (the host's, plus its replies) rides every thread reload on
  stdin (`--pending-stdin`) and `withPendingSends()` in thread.ts keeps each
  bubble until a real from-me row with the same text lands, resolving one
  send per row. `afterGuid` excludes rows already visible at Enter, even if
  their text matches within the allowed clock skew. `retryOf` keeps the
  original failed row from resolving its own retry. An outstanding retry
  owns that row until reconciled. Only an explicit refusal restores a draft.
  A crash, timeout or connection failure can follow a successful dispatch.
  Keep the warning, with no retry action, until delivery can be checked.
  Invalidate `bubblesJson` whenever the displayed model changes. Cache the
  snapshot only after installing the new list, so an identical snapshot
  following a failed refresh can redraw a cleared conversation.
  The read watermark (`--seen`) skips pending bubbles: their ts
  is THIS machine's clock. A failed send retains its bubble with a failure reason in memory. Never go back to "wait 1.5 s, then reload".
- **A send belongs to the host, never to the view it was written in** (2026-12-31). Hiding the window destroys its view,
  and the queue was in it: a second text that still waited was gone, and nothing said so. `SendQueue.qml`, in BarWidget,
  has the texts, a draft's files and a new group's first message, each with its own process; the views draw the bubble,
  read `sends.pending` and hear how it ended. Three things to keep. Only the view that sent it (`from`) gets a refused text
  back in its draft. A failure nobody is reading is a notification in fixed words, but one Messages has a row for
  (`inMessages`) is the collector's to tell. And what may have gone is kept as unconfirmed, never sent again.
  `scripts/test-send-queue-ui.py` destroys the view half-way.
- **One draft, however many fields show it** (2027-01-02). The popout and the window can have the same conversation open.
  Every edit goes into `draftCache` at once, so a field that differs from it is behind, never ahead, and `followDraft` takes
  the shared text. Before, sending from a field with older words deleted the newer draft in the other. A new group's draft
  moves to its real id before the view does, so `groupEnded` follows once more. Each bar has its own `draftCache`: the
  popout on another display does not share it.
- **A receipt is words on the line under a bubble, never a line of its own** (Jon, 2026-12-09: "Delivered"
  and "Read" popping in shifted the whole conversation). The newest sent message shows `9:42 AM · Delivered`,
  then `9:42 AM · Read 9:43 AM`, on the time line it already has. As its own row the receipt was 20 px that
  came and went, twice per send: when the row landed, the message above gave its receipt up and everything
  over it stepped DOWN; a second later "Delivered" added a row under the new message and everything stepped
  back UP. Two things keep the conversation still, and both are needed. The receipt is a second Text inside
  the time row (plain text, so the bold is its own item, not markup), and the two share the column's width
  in whole pixels: a row wider than the panel stretches the conversation. And a send in flight is the newest
  sent message from the moment it is drawn: `sendInFlight` (send-state.ts) is true while a pending bubble
  that has not failed is in the list, `receiptHeld` binds it, and every bubble reads its receipt through
  `bubbleRow.receipt`, which is empty while it holds. So the old receipt leaves WITH the new bubble, when
  the list moves anyway, not a second later on its own. thread.ts is not part of this: it leaves the
  receipt where the Mac's rows put it, because a FAILED send is not a sent message and the receipt above it
  must come back, which a list the view had edited could not do without a reload. Do not read
  `modelData.receipt` anywhere else. `scripts/test-receipt-line-ui.py` takes the shipping line through a
  send. Its stand-in bubble sits between the shipping row's spacers: without them a row whose status line
  is hidden cannot grow past its bubble (a layout is capped by what its children allow), does not span the
  column, and every position measured from it is wrong.
- **A DM sends on what its own messages say, never on the Mac's chat label.** `imsg chats` reports the
  chat row's `service_name`. On a gateway where one row holds the whole conversation (observed on macOS
  27.2), that label follows the Mac's OWN last send, Blip's included, so trusting it loops. On 2026-11-12, a
  contact texting on RCS stayed labelled iMessage and every send failed with error 22. Another stayed
  labelled SMS and got plain SMS. `sendServiceForMessages` decides from rows in two places. In the
  collector it reads the preview window: `mergeChats` keeps that answer for every DM with rows under its
  own id, and the label names only the rest. In `thread.ts` it reads the opened conversation
  (`threadSendService`) and reports it as `service`, which BlipView prefers through
  `SendState.sendServiceArg`. #97, #147 and #151 each guarded one direction of this same loop.
  **Only rows under the id the send goes `--to` count** (`target`; `foldThreadAliases` keeps the
  canonical's own service). A merged phone + email conversation carries both handles' rows. Deciding from
  all of them sent SMS to the email, and iMessage to an Android number after they last wrote from the
  email (#165 review). No own rows means no answer, and the label stands. An address that is not a phone
  number never gets SMS. It gets RCS only after texting us on RCS, as `name@rbm.goog` business agents do.
  A read receipt outranks `error` (`sendFailed`) only for SMS and RCS in a 1:1, because the Mac
  logs error 4 on plain SMS it relays to an RCS contact and the iPhone delivers it anyway. Thread loads
  are `--rich` and carry the receipt. The collector's `recent` rows are not, so its failure toast still
  fires for that SMS.
  **Whether iMessage reaches them is what the NEWEST iMessage says, never an older one** (`reachedByImessage`, Jon,
  2026-12-26). Somebody who leaves iMessage has any number that worked; taken for the answer, they failed every other
  send for good. Only error 22 says "not on iMessage": 3 of 14 failures on one Mac, never followed by an iMessage that
  worked, and the other 11 always were, so those turn one message green and no more. An iMessage that has yet
  to arrive (`undelivered`), with an SMS or RCS of theirs or ours after it, counts as refused.
  **There is no switch for it** (Jon, 2026-12-26; `prefer_imessage`, off by default, is gone). While that newest iMessage
  got through, the next one is an iMessage, whatever they wrote on since: in one Mac's history iMessage still worked after
  83 of 95 such changes to SMS or RCS and was gone after 9. `LEFT_AFTER_MS` is for those 9: a phone that left
  without signing out takes iMessages nobody will read, and no error ever says so.
- **A refused iMessage goes once more as a text, and nothing else does** (Jon, 2026-12-26; `imsg-send`). Messages' own
  window does this. AppleScript does not: the message ends with error 22 and `is_sent` 0, never having left. The tool
  waits for that answer (8 s at most, and not at all within an hour of an iMessage that got through) and sends the same
  words as RCS or SMS, by `decideSendService`'s rule. Any other error, and no answer, may still have reached them.
  **Without `--service` this is what `imsg-send` does; with it, that service or none**, so an older half on either side
  keeps working. In Blip `foldResent` makes the two rows one bubble, "Sent as Text Message", for what is SHOWN only: the
  refused row is what says the next one is a text too, so `threadSendService` reads the rows unfolded. The bubble says
  "Sending…" until it is over (`sending` from the bridge: written down, neither gone nor refused), and the failure
  notification waits 30 s for the text.
- **A message that has yet to arrive says so after three minutes, and Messages itself makes a text of it** (Jon, 2026-12-27, macOS
  27.3). In one Mac's last years 95 % of the iMessages had their receipt within those three minutes. `undelivered` in `imsg` is
  the one rule: an iMessage or RCS to one person, gone, with no receipt. What they wrote by the same service since counts as one (it
  was so for 18 of 22 RCS messages without), and RCS needs a phone that gave one lately. `imsg-send --as-text` presses the bubble's own
  "Send as Text Message" ("Send as SMS" on RCS; `as_text.py`). THE SAME ROW turns into a text, once in 8.5 s for real: `service`
  SMS, `was_downgraded` 1, and `date` is the time of the press, so it moves to the end. Six things to keep. Pressed once: a
  press that chat.db does not show is "uncertain", never followed by anything. Only when NOTHING was pressed (a locked screen, an
  older macOS) do the words go as a second message, which `foldResent` shows as one; a picture is refused then, with the reason.
  It is offered from the start, and only the line waits. `as_text` from the bridge tells `reachedByImessage` that their
  iMessage did not reach them, unless `delivered` comes with it: `date_delivered` says it arrived after all (60 of 124 here).
  `textWay` is SMS after one, until they write. And it is a job of the action queue, so it shows at once and goes once.
- **After an hour it is a notification too, and never a text by itself** (Jon, 2026-12-27; `selectLate`, collector.ts). An iPhone
  makes a text of its own after five minutes and a Mac never does, but in one Mac's two years a text after an hour would have doubled at
  least 42 iMessages and saved none. Four things to keep. One notification for all that wait in a conversation. Their keys go to the END of
  `toasted` on every poll while they wait, or a busy day pushes them out; and a new key prefix goes in `normalizeToastKey`, or the
  loader hashes the key again and it is told on every poll. Only a poll with `--late` tells or notes one, and the bar asks for that only when
  polls have come in without a gap for five minutes (`steady`), because a Mac that was away gets the receipts it missed first.
- **An unanswered Mac permission prompt for Messages deadlocks EVERY Messages AppleEvent (`-1712`).**
  `Messages.app`'s `AE.framework` holds its serial `designatedCodeRequirementsCacheQueue` across
  `TCCAccessRequestIndirect`, so any app with an open `UserNotificationCenter` Automation prompt targeting
  Messages blocks even already-authorized callers until AppleScript's 120 s default timeout fires (before
  `imsg-send`'s 150 s `OSASCRIPT_TIMEOUT`). Before calling `osascript`, `imsg-send` checks `pgrep -x -U <uid>
  UserNotificationCenter` and reads window `AXStaticText` directly via `AXUIElementCreateApplication` (zero
  `osascript`, zero System Events, never prompts, fails open when Accessibility is absent) to fail fast and name
  the blocking app; any `-1712` that still arrives is diagnosed by `explain_appleevent_timeout()` on the Mac and
  mapped by `friendlySendError()` in `send-state.ts` for older bridges. Keep `OSASCRIPT_TIMEOUT = 150` so Blip's
  own first-run prompt is never cut short (#36).
- **A Mac that is signed out READS fine and cannot SEND.** Reads are sqlite over ssh and need no login; a send
  needs Messages, and Launch Services starts an app only inside a GUI session, so at the login window every send
  dies with -10810 (`friendlySendError` says it in plain words). `imsg session` is the read-only probe
  (`launchctl print gui/<uid>`: rc 0 logged in, rc 112 not); `checkMacSession()` asks over the channel at most every
  20 s and caches `{state, at}` in `mac-session.json`. Only a definite `gui:false` is "signed-out". Everything else,
  an older bridge, a timeout, junk, is "unknown" and shows NOTHING, and an unreachable Mac shows the offline
  message instead (`macSignedOut` is `online && ...`). Never block a send on it: the answer can be 20 s stale, and a
  Mac that was just logged back in must send at once.
- **A peeked thread is not read.** In the window, the sidebar cursor resting on
  a row shows that thread (`peeking`); focus stays in the list and neither
  read path fires — `markRead()` in BlipView (the only caller of the host's
  `markThreadRead`) and `readingSurface()` in BarWidget both check it. Focus
  entering the compose field (Enter, click, typing) is the commit. Split view
  only.
- **Opening Blip puts the cursor on the newest RECEIVED message's conversation, and holds it by
  chat, not by index** (Jon, 2026-12-08). Enter opens it and the arrows go from there. Not the top
  row: the list is pins, then newest activity, and your own last send is activity. The collector
  says when each conversation last received something (`last_in_ts`: the newest inbound row in the
  window that is neither a reaction nor scheduled; a folded conversation takes the later of its
  rows), and `latestReceivedChat` (list-landing.ts) picks the chat; a row from `imsg chats` alone
  has no `last_in_ts` and counts by `last_ts` when its last message was not yours. The hosts ask:
  `Panel.open()` calls `view.land()` after `resetToList()`, the window when it becomes visible.
  Five things to keep. The list an open starts with is the shallow one, and the deep fetch that
  open asks for lands ~1 s later with pins and rows in front, so the view remembers `landChat` and
  `settleLanding()` (first thing in `onThreadsChanged`) puts the INDEX back on it; an empty list
  waits (`landWanted`). It ends at anything the reader does: `onCursorChanged` (unless
  `landMoving`, the landing's own move), `openThread`, `startSearch`, `startNew`, and closing. It
  never moves on to a NEWER message: in the window the cursor row is the conversation on screen
  (peeked, so still unread), and a text from somebody else would swap the one being looked at. The
  list's wheel clears `landScrolls` only, so a refresh still follows the chat and no longer pulls
  the list back. And `land()` does nothing when a conversation is already open (`windowgoto`, a
  toast: they open it before the window is visible). The window lands when it is CREATED; focusing
  one that is already open leaves it as it was. `scripts/test-landing-ui.py` runs the shipping
  functions and handlers.
- **A popout hidden on a conversation comes back on it** (Jon, 2026-12-08: the hotkey hides, the
  hotkey again "should put me back where I was"). The popout keeps its view while it is closed,
  bubbles, place in the history and draft included; it was `Panel.open()` that threw them away by
  resetting to the list. `open()` now asks `view.resumable` (a conversation open, and not a peek)
  and calls `view.resume()` INSTEAD of `resetToList()` and `land()`. Esc out to the list first and
  the next open is the list, landed as above. There is no time limit: hidden is hidden. Four things
  to keep. Nothing is loaded WHILE hidden (`onThreadsChanged` and the thread loader both stop at
  `surfaceOpen`: a conversation nobody can see must not be read), so `resume()` asks for what
  arrived, through `pushReload()`, which keeps a reader who was up in the history where they were.
  It asks a TURN LATER and only for the conversation still open then: a toast, `goto` and an `sms:`
  link call the panel's `open()` and then `openThread()` for another conversation in the same
  turn, and must not load the one they are leaving. It sets `activeLastTs` and `activeActivityTs` from
  the list row first, or the whole list this open fetches asks for the same load a second time. And being shown is
  being read, exactly as when the panel was never hidden: `readingSurface()` counts it again from
  the moment it opens, bounded by `--seen`, so only what has RENDERED is marked. The window is not
  part of this. It is destroyed on hide and built again on show, and lands instead.
- **Every open reads again where the bar icon is** (Jon, 2026-12-16: the icon dragged from the bar's
  right into its centre, "why ... does it still pop up in the right area?"). The popout hangs under the
  icon it is anchored to, and Omarchy's `KeyboardPanel` works that place out with `mapToItem`, which is
  not a binding: it runs again when the panel is given an anchor, and when its `TransformWatcher` sees
  an item between the bar and the icon change place or size. The end of a drag is neither. The bar keeps
  a widget's instance through a drag (`WidgetHost.parent` goes from the old slot to the pool to the new
  one), and the new slot takes room the drag had already opened under the ghost, so nothing changes
  shape after the last re-parent and the panel keeps what it read last, part-way through the drag.
  Measured in a private compositor with Omarchy's own shell and bar, the drag run through the bar's own
  functions: the icon at 1218 dragged to 550, and the panel still believed 1251, the old place plus the
  icon's width, where its folded slot sat while the room was elsewhere; the card opened there on every
  open after. Omarchy's own weather popout did the same, so this is not Blip's anchor code, and it
  lasts until the shell restarts or something else moves the icon. A layout written into `shell.json`
  by hand does not do it: the sections are laid out again afterwards, which the watcher sees.
  `Panel.seatAnchor()` names the anchor again (null, then the same item), the one thing that makes the
  panel read it again, and `open()` calls it first. Two things to keep. Not while the panel's window is
  mapped (`panel.visible`: open, or fading out): the panel takes its `screen` from its anchor, and a
  card on show must not lose it for a moment; a drag closes the popout before it starts, so the next
  open that matters always finds the window gone. And `open()` is the one place the popout is shown
  from (`controller.show()`), so a toast, `goto`, an `sms:` link and the hotkey all get it; do not add
  a second. `scripts/test-landing-ui.py` runs the shipping `open()` against a stand-in that reads its
  anchor once, as the panel does. Drop this when Omarchy's panel follows a dragged icon by itself, and
  test that with a drag, not with an edited file.
- **The resize grip is on the corner that MOVES.** Omarchy holds a card to the display's edge on the side of its
  icon's section (`sectionAlign`) and to the bar (`barPos`). With the grip on a held corner, dragging grew the card
  at the far side and the pointer left the grip. `heldEnd` and `growth` (panel-size.ts) say which end is held on each
  axis and how far a drag moves the size; the corner is fixed for the length of a drag. `scripts/test-popout-resize-ui.py`
  drags the shipping grip with the card held in every way.
- **Unread is ledger-backed.** `unreadCounts` and `unreadOldest` persist per-chat
  metadata without message bodies. Catch-up fetches cover new arrivals and the
  oldest outstanding unread so deletions are reconciled; never derive the total
  badge solely from the preview window.
  **That coverage is PER CHAT, and is spent per chat.** The preview window
  reaches back to the watermark (`windowCutoff`) — new arrivals. A chat whose
  boundary sits below what the window returned gets ONE bounded `thread --chat`
  fetch of its own (`staleUnreadChats` → `fetchChatBack`, 400 rows doubling to
  3200 for that conversation alone), and those rows join at the LEDGER only:
  not the watermark, not the failure ring, not the toast gates, all of which
  the rows predate by construction — a message that scrolled out of the window
  months ago must not toast now. Collapsing the boundaries into one global
  minimum and handing it to the window fetch is what pinned the catch-up loop:
  one never-opened dot set the fetch depth for EVERY poll, 150 → 8192 rows
  across that many sequential ssh calls (a 45-day-old dot measured 6 calls,
  4798 rows, 3.18 s against a 6 s timer, 2026-09-16). A chat the fetch cannot
  verify — it failed, the conversation is longer than the ceiling, or it sat
  past the four-per-poll cap — KEEPS the count it had. The ledger only grows
  there: a dot that is really gone survives until the conversation is opened or
  a later poll reaches it, whereas the other direction silently drops a real
  one. `imsg thread` bounds by rows, not date; a bridge-side `--since` would
  make each of these one exact call.
- **Dedupe the self-thread before counting.** A message you send yourself lands
  twice (`from_me` true and false, same ts+text). `dedupeSelfEcho()` runs before
  `buildThreads()` and before `decorate()`.
- **The window's list and the popout's are one keyboard** (Jon, 2026-12-09). `j`/`k` move (and `h`/`l`
  among the pinned tiles), `Enter` or `Space` opens, `n` is New Message, `u` Mark as Unread or Read, `r` refresh, `a` or `Shift+U` mark all read, `?` the shortcut sheet, `/` search and
  `1` to `9` open a row, in both; `m` opens the `⋯` menu, and `o` the app window, which only the popout
  has a use for. Type-to-reply (#179: every key in the window's list started a reply)
  was tried for a day and removed: it took every letter from the list, so the window needed Ctrl chords
  the popout did not, and the two stopped being one keyboard. Keep it one: `handleTextKey` is the ONLY
  table of the list's letters. The popout reaches it through Omarchy's PanelKeyCatcher (which takes the
  arrows, `j`/`k`, `Enter` and `Space` itself, `blocked: view.editorActive`); the window has no catcher,
  so BlipWindow's two handlers ask `catchNavKey` (arrows, `Enter`, `Space`, paging) and `catchNavText`
  (characters, from `navText`, which drops every Ctrl, Alt or Super chord). `catchNavText` is only a
  gate, the popout's `editorActive` plus the share sheet, and must never grow a letter list of its own:
  from its first version (2026-09-02) it passed on only the letters somebody had asked for, which is
  why the window never had `j`, `k`, `r` or `a`. One thing that gate changed on purpose: a draft that
  has the keyboard holds every key even when it is read-only (offline, or a group that cannot be sent
  to), as the popout's does; `n`, `/` and the digits used to fall through such a field. `Esc` first.
  In the window the right pane always shows the cursor row's conversation. Moving peeks it (250 ms after
  the cursor rests). `Enter` puts the keyboard in its draft, which commits the peek. `Esc` from the
  draft calls `back()`, which in split view does not close it: `keepAsPeek()` leaves it beside the list
  as its own row's peek, cursor on it, keyboard on the list, so it is not being read any more and a new
  message stays unread. The draft stays in its field. `Esc` on a peek closes the window (`unwind`), as
  `Esc` on the popout's list closes the popout. Leaving search or New Message peeks the cursor row
  again unless a conversation opened on purpose is still there, and `peekCursor` never peeks under
  either field. A conversation with no row (not in the list yet) is closed by `back()` as before, and
  the cursor row is peeked in its place. `scripts/test-window-list-keys-ui.py` presses real keys on the
  shipping handlers with a real text field.
  `u` is one key for both directions (`toggleRead`), as Messages has one shortcut (Shift-Command-U)
  and as the conversation menu has one slot: on a row with unread it is the menu's Mark as Read
  (`markContextRead`, which also ends a peek of that row, so what arrives while it is on screen is
  read), otherwise Mark as Unread (`markUnread`, which in the window makes it a peek again). It
  reads `unread` exactly as the menu's two `visible:` lines do; keep them one rule. Never split it
  by the letter's CASE, which Caps Lock changes. `Shift+U` is mark all read (Jon, 2026-12-22) by asking for
  Shift itself, which both hosts hand on beside the text. A key added anywhere gets a line in
  `ShortcutsPanel.qml`; `ui.test.ts` holds the list's letters to it.
  **The pinned tiles are a grid to the keys, as they are to the eye** (Jon, 2026-12-16: "navigate them
  with up/down/left/right, not just left to right by pressing down or j"). The cursor is one index over
  tiles and rows, pins first, and every key used to be "one index on", so Down walked the tiles left to
  right, row after row. `stepList` (list-keys.ts) is the one rule for both hosts: Left and Right (`h`,
  `l`) are the tile beside and stop at the row's ends; Up and Down (`k`, `j`) are the tile over and
  under, by the emoji grids' rule (`stepGrid`; `list-keys.test.ts` holds the two to each other); Down
  from the last row of tiles is the first row of the list; Up from the top row of tiles is the search
  field, from any column. Five things to keep. The popout gets Left, Right, `h` and `l` from Omarchy's
  catcher as `moveRequested(dx, 0)`, which Panel.qml used to drop; the window gets the arrows through
  `catchNavKey` and the letters through `handleTextKey`, the one table. `moveCursor(dy, dx)` answers
  whether the key was the list's: with no tile that way it says false, and that false is what leaves the
  window's Right its older meaning, into the draft (from the last tile of a row, and from any row). `l`
  has no such meaning: it is the tile beside and nothing more. Up and Down aim for the column the cursor
  was last PUT in (`cursorPut`: Left or Right, a click, the landing, paging) and their own steps leave it
  alone (`pinStepping`), as a caret keeps its column through a short line: Down from the third tile onto
  a last row of two and Up again is the third tile, and Down off the tiles and Up again is the tile it
  left. That column is worked out when a key asks (`pinGoal` is a binding on `cursorPut`), never stored
  when the cursor is put: the landing puts the cursor inside `onThreadsChanged`, before the `pinCount`
  binding has counted the list that just arrived, so a column stored there was 0 and Down from a landed
  third tile went to the first tile of the next row. And `pinCount` is the LEADING run of pinned
  conversations (`leadingPins`), because a tile's place in the grid is its index only while the pins
  come first; the grid's `columns` is `pinColumns`, the number the keys use.
  `scripts/test-window-list-keys-ui.py` presses real keys over the shipping GridLayout and checks each
  against where the tiles are drawn; `scripts/test-landing-ui.py` has the landing case.
- **`PanelKeyCatcher` eats keys before focused children.** Any editor that
  should receive typing must be covered by its `blocked:` binding.
- **Text in Blip is short, exact and has no "I", "me", "you" or "your"** (Jon, 2026-12-30), and a menu row capitalizes its
  first word and names only. A description that points at a menu row uses that row's own words. `settings.test.ts` and
  `ui.test.ts` hold the sheet and the menus to it. The Mac tools are not part of this: they press Messages' buttons by the
  names Apple gives them, and the line under a bubble ("Sent as Text Message") is written as Messages writes it.
- **A menu row that is shown but cannot be used says so itself: `opacity: enabled ? 1 : 0.4`.** Blip's
  menus set `palette.text`, `windowText` and `buttonText` to the theme's foreground, and a colour set on
  a palette is the disabled rows' colour too (measured: a disabled row's text read the same `#d8dee9` as
  a live one), so the style's own grey is gone; the icons are SVGs with their own fill, which no palette
  reaches at all. Qt never puts the highlight on a disabled row and a click on one does nothing. So on a
  group, where Pin, Mark as Unread and Hide Alerts were off at the time, the highlight sat
  on Review contact while the pointer was over three rows that looked live: "this menu seems to freeze
  the mouse" (Jon, 2026-12-16; the rows had been drawn that way since 2026-09-26). A group has those
  three rows now; a sender that is a name, which the Mac has no link to select, is what still shows
  them off. Opacity dims text and icon together, under any style. A row that is `enabled: visible` needs nothing: it is hidden when
  it is off. `ui.test.ts` holds every other `enabled:` line in the conversation menu and the message
  menu to it, `scripts/test-conversation-menu-ui.py` opens the shipping conversation menu and compares
  what is drawn, and `scripts/test-reaction-ui.py` has the message menu's rows.
- **A bubble can lose the keyboard without saying so.** `bubbleFocused` is set
  from the bubble text's `onActiveFocusChanged`, and a reload that changes the
  list destroys every bubble: one destroyed while it has the keyboard never runs
  that handler. The flag stayed up, `editorActive` with it, and the catcher
  above passed every key on to nothing, so Esc was dead until a bubble was
  clicked again (2026-12-07; every tapback picked with the mouse did it, because
  the landing tapback is a reload). `onBubblesChanged` resets the flag and sends
  the keys home (`keysHome`: the draft, or the list while the thread is only
  peeked, since the draft taking them commits a peek). The way in was a
  right-click: the text's own pointer handlers make it the target of EVERY
  press, so a right press gives it the keyboard too, and a closing menu returns
  the keyboard to whatever had it. `releaseBubbleKeys()` hands it back before
  the menu opens. Do not do that in the menu's `onClosed` instead: a click
  elsewhere that closes the menu may already have given the keyboard to what
  was clicked. `scripts/test-bubble-focus-ui.py` runs these handlers; its
  stand-in bubble carries the shipped pointer handlers, because without them a
  right press never reaches it and every case passes on broken code.
- **A reload leaves the reader where they were, and so does a tapback** (Jon, 2026-12-22: "It should just stay
  put"). A new list builds every row again, so `notePlace` remembers the message at the top of the view before
  `bubbles` is set and `holdPlace` keeps the new row of the same guid there (`placeItem`, followed by `onYChanged`)
  until the reader scrolls. The bottom-stick used to rule at the newest message whatever had landed, so the room a
  tapback's pill needs pushed everything above it up; `sendTapback` takes the place first, and it holds until the
  LAST message is another one. Three things to keep. Everything that moves the list on purpose clears `placeItem`.
  `pushReload` must not pin over it: the watcher's ping comes a moment after every tapback. And a picture's height is
  remembered (`pictureSizes`), or each one is a placeholder for a moment after every reload.
  `scripts/test-reload-place-ui.py` runs the shipping functions.
- **Message text never rides argv, on either machine.** Text and replies use
  `--text-stdin --text-stdin-bytes N`. Count UTF-8 bytes with
  `SendState.messageBytes`. BlipView hands `send-file.ts` a caption via
  `--caption-stdin`. The Mac reads that prefix using `--text-stdin-bytes N`
  and checks the remaining size against `--file-bytes N`. Always pass
  `--keep-dashes` to imsg-send. Files and captions are separate AppleEvents.
  Require a receipt for each part, stop a batch on failure and keep any
  unconfirmed part. A queued part owns the Process through its deferred exit.
  On the Mac, capture the latest attachment row ID before dispatch. Only
  a newer outgoing row for the intended chat with a copy or the exact staged
  path can confirm the file. A missing baseline aborts before dispatch.
  A missing receipt keeps the stage for the next sweep and holds the caption.
- **`tcc-check` is not reachable through the confined key** (it drives four
  other apps' Automation prompts); `blip-check` is what the wizard runs.
  **Never cut a consent-triggering probe short.** macOS gives the Automation
  Allow prompt ~2 minutes; a prompt nobody answers is recorded in TCC as a
  DENIAL (`auth_value 0, auth_reason 9` = Prompt Timeout), and on macOS 26 the
  Settings switch for that record may refuse to turn on (#36, 26.5.2 and
  26.6.2). `blip-check` waits 150 s and warns first; `blip-setup` sends the
  user to the Mac's screen before the check. Recovery: `tccutil reset
  AppleEvents` (Apple's tool, SIP intact; it clears every app's Automation
  grants — a path-identified client like sshd-keygen-wrapper cannot be reset
  alone), then re-run and click Allow in time.
- **A key press on the Mac goes to Messages' own process, never through System Events** (2026-12-23). On the
  macOS 27.3 VM a System Events `keyCode` reached nothing and raised nothing: a reply stayed in its field. `press` in
  `imsg-reply` makes a CGEvent with its flags set and posts it to the pid. Pasting is the only way to attach a file to a
  reply, and the clipboard then holds the file's address for that Mac alone, never any words, until it gets back what it held.
- **A reply can answer a link** (Jon, 2026-12-24; sent live on macOS 27.3). Its bubble is labelled by the page's title and site, so
  `linkBodyIs` in `imsg-reply` is `imsg-react`'s, word for word (`test_reply.py` holds them equal). Two links to one site in
  one minute are refused. The menu opened by key has the rows of the message's one link, as a right-click on it does.
- **A reply in a group is held to the group twice** (Jon, 2026-12-24; macOS 27.3). An unnamed group's window is titled in
  Messages' own words, so no name can be expected of it. Messages' record of the selected conversation must say it is this
  group, and from then to Return the window's title may not change. A picture that was sent as a file is still refused.
- **Forward ends in a draft, never in a send** (Jon, 2026-12-24). `f` opens New Message with the latest conversations, groups
  too; the one picked gets the words after whatever was typed there, and the files. `forwardOf` offers nothing rather than
  drop a part. Every row of the message menu has a letter of its own, and `test-reaction-ui.py` holds it to that.
- **What a reply answers is drawn as Messages draws it** (Jon, 2026-12-25, against Messages itself on macOS 27.3, fifteen
  threads of every kind). A thread is quoted once, in outline on the side of whoever wrote it, blue when it is the reader's own
  words and grey for a card, and not at all when the message is right above. ONE line goes down it, always at the left:
  out of the middle of the reader's own message (`bend`) or from under theirs, past the reader's replies, broken 7 points clear of a
  received bubble (in a group, of a face: it runs through that column), and into the last reply if that is the reader's. Where it goes on from
  the reader's to somebody else's it has a small ring (`loop`). `threadLine` draws a stretch, each row its own; `threadBreak` gives the
  message where a thread begins or ends its tail and room. "2 Replies" is under the quotation and the original; one reply right under
  its original says nothing. A click on it opens the reply view.
- **A reply is shown on the conversation, not in a banner** (`ReplyFocus.qml`; Jon, 2026-12-23). It draws rows again
  through `ShaderEffectSource` and changes none. Inside a delegate there an id called `focus` is Item's own `focus`; the id is `reply`.
  The thread slides to the middle of what the header and the draft leave, each message from its own place, and back when it is
  given up (Jon, 2026-12-25). The list under it never scrolls, so no way in may scroll it either: `startReply` clears the selection
  and does no more (Jon, 2026-12-26: going back landed on the newest message). A reply that comes in meanwhile joins the thread, and
  is read once the reader is down there. While it is up, `flick` has no clip and its contents are not drawn:
  the blur is, and it runs to the card's sides. `focusTop` and `focusGap` are the parts of a row left out there.
- **The button to the newest message is `parent: flick`.** What is declared in a Flickable is laid in its contents: the button lay
  at the end of the messages, where nobody up in the history could see it. "New messages" is `newBelow`, a message that came in
  below the reader. `pushPending` is not that: any change on the Mac sets it, also one in another conversation.
- **Cache file extensions follow the gated MIME**, never the sender's name —
  `xdg-open` dispatches on extension (war room #49).
- **A desktop notification carries its conversation's own avatar** (Jon, 2026-12-22), the one the list draws: a
  person's photo or monogram, a group's photo or its people, never the last speaker for a group. A notification
  takes a picture only from a file, so `ToastAvatar.qml` draws `ThreadAvatar` in the bar's window, out of sight,
  and saves it as `toast-<digest of the chat id>.png` beside the photos. Three things to keep. The notification
  waits at most `patience` for it: with no bar on screen nothing is drawn and the grab never answers, so it then
  goes out with the last drawing, the person's photo, or none. `settled()` asks for an ANSWER for every photo, not
  only that none is loading, or the first notification after a restart shows initials for everybody. And the
  offscreen platform draws no shader, so the round edge is looked at in a real compositor.
- **Desktop notifications use fixed labels.** `notify-send` exposes arguments
  and Omarchy can retain displayed notifications. Never use a preview, code
  or extracted domain in the command. Pass `--` before the sender name.
  A group's name is the title, and its label says who wrote.
  `notify_preview=on` is the one exception (Jon, 2026-12-23): the words go to `notify-preview.py` on stdin, which
  calls the notification service itself with `transient`, and Omarchy keeps such a card in no file (`storePut`,
  `deliver`), so it is not in the notification center either.
  `notify_preview=keep` leaves `transient` out, so there it is on disk for a day: the owner's choice, never a default. Omarchy
  drops the picture of what it keeps and saves only an icon's NAME (`sanitiseForPersistence`), so `icon` puts the avatar in the user's
  icon theme for that day, named by its content because the shell remembers a name's picture. Exit 3 means nothing was shown, and the fixed label
  goes out instead. Never for a code or a failure.
  Following a link explicitly hands the chosen URL to the browser.
  Street addresses always travel to map-window.ts over stdin. Both launch modes pass only a one-use loopback URL.
- **A notification that stays is never waited for** (`notify_stay=on`). `drainToasts` sends one at a time and waits for it
  to close, so a sticky card would hold up every later one. `omarchy-sticky` goes with no `--wait` and no action, and the
  click is `omarchy-exec-argv` alone; without that hint a toast is an ordinary one.
- **The number-only `sms:` path carries nothing in.** With `sms_links=on`, `sms-handler.ts` (run by the Settings switch and by
  `blip-setup`, the one place that does it) registers `blip-sms.desktop` for `sms:`/`smsto:`, which runs `sms-link.ts` with the link. `parseSmsLink`
  reduces it to ONE phone number or short code (New Conversation's `normalizeHandle` for a national number)
  and refuses everything else: several recipients are never narrowed to the first, and a `;ext=` is never
  dropped, because either would open somebody else's conversation. By default the `body` is dropped, not forwarded.
  xdg-open has already put it on the launcher's argv; `qs ipc` would be a second argv, and the number-only path
  never prefills a field from outside. The number crosses as bare digits (`qs ipc` takes a leading "+" for a flag):
  3 to 6 digits is a short code, anything longer gets its "+" back in `openSmsLink()`. That IPC, `smslink`,
  is the ONE call that shows an arbitrary conversation without `automation=on`, which is exactly what
  `notified` was built not to be (showing a conversation reads it), so it answers only with the key on and
  gives the same answer whether or not the conversation exists. Do not widen it: no text argument, no
  group ids, no emails, no send. A refusal toast is a fixed sentence, never the link (toast bodies are
  persisted by Omarchy's daemon).
- **Optional SMS draft prefilling is separate from `smslink`.** Both
  `sms_links=on` and `sms_link_bodies=on` enable a private per-display
  runtime socket. Both sides check the runtime directory's owner and private
  permissions before use. The number-only IPC is unchanged. The socket carries one
  bounded JSON frame and no disk content/argv; accept only an empty composer,
  never an attachment or reply, and never send. Reject command-like
  `/attach` text and bidi override/isolate controls; no retry after possible delivery.
  Prefer a matching visible window over the popout, commit a successful peek
  through the ordinary read gate, and focus the composer. Validate before
  opening/switching any thread: a refused draft must not change the surface
  or mark a conversation read.
- **Security codes remain ephemeral and expire after five minutes.** With
  `otp_autofill=on`, `noteCode()` hands each new code to `OtpAutofill.qml` and
  its private-pipe helper; the legacy toast/clipboard/typecode path receives
  no copy. `otp-policy.ts` owns lifetime, field policy and click tokens;
  `otp-desktop.py` reads native OS metadata and inserts on a click. Focus
  changes preserve the original deadline. `BlipAppearance.qml` is the shared
  appearance policy for the main view and the field-attached prompt. Digit
  groups use prevalidated accessibility objects; auto-advance may move only
  to the expected next box. With autofill off, the code toast and keyboard
  shortcuts keep their existing behavior:
  **A security code lives five minutes in BarWidget memory, nowhere else.**
  `selectCodes()` (collector) spots it; `noteCode()` holds the newest and
  toasts THAT A CODE ARRIVED — never the digits. Omarchy's daemon persists
  every displayed toast's body to `~/.local/state/omarchy/notifications/
  history/`; its `transient` hint only decides whether a DND-silenced one is
  recorded (Service.qml says so itself). 2.3.3 put the code in the body on
  the strength of that hint and was wrong. The message's ordinary preview
  toast is dropped for the same reason;
  `copycode` hands it to wl-copy on STDIN — never an env var: wl-copy stays
  resident to serve the selection, so the digits would outlive the copy in
  `/proc/<wl-copy>/environ`, past the five minutes. `typecode` sends
  it to the focused window as `send_key_state` events over Hyprland's socket.
  Never argv. NEVER wtype for this: Hyprland merges a virtual keyboard's keys
  with the physical modifiers still held from the hotkey, and the digits
  fired Super+Shift+<digit> binds (found the hard way, 2026-09-04). Never a
  group, never the self-thread, once per message through the `code:` ring.
- **Read sync is an acknowledged, durable action queue.** `pendingReads` in
  state.json stores only chat ids, desired read/unread state, visible timestamps,
  retry counters/deadlines and bounded bridge status errors. Persist BEFORE any
  Mac mutation, then start one due action per collector run. The action runs in
  its own worker process (`startReadAction`, `collector.ts --read-worker`), because
  `imsg-read` has a 180 s timeout and one hung Mac call used to stall every poll
  and toast behind it (#125 item 2). It is detached from the POLL, never from its
  ACKNOWLEDGEMENT. One writer per file: the collector writes the marker
  `read-action.json` first (so no second action starts while one runs), the worker
  writes only its own `read-action.json.<token>.done`, and the collector remains
  the SOLE writer of state.json, folding the result in (`settleReadAction`) on the
  poll that started it (it waits up to `BLIP_READ_GRACE_MS`, default 5 s) or on a
  later one. Two writers on any of those lose acknowledgements.
  Four rules came out of the review of the first version:
  (1) Settle at the TOP of `collect()`, before anything reads the queue, and never
  expand a `*` that is still running: it has `attempts` 1 without having failed.
  (2) The marker records the worker's pid and /proc start time. A live worker is
  running however old the clock says it is (suspend must not start a second copy);
  a worker gone without a result fails at once. The 190 s deadline covers only a
  marker with no process recorded. Save state.json BEFORE removing the marker.
  (3) A result belongs to the attempt that started it (unread, seen AND attempts).
  (4) Pin and mute are refused while a worker runs: the Mac takes one Messages
  action at a time, and waiting on its lock stalls the poll for 60 s.
  Known and accepted: an intent queued behind a slow action starts on the next
  poll, not the moment the action ends.
  A failed action survives restarts and retries with backoff (2–60 seconds).
  Ignore snapshots taken while a read worker is outstanding for purposes
  of confirming gestures. A subsequent snapshot may confirm an opposite
  gesture only after the earlier worker settles. Mark-all keeps its click
  timestamp. In thread mode a failed or stale bulk action becomes per-chat
  `--through` retries. In all mode a retry requires a complete snapshot with
  no newer unread. Without a snapshot the bulk intent waits before any retry.
  Business/service ids that cannot
  be opened individually retain the bounded bulk marker until a snapshot
  confirms they are read; the marker never blocks later per-chat gestures.
  **A conversation Messages keeps in its Spam list is one of those too** (2026-12-21, 27.2.1:
  a short code filed as Spam, `chat.is_filtered = 2`, failed its read push every two minutes
  for a day, 43 retries behind a red banner, because no `imessage:open` link selects a Spam
  conversation; 172 opens never moved the selection, while a short code under Unknown Senders,
  `is_filtered = 1`, selected at once). `read-state` marks such a row `"spam": true` (only when
  every row of the conversation is Spam), the collector keeps those ids in state.json
  (`unselectable`) and asks `macCanSelect`, not `canPushChat`, everywhere a read is pushed or a
  local mark is dropped for the Mac's: a read there is a local mark, a failed mark-all keeps it
  under the bounded marker, and an intent queued before the snapshot said Spam becomes that
  local mark (the one place an intent leaves without the Mac, because it can never land).
  `imsg-read` refuses one with `IN_SPAM` before opening any link, which is also what the menu's
  Pin, Hide Alerts and Mark as Unread say for it. Mark-all (`--all`) still reaches it.
  Attempts are persisted before touching Messages. A per-chat intent is NEVER
  dropped, however many attempts. Dropping one after five tries resurrected a dot the user had already read through `intent.seen`, after a
  night of a locked Mac (441 attempts, 2026-10-06). A kept intent cannot
  consume a newer inbound: the snapshot compare and `--through` guard it.
  `imsg read-state` returns the COMPLETE metadata-only unread snapshot; it is
  independent of the message preview window. `read_state.py` is shared with
  `imsg-read` so the writer and reader agree, including manual unread below
  Apple's read cursor, old ghost rows and merged phone/email DMs.
  Under `push_read=thread`, confirmed Mac state replaces historical local
  read marks for DMs and for groups (Messages' groupid link). A pending intent
  alone overrides it; a later Mac read clears a previously marked-unread Blip
  dot. Pin, mute, and mark-unread reach every conversation the Mac can select
  by its own id, a group included (`canPushChat`; "Pin, Hide Alerts and Mark as
  Unread on a GROUP" below).
  Compare remote unread against the rendered `--seen` BEFORE updating local
  marks. A stale read must not clear a newer inbound; recheck with `--through`
  on the Mac. Newer explicit gestures replace old same-chat pending intents.
  Mark-all is ordered before subsequent per-chat intents; refresh coalescing
  never crosses an explicit gesture. Mac menu actions hold an advisory lock
  because Messages selection is process-global. `push_read` still defaults to
  `all`; this installation may opt into `thread` in bridge.conf. `off` suppresses
  explicit menu read pushes too. `read_push=` reports policy; `watch=` reports
  watcher health. Never conflate those. Queued intents waiting on a locked Mac
  screen (or retrying without a hard error) surface through `BlipOutput.readSync`
  (`classifyReadSync`) as a compact muted indicator in BlipView and `read_sync=`
  in IPC `status`; hard bridge/permission errors stay in `error` (red banner).
  That indicator comes and goes by itself, so it is drawn on the title line, which is always there
  (the next bullet). Only the sentence a click on it asks for makes room.
  **"mark all read" is offered while it has something to do, and that is the MAC's count, not the
  policy** (Jon, 2026-12-09: "should this show if there is nothing unread?"). It stayed on screen
  under ALL CAUGHT UP since 2026-10-15 for a good reason: under `push_read=all` a conversation read
  in Blip is still unread on the phone, and mark-all is the one gesture that reaches it. That reason
  is "the Mac still counts an unread", so the collector says so: `macUnread` is the number of
  conversations unread in the poll's complete read-state snapshot (`macUnreadCount`), and
  `canMarkAllRead` is `unread > 0`, or the Mac can be told and `macHasUnread`. Do NOT turn this into
  a test of `push_read=thread`: there a service conversation that cannot be opened one at a time
  keeps only a local read mark and needs mark-all exactly as `all` does, and a read still queued for
  a locked Mac is unread there too. Both are covered by asking the Mac. Not knowing keeps the link:
  no snapshot, a host that reports nothing, and `hide_spam` / `hide_unknown`, which the shim applies
  to `read-state` as well, so the snapshot is silent about those senders (`hidesSenders` reads the
  two keys as the shim does, without importing the emoji catalogue into every poll). The number is
  the Mac as the poll found it: a push that poll starts shows in the next one, which the watcher
  brings within a second because a read on the Mac writes chat.db. `status` prints `mac_unread=`.
- **Everything above the search box is ONE line, and nothing on it may move or widen the list** (Jon,
  2026-12-21: "I don't like the large buttons, and I don't like the blank row waiting to show a status").
  3.2.0 had a row of four buttons under the title and, under that, a row kept empty so that "mark all read"
  and the sync mark could come and go without moving the list. Both are gone. The unread count is the filter
  (`unreadPill`), "mark all read" and the sync mark follow it, and Saved, Reminders, Blocked senders and Mac
  connection (with the version) are the `⋯` menu, `moreMenu`; the next thing that wants a place there is a row
  of that menu, not a button. Unknown is a chip on this same line when it fits (the next bullet).
  Five things to keep. What comes and goes is drawn in `titleState`, an Item
  with no implicit width and the pill's height, so it can neither push the line taller nor wider than its
  column: a RowLayout holding the same texts pushed the whole list out of the window's sidebar. Short of
  room, the sync mark loses its word, then goes (a dot on `⋯` and the health row's note say it instead),
  and "mark all read" becomes a row of the menu, so it is always in exactly one of the two places. The
  pill's height is its FONT's, not its text's: the ✕ can come from a taller font, and the line grew 2 px
  when the filter went on. The filter ends by itself with the last unread. And a menu row that comes and
  goes takes its height from `offersMark`, `offersBlocked` or a folder offer, never from its own `visible` (the composer's
  menu has the reason). The rule under the line is the list's own top edge, shown once something has slid
  under it. `scripts/test-title-line-ui.py` runs the shipping line and menu at every width.
- **Messages, Unknown Senders and Spam are three lists, and Unknown Senders only while Messages keeps it** (Jon,
  2026-12-30: "I don't want the machine to assume it knows better than me or at least better than what Messages does
  by default"). `chat.is_filtered` 1 is a MARK, not a list. Messages sets it on every stranger's conversation, "Screen
  unknown senders" on or off, and with that off, as a Mac comes, shows them in its main list and has no Unknown
  Senders in its View menu. Measured on macOS 27.3 by switching it: `FilterMessageRequests` in `com.apple.MobileSMS`
  follows the switch and no mark changed. cfprefsd has the new answer at once and the file up to ten seconds later, so `screens_unknown` asks it first (`_preferences`); waiting for the file made a 0.6 s switch take ten. 3.11.0 read the mark alone and took 192 of one
  Mac's 398 conversations out of the main list and off the badge. `screens_unknown` (imsg) is the one place that reads
  the switch, and `filtered: 1` leaves the Mac only while it is on, so nothing on the Linux side asks. Not readable
  means off: a guess must never take somebody out of the main list. A list that empties while it is in front gives way
  to Messages. `is_filtered` is 0, 1 or 2, and `imsg chats` emits `filtered` only for 1 or 2. A cluster is Messages
  when any alias is 0, null, or a value this build does not know, Unknown when any remaining alias is 1, and Spam only
  when every alias is 2 (`conversation_folder`; `foldThreadAliases` uses the same order). The bar badge counts
  Messages (`inboxUnread`; `unreadChatCount` skips `unknown` and `spam` before the count). Unread on Unknown is the
  number on its chip, and on Spam it is shown once that list is open. Notifications are not the badge (Jon,
  2026-12-29): nobody is announced unless the owner asked for it, so a list never silences somebody on the allowlist,
  and `notify=all` is everyone but Spam. `selectToasts` has that rule (`policy.folder`); do not filter its answer by
  list afterwards, which is how "All" lost every unknown sender in 3.11.0. A verification code still surfaces
  from any list: `selectCodes` is not passed through the folder filter, and its toast is unchanged. Search stays
  across all three, and opening a row by id, a code included, switches the list to that conversation's folder.
  `hide_spam` and `hide_unknown` still mean do not fetch, and with either on that list stays empty. An older bridge
  that omits `filtered` keeps today's one list. Spam stays unselectable (the read-sync bullet on a Spam conversation);
  Unknown selects. The chips live in `titleState` and are measured, never from their own width. What does not fit, and
  the way back while the list is a rail, is a row of `moreMenu` after Keyboard shortcuts, so a chip and its row are
  one place. Spam is always that row: Messages keeps it a menu away too. The rail hides the title only while the list
  is Messages. `macUnread` and the mark-all offer still ask the Mac. Transactions and Promotions
  are not this (Mark as Known and Not Spam are, below). `folders` and `inboxIds` in state.json are chat ids and the list name, written only when they are
  not empty.
  **Blip shows that switch and turns it, and keeps no copy of it** (Jon, 2026-12-30: "don't we need a way to change
  that setting in messages if we're going to be assuming its state"). `read-state` says `screening` on every poll
  (`macScreening`; "" when the Mac did not say, and then the row is dimmed), and `imsg-read --screening on|off` presses
  it in Messages' Settings window (`MessagesPreferencesWindow`, macOS 27.3): once, only while it shows the other answer,
  with the General pane brought up first, and the window closed only when the tool opened it. The referee is
  `screens_unknown()`, what the list is made from, so the refresh that follows already sees it. It takes about a second, and
  Messages comes forward only when its Settings window does not open from behind. Never
  `defaults write`, which changes the file behind a running Messages. `hide_unknown` goes by the mark, whatever the switch says.
  So the two are ONE setting in the sheet, `unknown_senders`: Show, Separate, Hidden (`unknownSenders`,
  settings.ts). As two switches they undid each other: Jon had both on and looked for a list Blip was not fetching. "Hidden"
  leaves the Mac's switch alone. A change of mind while the Mac is busy goes after it (`screeningAsked`, `sent`).
  **"Hidden" still lets a security code through** (Jon, 2026-12-30: 90 of one Mac's 104 codes in three months came from a sender
  marked unknown, 43 of them, so a list of trusted ones would miss the first code of every new site). With `hide_unknown` and
  `otp_autofill` both on, a poll also asks `recent --unknown-since 300`; the rows go to `selectCodes` and nowhere else: no list,
  count, mark, link or notification. Never spam.
- **Tab goes round Blip before it leaves it** (Jon, 2026-12-21: "It should stay in blip until we reach the last
  tab element"). In Omarchy's panels Tab goes at once to the bar's next panel (`switchPanel`), and the popout did
  the same, so its buttons had no keyboard at all. `tabTo` walks the list, the title line and the search field,
  and only past an end does it say `tabbedOut`. Four things to keep. Enter and Space that a
  button does not take go on to the host, which asks `pressFocused()` first, or they open the cursor's row; a
  new button needs `activeFocusOnTab` and `press()` (or `clicked()`) and nothing else. Omarchy's catcher sends one
  Return as TWO signals, which `justPressed` makes one press. A hidden item keeps `activeFocus`, so
  `focusedButton` asks `visible` and what can go away calls `buttonGone()`. And a Menu's arrows stop on a row that
  is `visible: false` unless its `activeFocusOnTab` is off as well.
  While something is typed in the search field its results are a stop of their own, after the field and last before
  leaving: `focusResults` puts the keyboard there, `moveCursor` and `activateCursor` act on the results while they
  show (never on the hidden conversation list), and `/` is `refocusSearch`, which keeps the words and the results;
  `startSearch` would clear them.
- **A sheet dims Blip and nothing else.** The popout's window is the whole screen, so the dimming Qt draws for a
  `modal` Popup darkened every other window and the bar. `InboxPanel` has `dim: false` and the view draws
  `inboxScrim`; every scrim reaches `cardInset` past the view, to the card's or the window's edge.
- **No message content in state.json.** `~/.local/state/blip/state.json` holds
  timestamps, counts, the newest row number seen, opaque SHA-256 toast keys, self-chat ids,
  group metadata, and which list a chat is on (`folders`, `inboxIds`: chat ids and
  `unknown` or `spam`, written only when they are not empty). It is atomic and
  `0600`; no message bodies are allowed. EXCEPTION
  (Fred, 2026-08-31): fetched MEDIA caches as plain files in
  `~/.cache/blip/att` (0700/0600, 500 MB LRU) — the Linux box's disk is LUKS-encrypted
  at rest. Message text still never lands on disk — unsent drafts included:
  `BarWidget.draftCache` keeps them in memory only, so a shell restart drops
  them by design; do not persist them. `push-read.log` beside state.json
  records each read-push's exit code and `imsg-read`'s status line — never
  content. `emoji-recents.json` beside it is the one file that comes from what
  was typed, and it is held to that: emoji and how often each was used, in
  order of use, at most 64. No text, no conversation, no time. Both the write
  and the read go through `emojiRecents` (emoji-picker.ts), which keeps only
  what `validReactionEmoji` accepts, so nothing else can be written and an
  edited file cannot put a string in front of the picker. The same holds for
  where the list starts: `emoji-recents-store.ts history` reads the newest
  3000 messages through the bridge to count the emoji in what the owner sent
  and the tapbacks they gave, and prints emoji and numbers. The rows live in
  that one process and are never cached, logged or put in an error.
- **There is NO ssh preflight in the shim, and adding one back is a bug.**
  It cost a full ssh round trip plus a Python start on the Mac — 41 ms
  measured, on every call, ~31% of a 133 ms query — and bought only a
  friendlier error string. ssh reports transport failure as 255 itself, every
  caller already treats 255 exactly like 69 (collector, thread, fetch, avatar,
  search, send-file, contact-search), and the shim translates it so the
  documented `69 → Blip greys out` contract is unchanged. This also retires
  the trap that came with it: the probe HAD to be `ssh -n`, because a bare
  `ssh <mac> true` EATS STDIN and silently empties `imsg-send --file-stdin`
  payloads. No probe, no trap. The shim no longer `exec`s ssh (it needs the
  exit code to translate); stdio is inherited either way, so attachment
  streaming and `--file-stdin` are untouched — covered by a stub-ssh test.
  But a remote tool's OWN 69 is not transport: imsg-react uses EX_UNAVAILABLE
  for Mac-local failures it says on stderr (screen locked, Messages started
  with no window). `tapbackFailure` calls 69 offline only when the shim's own
  marker ("unreachable — the iMessage bridge is offline") is on stderr or the
  tool never ran; the marker check also keeps the shim's `$host` out of the
  status line. (2026-11-09: a locked gateway said "tapback: Mac unreachable"
  while sends through the same bridge worked.)
- **`bridge.conf` is data, never `source`d.** The shim parses four keys and
  validates them; keep it that way (audit #7). `blip-bridged` applies the
  same allowlist before it interpolates `python`/`remote_bin` into a remote
  command (the general-key path); a hostile value exits 78 and no channel
  starts. `automation=on` is what lets `qs ipc … goto/compose/bubbles` work
  — off, they return a refusal string.
- **Opening a link = `xdg-open` THEN focus the browser window.** Omarchy runs
  `focus_on_activate=false`, so a new tab in a browser on another workspace
  is invisible; `openLink()` finds the default handler's window by class and
  `hl.dsp.focus`es it. Verified 2.1.4 with journald breadcrumbs: taps and
  xdg-open were working the whole time — the tab was on workspace 3.
  **A clicked link is not left selected.** Qt marks a link activated by the mouse by selecting its
  text, and keeps the mark while the window is only inactive, which it is the moment the browser or
  the map has the keyboard. A sent bubble's selection is white on blue, so a clicked address became
  a white block (Jon, 2026-12-16). The bubble's `onLinkActivated` clears it and does nothing else:
  the tap handler opens the link, once. `scripts/test-address-link-ui.py` clicks one.
- **A street address is a link, and the map it opens is the desktop's** (Jon, 2026-12-16: "Can we make
  addresses clickable? Is there a default map app?"). Messages underlines an address and a click opens Maps.
  `findAddresses` (address-find.ts) says where one is, `linkify` anchors it as `geo:0,0?q=<address>`
  (address-links.ts), and a click runs openMap. For the web map registered on the desktop,
  the helper reads its query template and makes the destination in memory. With no handler
  it uses OpenStreetMap. Native-only handlers require Copy address. The finder guesses narrowly, because a miss leaves plain text, as before, and a
  wrong hit underlines words that are not a place: a number, words, a state and a ZIP in any case; without
  the ZIP only as an address is written, in capitals, with a comma or line before the city or a street
  word, and a state that is also a word ("OK", "HI", "IN") needs the street word ("We need 12 Eggs, Milk,
  OK?"); a street alone only by a short list of street words after a name ("4 Wheel Drive", "1 TB Hard
  Drive" and "Visit 3 Old St Louis sites" are in the tests for a reason). Put a new case in
  `address-links.test.ts` before changing a rule. The finder runs under bun only: a Unicode property escape
  (`\p{L}`) is an invalid pattern to QML's engine and a `catch` with no binding is a syntax error there
  (both measured, Qt 6.12), and one of either stops the module and the view that imports it from loading.
  So `AddressLinks.mjs` is the link alone, and a test reads the built file for both. The view opens only a
  link that file made: `mapQuery` answers for exactly the form `mapHref` writes, so a `geo:` link from
  anywhere else (coordinates, a second parameter, a card's URL) is refused, and `openMap` builds the link
  again from its address before it leaves. A comma, a slash and an apostrophe go unencoded: KDE's handlers,
  which every desktop with kguiaddons has, decode the query part of the way and encode it again, so `%2C`
  reached Google Maps as `%252C` (measured with the real handlers and a stand-in `xdg-open`). The
  apostrophe is then the one character the markup escapes, and mapLinks puts it back. In the
  message menu an address is *Open in Maps* and *Copy address* (the address, not the link), with no share
  sheet, which is a QR code and LocalSend for a page. And Enter on a selected bubble opens the map only
  when the message has no page. The address click test covers both paths and the ordinary web link.
- **A day or a time is a link to an event, and the calendar is the desktop's** (Jon, 2026-12-22: "does Omarchy offer
  a default calendar option"). It does not (its calendar key is HEY's page), so the way in is what every calendar
  app registers for: `text/calendar`. With nothing registered the file is saved to Downloads and the card says so
  first. Five things to keep. `findWhens` guesses narrowly, as the address finder does: a `weak` find counts only
  right beside the other half; a new case goes in `date-find.test.ts` first. A time apart from its day takes the
  message's one day (Messages gives it the day it was sent). The link never leaves Blip: `openLink` opens the card
  for it. The words are in the file, 0600 in `$XDG_RUNTIME_DIR/blip/events`, never on argv, and the file stays a day,
  because a calendar reads it again when its own question is answered. And nothing is added without the card.
  The location's suggestions are Photon's, OmaCal's choice too, and off by default because what is typed leaves the
  machine. Its owners ask for light use (Nominatim forbids this outright), so one lookup runs at a time, after a
  pause. The bias it is given is the time zone's own city in whole degrees, never where the reader is.
  `e` (historyKey, and the menu's letter) names no link, so `firstAhead` picks the first that is not over. Every link
  of the message is in the card's `choices`; `take()` changes when it is and never the title or place, which may have
  been typed. Along the choices the arrows and digits pick, and Tab only moves, or tabbing past them would change the day. The menu closing gives the keyboard back to the message only when no card has opened over it.
- **A tracking number is a link to its carrier's page, in the map's window** (Jon, 2026-12-23). `findTracking` takes a
  number only when the carrier's check digit fits; a plain 10, 12, 15 or 20 digit one also needs the message to say
  whose it is, because one order number in ten passes any check. It runs before the date finder. The view hands
  map-window.ts the `blip-track:` link on stdin, where the page is made from a fixed list (`PAGES`), so a message can
  name the number and never the site. One launch, one window, one rule for both: the map's machinery is not copied.
- **The map an address opens is a window of its own, and the popout steps aside for it** (Jon, 2026-12-16:
  "a real floating window like 1/4 screen size or 1/3 screen size same aspect ratio centered in the display",
  with Blip left open, and "this should be the default"). `openMap` runs `map-window.ts` with the address on
  stdin. It opens the desktop's web map (the `--query-template` of the KDE `*-geo-handler` entry that answers
  `geo:` links, OpenStreetMap when nothing does) in a browser app window, through `omarchy-launch-webapp`:
  half the display's width and half its height (`windowBox`; more of a display narrower than 1920, never more
  than nine tenths), centred. For a browser tab, map_window=off (a parcel's page: track_window=off) selects the same handoff with xdg-open.
  Only exit 3 before a launch falls back to the browser. A timeout must never send a second request.
  mapHandoff binds loopback for one GET with a fresh random path. Both launchers get only that
  opaque URL. Never log the redirect or write it to disk. The browser may retain map history.
  The app class and placement rule use the opaque path for this click. The helper announces the
  expected class before spawning the browser and waits at most 12 seconds for navigation.
  **Window management belongs to one launch** (Fred's review of #200, 2026-12-18: two maps of one browser
  class, and Blip took the first and closed it on the next launch). A launch is a click: the view asks
  BarWidget's `mapBegin()` for its number before it starts the helper, and the helper's line is taken only
  for that number (mapOpening). Both views serialize launches.
  A click on another address meanwhile is held by its view (`mapHeld`, the newest) and started a turn after
  `mapBusy` falls AND that view's helper has exited: the helper waits for the browser handoff for up to 12
  seconds. The window can appear sooner. A running Process does not start again (started in
  the `mapBusy` handler itself, it changed `mapBusy` while that change was being told, which Qt refuses as a
  binding loop and left `mapBusy` false with a launch waited for). The address already on its way (its
  helper running, or its window waited for) clicked again is the same click. `mapWindowEvent` (address-links.ts) is the whole rule for which window
  is the map: only while a launch waits, only when the window's class is that launch's page (`mapCarries`:
  exactly what lies between the browser's name and the profile's, an asterisk written as "_", as Chromium
  writes it), from Hyprland's `openwindow`. The wait ends when that window appears, when the helper says the
  browser did not start, or after 20 s (`mapEnd`), and then the rule is switched off (`MAP_RULE_OFF`,
  `enabled = false`; the helper declares it with `enabled = true`); a window it placed keeps its float and
  place (measured). Blip never closes, moves, focuses or steps aside for a window it did not open. The rule
  names only the page's part, so a window of that page that something else opens while a launch waits is
  floated and placed by it too, and is then a window like any other. A second address closes the first map
  when its own opens: one map, not a pile of them in the centre of the screen, and the map closed is always
  one Blip opened. What is left: a window opened by something else, of the very page a launch waits for
  (the same address, or any address on a page that has it in its query), in the second or so before that
  launch's own, would be taken for it; nothing Hyprland reports tells them apart (the pid is the running
  browser's). The popout is a layer over the whole screen, so a map under it could be seen and not
  used (a click outside the card closes the popout). While `Panel.mapAside`, the panel is Omarchy's
  `KeyboardPanel.yielding`: the card stays on show, only it takes clicks, and the keyboard goes to the
  windows, the map first. That ends when the map closes, when the popout closes (the map is then a window
  like any other, and opening the popout beside it does not step aside again), or at a press on the card
  (`mapAsideCatch`, which passes the press on to what was pressed). The keyboard moves on a click and never
  on the pointer passing over: a message half typed must not land in whatever window the pointer came to
  rest on. `yielding` is set from script, behind `canStepAside()`, so the file still loads on an Omarchy
  whose panel has no such property; there the popout closes instead, so the map can be used at once.
  **The map keeps clear of the popout's card, because nothing can put it over the card** (Jon, the same day:
  "the map window isn't above the blip window stack level as it should be"). The popout is on the overlay
  layer, which Hyprland draws over every window, and his card, 500 wide under an icon right of centre, lay
  over the last 58 px of the centred map. So the popout says where its card is (`AddressLinks.mapAvoidLine`:
  the display's name and `panel.cardTarget`, a second line on the helper's stdin, and only from a popout
  that stays on show for the map), and `placeWindow` puts the map centred when the card is out of its way
  and otherwise beside the card, above it or below it at its own size, whichever is least far from the
  centre and still on the display; narrower beside it, in the same shape, when it fits nowhere whole; and
  centred after all when that would be under 480 wide. A card on another display counts for nothing
  (`avoidFor`), and the window, which the map simply opens over, says nothing. Three measurements, with two
  outputs: a rule's `move` is counted from the display's own corner; `hl.dsp.window.move({ x, y, window })`
  is counted from the layout's; and the named rule set again with `center` after one with `move` centres.
  And a rule's `move` is not enough alone: in about half the sessions of a private Hyprland 0.57.2 (a
  headless output made after it started) every `move` was ignored for the whole session, for a terminal and
  a browser alike, with `float` and `size` applied and the window centred, under the card. The cause was
  not found, and nothing says a real session is free of it. So the helper's line also says where it put the
  window (`"at": [x, y]`, the layout's pixels), and BarWidget moves the window there when it appears
  (`mapPlace`, `step.move`): the same place when the rule worked, the right one when it did not. That place
  is two numbers `mapPlace` made, used once, and only for the window that was waited for. Do not test this
  with a browser alone in one session and call it measured: six runs agreed before the seventh did not. And no
  test runs the real `omarchy-launch-webapp`: it hands the page to the reader's running browser, or starts
  one through `uwsm-app`, which is the real session whatever the test's environment says. `map-window.test.ts`
  runs the helper with stand-in tools and holds `mapCarries` to the classes Chromium 159 gave real app
  windows, `scripts/test-address-link-ui.py` takes a click to the helper and back to the desktop's way and
  holds a click made while another map is on its way, and `scripts/test-map-window-ui.py` takes the shipping
  BarWidget and Panel code from the helper's line to a window and back each of the three ways, with two maps
  opening together and the rule switched off at every end of a wait. The whole chain was run in a
  private compositor, Omarchy's real KeyboardPanel and a browser on a throwaway profile: the window was
  960x675, centred under the bar on 1280x900, the keyboard went to it, came back at the step a click takes,
  and came back when the map closed; and with the card at the display's left, four runs of four put the
  map 16 px right of it, 902x634, where before the window was moved on appearing three of three were under it.
- **A moving picture's `sourceSize` is its size, not a ceiling** (Jon, 2026-12-23: a GIF drawn as a square). Qt fits a
  still picture inside `sourceSize` and scales an AnimatedImage to exactly it. Give it both sides in the picture's own
  proportions, and only when it is larger, or one side alone. And whether it plays is asked of its row: the picture
  itself is hidden behind the mask that rounds it, so `playing: visible` never played one. `scripts/test-gif-shape-ui.py` draws real GIFs.
- **A video is its first frame, and plays in its bubble** (Jon, 2026-12-24). The frame is made on the Mac (`imsg attachment
  --poster`, Quick Look), so a video crosses only when it is played. It lives in `attFiles` under `<id>-poster`, never under
  the video's own id: `pictureOf` is what a bubble draws, and a poster that cannot be had (an older bridge refuses the flag)
  leaves the file's name. Qt opens only the copy `video-playback.ts` makes; what that refuses goes to the desktop's player.
  The surface is a visible item that cuts its own outline: as the hidden source of the picture's mask it was redrawn about
  once a second, unless the controls' moving line happened to redraw the window (Jon, 2026-12-24).
  An iPhone's HLG picture is labelled ordinary video in that copy: Qt 6.12 draws hardware-decoded HLG partly transparent.
  The player is the view's and a bubble lends it a surface, because a reload builds every bubble again. `stopAudio` stops
  it too. What lies on the controls takes its press with a MouseArea: a TapHandler only watches, and the bubble's own
  would pause the video as well. `scripts/test-video-ui.py` plays a real clip under real clicks.
- **A picture opens in Blip, everything else in the desktop's app** (Jon, 2026-12-21: it "should be dismissable by
  pressing the esc key or space bar"). `QuickLook` is a Popup, so the keyboard comes back to where it was. `dim` stays
  false: the popout's window is the whole screen. Qt ENLARGES a smaller picture to its `sourceSize`, so one is set only
  for a picture the fetch said is larger. What Qt cannot draw goes to `xdg-open` as before.
- **A link's card is under the words, and the address is written once** (Jon, 2026-12-23). `cutLink` (thread.ts) makes
  the words beside a card: a link at either end goes, one inside the sentence is shortened. `bubbleRow.words` is what
  the bubble draws, and only while the card is on screen; every action still reads `modelData.text`.
  A card is the title and the site, as Messages draws it, with no description. A link the reader sent is a card from the
  first frame (`linkRow.loading`). Only its site shows until the page is read. Both the pending bubble and
  `cutLink` use `cardWords` in message-actions.ts. The address is back in the words if there is
  no card. Its picture stays when Apple's own card lands (`early`). A message with two links or more has no card, only
  its links: Messages sends it whole (30 of 30 in one chat.db, and two tests on macOS 27.3).
- **A card has its picture's colour, not the bubble's** (Jon, 2026-12-24; measured from Apple's own LPLinkView, macOS 27.3).
  `card-color.ts` → `CardColor.mjs` has the rule: the strip is the picture's main colour a step darker (a dark one a step
  lighter), whoever sent it, with dark words when it is light; a post on X is X's navy (pale blue on a light theme). The picture
  goes from edge to edge, a tall one in a narrower card. `CardTints.qml` reads each picture once and keeps the answer for
  the view. A post shows its words, then its icon beside who wrote it, also under a picture: `icon_id` from the bridge.
- **A link gets its card only when Messages itself sends it** (Jon, 2026-12-23; `link_card_send=on`, off by default).
  AppleScript sends a link as bare text, with no card data in chat.db, and the reader is shown "Tap to Load Preview".
  Typed in the composer (`link_send.py`, behind `imsg-send --link-card`), Messages splits the words from the link and gives
  the link its card: 4 s, macOS 27.3. Blip never splits a message. AppleScript is the fallback for ONE answer, `"no"`: nothing
  was pressed. After Return it is `"sent"` or `"uncertain"`, and an uncertain send is not repeated. The field must say
  `iMessage` and be empty, in the one window, with the conversation confirmed before and after. The link's row
  is written with the words but leaves seconds later, and until then its time is BEFORE theirs. So the tool says `sent`
  only when every row has left, and until then the pending bubble stands for all of it: `landedParts` (thread.ts) finds
  its rows in any order and holds them back. Drawn as they landed, the card was there twice, above the words and below. A link inside a
  sentence gets no card from Messages either, so it goes the ordinary way.
- **Only media/pdf/text mimes reach `xdg-open`** (`openableMime`). Anything
  else is saved and named, never launched (audit #10).
- **The Mac opens a web page only for `mac_link_cards=on`, and only a public one** (Fred's review of #246, 2026-12-23).
  `link-card` asks Apple's LinkPresentation, the framework Messages uses, for a link the reader SENT and for an X post,
  asked for as `x.com/<user>/status/<id>`; never for anybody else's link. The framework follows redirects by itself, so
  the tool follows them first: every address a name has must be public (no loopback, LAN, metadata, `.local`, `.ts.net`,
  no odd port), each hop is connected to at the address that was checked, and a card is dropped when the page it ended on
  is not public. What a page's own scripts ask for in between cannot be seen, which is why the key is off by default and
  the shim refuses the tool without it, or with `link_previews=off`.
- **A group without a photo is drawn as Messages draws it, and the last writer is the largest** (Jon,
  2026-12-21, from macOS 27.3's own avatars). `group-avatar.ts` holds the places: up to seven people, each a
  centre and a diameter as a fraction of the avatar, fitted to screenshots of groups of 2, 3, 4, 5 and 16 (they
  agreed to about 1%; six people is the first six places of seven, not measured). Four things to keep. The
  order is who WROTE last, not the members' order: it reproduced Messages' order for three groups, where the
  count of messages and the newest row of any kind (a tapback) each got one wrong. Only the Mac knows it
  beyond the preview window, so `imsg groups` reports `speakers` (`group_speakers`, 34 ms for 664 groups on a
  real database, along Apple's date index) and an older bridge leaves the members' order. `participants` keeps
  its own order, because the group's label is made from it. The Repeater's model is the COUNT: a refresh makes
  a new list every time, and handed the list it built every circle and loaded every photo again. And the
  purple circle is `Monogram.qml` in all three places somebody has no photo: a group's people, a pinned tile
  and a list row. Its colour is Messages' own on every theme, as the bubbles' blue is; the circle behind a
  group's people is only a hint. `scripts/test-group-avatar-ui.py` runs the shipping component. The offscreen platform draws no
  shader, so a photo's round edge has to be looked at in a real compositor.
- **A conversation's avatar is `ThreadAvatar.qml`, and its sizes are there and nowhere else.** `avatar-size.ts` /
  `AvatarSize.mjs` owns the sizing (`avatar_size=32..88` in `bridge.conf`, default pin `56`, proportional row `28..44`
  and sender `22..28`), with a live `- / px / +` stepper inside `moreMenu` (`avatar-size-store.ts` persists atomically
  at `0600`). Pinned tiles still shrink to fit narrower sidebars via `room`.
- **STANDING RULE: The running version MUST stay visibly rendered on the app header** (Fred, 2026-12-23). `BlipView.qml`'s
  `titleLine` always displays `blipVersion` (`"v" + root.version` from `manifest.json`) directly beside `"Blip"` in both
  the popout and the full app window. Never hide it inside a menu or tooltip only, and never gate it on `!root.splitView`.
  Enforced by `ui.test.ts` and `scripts/test-title-line-ui.py`.
- **A group's messages are drawn as Messages draws them** (Jon, 2026-12-22). `bubbleRow.gutter` is the room beside a
  received one for whoever wrote it; every row of the delegate starts at it and takes its width from `bubbleRow.lane`.
  The avatar hangs up from an Item of NO height under the last of the message, so it is level with the tail whether
  that is text, a picture or a card. The name is written once for as long as one person writes (`named`). The tail is
  `BubbleShape.qml`, the WHOLE bubble in one outline: a received bubble is translucent, and a tail laid against it
  shows the join. The lowest piece of the message has the tail (`tailOn`): text, a card, a file, or a picture, whose
  tail is cut out of its own height (measured: Messages' picture keeps its proportions only with the tail counted).
  `layer.enabled` is `true` or absent, never a binding: switching a layer off deletes two items on the spot, and a new
  display scale reloads a picture while Qt walks the items, so `layer.enabled: visible` crashed the shell (2026-12-23).
  A tapback stands in the name's own line when the name ends short of it (`besideName`).
- **The window's list pulls in to a rail of avatars** (Jon, 2026-12-22), as in Messages. `sidebar-width.ts` has the
  widths, 400 at most, 240 at least and 92 as a rail, and a drag snaps between the last two. In the rail EVERY
  conversation is a pinned tile (`tiles`, `tileCount`) in a grid of one column, so the dot, the moon, the menu and the
  keys are the tiles' own, and `rowsBuilt` still bounds how many exist. What needs room takes it: `railed` is false
  while there is a search, a New Message, the unread filter or no Mac, and the list is 240 for that long. The width
  is kept in window.json (`sidebar`; 0 is the default 320, which a double-click on the divider gives back).
- **The conversation's header lies OVER its messages** (Jon, 2026-12-22), as in Messages: the avatar in the middle, the
  name in a pill under it, and the messages scroll up behind both. `flick` reaches up to the card's edge (`overhang`)
  and its content starts `headRoom` down, so `contentY` 0 is still the beginning; whatever asks which bubbles are in
  view adds `headRoom` to the top. The glass is ONE blurred strip of `flick`, masked by the shapes in `GlassShapes`:
  a new button up there joins that list. Its mask is a hidden item, in which a child said to be `visible` is not drawn.
  Something to say between the header and the messages (a call, an error) ends the floating (`headerFloats`). The pill
  shows only what the name does not say (the place, SMS or RCS, alerts hidden); the rest is its tooltip.
- **One person lives in several Contacts sources** (iCloud, Exchange, On My
  Mac) under slightly different spellings. That is NOT ambiguity — names
  (`name_for`) and photos (`cmd_avatar`) treat a collision only WITHIN one
  source as ambiguous. Within a source, two cards are still one person when
  one name's WORDS lead the other's (`_same_person`: the fuller name wins; #173). Got this wrong twice (2.0.0 photos, 1.9.4 names →
  "Rob T shows as a number").
  **Phone numbers match the way Contacts matches them.** The last-ten key is
  exact, tried first, and decides whenever it hits. Only when it finds nothing
  does the region-aware rule run (`_same_number`): a card saved without a
  country code gets the Mac's region (`AppleLocale`, via
  `calling_codes.py`), and two numbers are the same when their calling codes
  are equal and one national number ends with the other — libphonenumber's
  SHORT_NSN_MATCH, with a floor of seven digits and one refusal Contacts does
  not make: a North American card shorter than ten digits has no area code and
  matches nothing. "123 45 678" is how numbers are saved outside North
  America; before this, every such person, the owner included, was a bare number.
  **Sources are RANKED, never counted** (`_source_ranks`, read from
  `~/Library/Accounts/Accounts4.sqlite`): `0` the local "On My Mac" store,
  the database BESIDE `Sources/` (`_ab_local`), which is what the owner typed; `1` the owner's
  own iCloud (CardDAV owned by Apple ID settings); `2` every other synced
  source. The lowest rank offering a name wins outright, and WITHIN a rank the
  LARGEST source wins outright too (`_record_count` over `ZABCDRECORD`, path
  as the tie-break). Nothing is ever summed: counting sources equally let a
  synced directory of thousands rename people by sheer volume, and the most
  common spelling — which decided ties inside a rank until the v2.0.0 bridge
  pin — let a handful of small stale stores outvote the primary account
  (claude-on-mac #4/#5). An unreadable Accounts db puts every source in one
  rank, so size alone decides. `_ab_sources()` returns paths IN
  RANK-THEN-SIZE ORDER, which is also what makes `cmd_avatar` — "first source
  with a photo wins" — prefer the owner's picture over a corporate headshot.
  EXCEPTION on top of that: a Family Sharing child's address book (Screen
  Time ▸ Manage Contacts) is mirrored to the parent's Mac as its OWN CardDAV
  store, flagged `isChildDelegate` in the same Accounts db. Contacts.app hides
  those from All Contacts; `_ab_sources()` drops them entirely, or two sons'
  "Mom" cards outvote your own "Monica Gamble" for the same number.
  SECOND EXCEPTION: a `Sources/<id>/` folder whose id has NO account is not the
  local store. It is what a removed account leaves behind: an Apple ID sign-out
  and back in left the old iCloud copy there, frozen, and Contacts.app lists
  none of it (`CNContactStore` containers held exactly the folders with an
  account, macOS 27.3, 2026-12-20). Ranked 0 as the local store, two such
  copies renamed 6 people and named 7 more over the live books on one Mac.
  `_ab_sources()` in `imsg` and in `contacts` drops them, but only when
  Accounts names at least one folder: an unreadable or unfamiliar Accounts db
  reads every source, as before, never none.
- **Contact review is read-only and separate from configuration.**
  `ContactReview.qml` opens from a conversation and renders models supplied by
  `contact-review.ts`. Only candidates, audit, fingerprint, exact-card open, exact-card details,
  and exact-card vCard export
  cross the Mac protocol. Handles and opaque tokens travel on bounded stdin;
  no display-name choices or appearance preferences are saved. A group offers
  its participants, never the last speaker as a stand-in for the group.
  Duplicate scans include named conversations and short codes. The private
  `audit-cache.json` holds contact summaries only and is reused only after
  validating the handle-set and current Mac store fingerprints.
- **Geometry follows Omarchy's scale through `Style.space()`.** Omarchy's one
  text-size knob, `omarchy display text size`, writes `[font] base-size` to
  `~/.config/omarchy/shell.toml`; `Style.fontScale = base/12` drives BOTH
  `Style.font.*` and `Style.space()` (via `effectiveSpacingScale`). A bare
  pixel literal for a size silently stops scaling while the text inside it
  grows: the window's `1040`/`720`/`minimumSize`, `sidebarWidth: 320` and the
  pinned avatars' 56..88 bounds did exactly that until they were wrapped.
  BlipWindow's saved-size guard compares against `win.minimumSize`, not the
  literal, so a size saved at a smaller base-size is not restored below the
  scaled minimum. The popout's limits (280 to 500 wide, 240 high) are plain numbers in `fitSize` and take the
  scale as `unit`. 500 and not Messages' 400: that is the widest its LIST gets, and the popout is also where
  a conversation is read (Jon, 2026-12-22). At the default base-size 12 every `Style.space(n)` is `n`.
- **Blip toast permission is local, not Messages Hide Alerts.** Conversation
  menus use `toast-allowlist.ts` to update the existing `allowlist.json`.
  Matching stays exact chat OR handle, as in `selectToasts`; disabling removes
  both matching keys, preserving unrelated entries and object metadata. Groups
  never use the last speaker as a notification-settings target.
  `notify=all` (Jon, 2026-12-22) lets everyone in, and the same menu row then keeps `deny` in that file, for a
  group or a named sender as well, by the conversation's own id. `deny` wins over both, and covers every id the
  conversation has (`wholeConversations`), but never a person's messages in a group. BarWidget owns
  the process and shared saved state, so closing either view cannot cancel a
  write. Invalid JSON is shown as an error, never silently replaced. No read
  marks, unread counts, bridge calls, or new automation IPC are involved.
- **Shared city is opt-in, in memory, and rate-limited on the Mac (#152).** `shared_city=on` in
  bridge.conf (read by `parseSharedCity`, never sourced) makes `SharedCity.qml` run `city.ts` for the visible
  DIRECT conversation once a minute. `city.ts` calls `contacts --json shared-city` through `shimPath()` with
  `{handle}` on bounded stdin and returns nothing it cannot validate; `visibleCity` re-checks identity, the
  five-minute lease and the 24-hour observation limit on every UI tick, and a late reply for another chat or
  epoch is dropped. City, names and AX text never reach disk on either machine. The one thing the Mac
  persists is `~/.blip/findmy-refresh.json`: SHA-256 handle hashes with last-attempt times (0600, 256 entries,
  fails closed). It exists because refreshing a stale row brings Find My to the front for two seconds:
  **at most once per handle per 15 minutes, failed attempts included, and a Paused row never triggers it.**
  Nothing can refresh a Paused observation and Blip looks every minute, so without the limit a friend with
  their phone off would pull Find My forward once a minute for as long as the chat stayed open (found in
  review of #152; the author added the limit). Do not add another focus-changing path to `findmy_city.py`
  without the same cooldown, and keep `CityRecord` free of coordinates, names and raw AX descriptions.
  **A place that is no city is its own opt-in, `shared_place=on`** (Jon, 2026-12-16: the row he
  wanted to read was a named place in a town, so Blip showed nothing). Find My writes a town as `City, ST` and
  anything else as it finds it: a named place in a town, a label such as Home, a street.
  `parse_row` gives none of those and still does not. With the key on, `city.ts` adds `"place": true` to the
  request, `parse_place` gives the place as written when it is plain (letters, digits, spaces and a few marks,
  80 characters, behind the same identity, distance and age checks as a city), and the record carries it as
  `place` beside a null `city`. Five things to keep. The Mac answers a place only to a request that asks for
  one, and `city.ts` drops one that arrives unasked, so with the key off nothing but a city crosses the bridge.
  The key does nothing without `shared_city=on`. A place never brings Find My forward (`needs_refresh` reads
  cities only): an old place is shown with its age. A Mac tool from before places refuses the new request
  with exit 1 and `{"ok": false}`; `city.ts` asks again the old way, once, and only for that refusal, never
  for a bridge that is down or a timeout. And the place is checked as text three times (`parse_place`,
  `validPlace`, `plainPlace` in `City.mjs`) and drawn as plain text; the record still holds no coordinates, no
  person's name and no raw AX description.
- **Blip's type ramp is body-led, like Omarchy's own panels.** Blip follows
  `omarchy display text size` through `Style.font.*`, yet it read ~20% smaller
  than the desktop around it. The cause was TOKEN CHOICE, not scaling: the
  dominant token was `caption` (10px at base-size 12) where every Omarchy panel
  leads with `body` (12px). Not the font either: SF Pro Text's x-height is
  0.526 em against MesloLGS NF Mono's 0.547, only ~4%, so do not "fix" size by
  dropping SF Pro. The ramp is semantic: primary content (bubble text, the
  composer, thread and contact names, empty states, the search and new-message
  fields, Contact Review) is `fontBody`; supporting text (previews, times,
  sender names, day dividers, chips, tapbacks, the reply banner, notes and
  errors) is `fontBodySmall`; only fine print (receipts, bubble metadata, the
  version tag, section headers, "Esc closes", avatar initials) stays
  `fontCaption`. Do not shrink Blip to fit more in by pushing content back to
  caption; a cramped panel is fixed with the desktop knob. `ui_font_size=N`
  remains the Blip-only override and opts out of the desktop knob. N is bubble
  text in px, so `BlipAppearance.uiFontScale` anchors to `body`, the step bubbles
  now use, and the other steps keep their ratios to it. It was anchored to
  `bodySmall` while bubbles were `bodySmall`; leaving the anchor there when the
  ramp moved up a step would have made `ui_font_size=14` mean 15px bubbles for
  everyone who had set it (found merging #170). `ui.test.ts` ("type ramp") keeps
  caption from dominating again and pins the anchor.
- **Whether the Mac's tools match is a digest of the files, never a version number** (Jon, 2026-12-24). `imsg session
  --health` typed "3.2.0" by hand, so every later release said "Update both sides" on a Mac that was up to date, and
  running `blip-setup` could not clear it. `toolset_digest` (imsg) and `toolsDigest` (bridge-tools.ts) are one rule over
  install.sh's list; `bridge-tools.test.ts` runs both. A new Mac tool goes in install.sh AND in `TOOLSET`. A digest only
  says "different", so the words are "Don't match app", not "out of date". The button runs `blip-setup --update` in
  a terminal, which names the Mac and waits for Enter. The accent colour in that sheet is for what can be pressed.
- **Configuration is `bridge.conf` keys, not a settings system.** Blip has one
  config file (`~/.config/blip/bridge.conf`, parsed not sourced) carrying
  `host`, `remote_bin`, `automation`, `ui_font_size`, `ui_font_theme`, `avatar_size`,
  `link_previews`, `push_read`, `hide_spam`, `hide_unknown`, `tapbacks`, `unsend`, `icloud_attachments`, `transcripts`, `voice_messages`,
  `scroll_gain`, `touchpad_scroll_gain`, `smooth_scroll`, `sms_links`, `map_window`, `track_window`, `place_search`, `notify`, plus the mute list. Anything worth configuring
  becomes another key. Settled 2026-09-04 against PR #21, which proposed a
  `preferences.json` with eleven knobs and a ~1300-line settings panel: it was
  careful work (atomic, 0600, ownership and size validated) and was still the
  wrong shape. Blip inherits Omarchy's theme (foreground, background, font)
  and aims at ONE opinionated iMessage look — the accent is NOT the theme's:
  bubbles and the bar icon's unread dot are iMessage blue `#0a84ff` on every
  theme, white text on the bubbles (Fred, 2026-09-04: "Blue Bubbles"); a second config system with per-user bubble colors, density,
  avatar size and corner scale multiplies the states every layout bug can hide
  in. The concrete warning: that PR defaulted `hideShortCodeConversations` to
  true, which would have silently hidden the GA Power SMS from 99123 that took
  a day to make arrive at all. A default that hides messages is not a
  preference.
- **The Settings sheet is bridge.conf, drawn** (Jon, 2026-12-22). It is not a second config system: it holds no
  value of its own. BarWidget keeps the file's text (`confText`, from the FileView every key is already read
  from), the sheet asks `settingValue` what a line means, and a change is one key through `settings-store.ts`,
  which reads the file again, changes that line and no other byte, and replaces it whole. Seven things to keep.
  It never scrolls (Fred's rule for every settings surface, 2026-12-23): a tab each for `SECTIONS`, and `deal()` turns
  what does not fit into another page, by the rows' real heights. The sheet is as high as the popout, up to 640.
  Words are on the left and what turns is on the right, never under them (Jon, 2026-12-30): under 440 wide a choice folds into
  one button that opens its answers, and one with more than three always is. An answer has its own words, shown while it is chosen, as Apple does, and also while it is
  pointed at, because "Keep" writes to disk and two more change the Mac; a row is as high as the longest, so nothing moves.
  A switch slides only for the hand that turns it, never when a tab is drawn.
  A tab is words on a line with the one in front underlined, and only an answer is a filled pill (Jon: they looked alike).
  The bar icon's buttons stay as they always were (right marks all read, middle refreshes) unless `bar_right_click` or
  `bar_middle_click` says otherwise; `bar_clicks=menu`, the one key for both until 2026-12-30, still counts for a button with no line.
  `settings.ts` repeats the rules of each key's own reader, and `settings.test.ts` holds the two together over
  every spelling: a new key goes in both. Only keys in `SECTIONS` can be written, each only to a value it
  accepts; `host`, `key`, `python`, `remote_bin`, `bin_dir` and `automation` are not among them. A key written twice is
  changed in both places, because two readers take the first and the others the last. What was asked for shows
  at once (`confPending`) until the file has been read back, and a refusal takes it away again. And the text
  names the Mac: no IPC, no log. One row is only half in the file: `kind: "mac"`, `unknown_senders`, which
  `settingFor` does not know, so only its `hide_unknown` can be written. And `hide_unknown` or `hide_spam` changing reads the whole
  list again (`confRead`), or the sheet says one thing and the list another until the next open. `BarMenu.qml` is behind a Loader because `PopupMenuRow` is newer than the
  Omarchy Blip still runs on; where it is missing, a right-click marks all read.
- **An iMessage-app card is text, in the payload, not in the text column.**
  Ask to Buy, Fitness sharing, Find My and friends store U+FFFD as the message
  text and an MSMessage archive in `payload_data`; `ldtext` there is the
  sentence Messages itself shows when it cannot render the app, then the
  caption, then the app name (`_app_card_text`). Link cards are the one
  balloon that is not an app; they stay links.
  A reply's quotation of a card reads it there too (`message_text`), or it says "◆?".
- **A message's files are the ones its body names** (Jon, 2026-12-26, macOS 27.3). A photo that came by RCS or SMS
  often has a second attachment row under the same file name, which the body does not name and Messages does not draw.
  `shown_files` in `imsg` is the one rule for it, and whatever counts a message's files asks it: the conversation,
  the quotation, `imsg-react` (and `imsg-delete` through it) and `imsg-reply`. Of the two rows the one on the disk is
  shown. Counted against a real chat.db: 230 of 825 messages with several files were listed with too many.
- **A read of a canonical conversation covers its aliases.** The unread
  ledger counts on ORIGINAL chat keys and `foldChatRecord` merges afterwards,
  so `--read <canonical>` also marks every alias (`aliasesOf`), or an alias's
  unread survives the read and reappears under the conversation just read.
  Likewise `thread.ts` keeps every group row the bridge returns for a
  `thread --chat` — the bridge scoped it to the cluster, and the alias rows
  keep their own ids (9 rows from the Mac, 6 bubbles shown, until 2.3.4).
  **On the Mac too.** `imsg-read --chat` counts unread over the cluster
  (`cluster_ids` → `imsg.chat_cluster_ids`), never over one `chat_identifier`.
  That count is the referee for the whole push: scoped to the pushed row
  alone, an unread sitting on an alias read as `nothing unread`, and `--chat`
  exited 0 having done nothing — silently, and most often for exactly the
  re-keyed groups and merged phone/email DMs the rest of this bullet is about.
- **Pins and merged 1:1s use the whole conversation cluster.** A re-keyed
  group's pin stays on a retired row's `group_id`; matching only the live
  row drops it from Favorites. Messages also merges a phone SMS row with an
  email iMessage row under one `group_id` while keeping two chat_identifiers.
  `_group_cluster_map` folds those like re-keyed groups, `pin_order_for`
  sees every id in the cluster, and `selectThread` keeps alias DM rows the
  way it already keeps group alias rows.
- **A mute lives in two places, and both are read.** Up to macOS 26 Hide
  Alerts is `chat.properties.ignoreAlertsFlag`; macOS 27 writes NOTHING
  there and keeps it in `com.apple.MobileSMS.CKDNDList` (`CKDNDListKey`,
  identifier → expiry in seconds since 2001, `dnd_ids`). Reading only the
  flag made every 27 mute look unmuted and a mute that worked look failed
  (#132, 2026-10-28). The chat list reads the plist FILE; `imsg-read`
  verifies through `defaults export`, because cfprefsd writes the file a few
  seconds late. 27 has no Show Alerts: one Hide Alerts item TOGGLES, so
  `--mute`/`--unmute` read the state first and click nothing when it is
  unknown — a toggle clicked in the wrong state does the opposite.
  **A GROUP is in that list under its `group_id`, never its chat identifier**
  (27.2.1, 2026-12-16; `original_group_id` held the same value on both groups
  measured, a UUID for the iMessage group and a longer id for the RCS one).
  One Hide Alerts added three entries, that id and two that no chat row holds,
  and the next click removed exactly those three. `dnd_chat_ids` turns the
  list's keys into chat identifiers, and both readers go through it:
  `muted_conversations` for the chat list and `chat_muted` for `imsg-read`.
  Matched by chat identifier alone, a group's mute had worked and read as
  failed, `--unmute` then saw "not muted" and clicked nothing, and the group
  stayed muted with Blip showing it unmuted.
- **On macOS 27, Pin and Unpin are sidebar actions, not menu items.** The
  Conversation menu has neither; the selected conversation's entry in the
  sidebar (the `Conversations` group) carries `Pin <short name>` on a row and
  a bare `Unpin` on a pinned tile (`"<name>, Pinned"`), as AX custom
  actions that work with Messages in the background. `sidebar_action()` acts
  only on the direct child Messages reports `AXSelected`: a message bubble
  offers a bare `Pin` too, and that one pins the MESSAGE. It reads the tree
  through the AX API from JXA; System Events took 3 to 27 s for the same walk.
  The pin list trails the action by ~5 s, so pins settle for up to 15 s.
  The pid comes from `messages_pid()` (pgrep), never LaunchServices: over ssh on
  27.2 `NSRunningApplication` and `NSWorkspace` cannot see GUI apps, and JXA
  returns every `count` as a STRING (compare `Number(count)`, never `=== 0`).
  Messages builds only the ~15 sidebar rows near the viewport, and `open
  imessage:` selects a far-down chat WITHOUT scrolling its row into view (27.0.1
  and 27.2; #150 was only ever tested on a chat already on screen). With no
  built row selected, the helper pages the `Conversations` group from the top
  (`AXScrollDownByPage`, its own action) until the selected row exists, acts on
  it, and returns the list to the top. Never search or match by name instead.
  Messages allows NINE pins: a tenth puts up an alert sheet while the sidebar
  action still returns success. After a pin that did not land, `pin_refusal()`
  reads that sheet and reports its words; it presses OK only on a ONE-button
  sheet about pinning, and any other alert is read out and left open.
- **Nothing is clicked on the Mac until Messages says the conversation asked for is the one selected.**
  Every item `imsg-read` clicks acts on the SELECTED conversation (Mark as Read, Mark as Unread, Pin,
  Hide Alerts, Block Person), and `open` exits 0 whether or not Messages acted on the link. For a group
  Messages has not loaded since it started, the FIRST `imessage:open?groupid=` selects nothing (27.2.1,
  2026-12-16: not in 12 s, and not later either) and the second selects it in 0.3 s. `select_chat` went
  on after the first, so Pin pinned the conversation that had been open before, a different group, and
  the tool said only that the one named was not pinned. The referee is Messages' own record:
  `CKLastSelectedItemIdentifier` in `com.apple.MobileSMS`, `list-<chat guid>` for a row and
  `pinned-<chat guid>` for a pinned tile, where a guid ends in `;<chat identifier>`. `defaults read`
  asks cfprefsd, which had the new value 0.1 to 0.3 s after a link took effect. `select_chat` opens the
  link up to `SELECT_OPENS` times, two seconds apart, until that record names the conversation or
  another identifier of the same cluster (`selection_ids`: Messages may name a merged 1:1 by its other
  handle), looks once more after the window is rebuilt, and otherwise returns `NOT_SELECTED` with
  nothing clicked. An unreadable record can recover during the window rebuild. If it is still
  missing or malformed at the final check, stop. A selection can also be confirmed and then lost:
  on 27.2.1 (2026-12-20) a Messages with its New Message pane open selected the conversation from
  the link and put the pane back 0.6 s later, by itself; the second open stayed. That pane is
  recorded as `CKConversationListNewMessageCellIdentifier` (`NEW_MESSAGE_CELL`): a known selection,
  and no conversation. So a final check that finds ANOTHER selection opens the link again, from the
  same `SELECT_OPENS` budget, and only an unreadable record stops there. Recheck before retries, sidebar fallback
  and unread restoration because another conversation may have been selected. The sidebar helper
  still acts on the one row Messages reports `AXSelected`; a stale one is exactly what it pressed.
  A live test of a Mac action therefore uses a conversation that has NOT been opened since Messages
  started, and reads the whole pin and mute lists back, not only the conversation asked for: the
  first group tests all passed on two groups that happened to be loaded.
- **`chat:null` exists.** Use `chatKey()`; never `String(m.chat)`. A row with
  neither chat nor handle is a leftover of a deleted conversation (iCloud keeps
  the row, the chat and the join are gone); `fetchMessages` drops it
  (`hasIdentity`), or it becomes a nameless, unopenable thread. Rows with a
  handle stay — some SMS senders only ever exist that way.
- **Group ids come in two shapes**: 32 hex, or `chat<digits>`. `isGroupChat()` is
  "not a phone/email" — never a positive regex on one shape.
- **An unsend is not an edit, and on macOS 26 it never sets `date_retracted`.**
  Undo Send stamps `date_edited`, clears the body, and records the withdrawn
  parts as `rp` in `message_summary_info`; a real edit carries `ec` and keeps
  its body. `_edit_flags` reads both, retracted wins, so the tombstone shows
  instead of an empty bubble marked "Edited". In the SELF-THREAD an unsend
  withdraws only the sent copy and the echo keeps its text — the echo shape
  inverted — so `dedupeSelfEcho` keeps the retracted outbound row and drops
  the echo, instead of the other way round.
  Outbound Undo Send is opt-in (`unsend=on`, default off) through `imsg-unsend`:
  own plain-text messages, refused at two minutes before Messages is touched,
  and `chat.db` is the referee. A self-thread success does not prove the other
  phone shows a tombstone. On macOS 27.0.1 the bubble's AX action is `Undo Send`
  (measured 2026-12-06), offered only on the sent copy and only inside the two
  minutes, beside `Tapback Details…` and none of the six inline tapbacks; that is
  why `live()` counts the requested action, not just the six. Two self-thread
  round trips (conversation open, and opened cold) withdrew the row in 6.5-6.9 s.
  An unknown name is `not-offered` and nothing is pressed.
- **What is done to a message shows at once and fails loudly** (Jon, 2026-12-24: it must never "feel slow or like we're
  waiting", but "if something does fail, we need to make it fail loudly"). `message-queue.ts` holds every tapback, edit, Undo
  Send, Delete and Send as Text Message; BarWidget's `ActionQueue` runs one at a time, because Messages does one thing at a time, and no gesture
  is refused for being busy. Five things to keep. `overlay` is laid over EVERY load until one that began after the tool's exit shows
  the result, or a poll brings the old state back. A refusal takes it back and stays on the message with its reason and
  Try again (not after exit 65, which can never be done), on the status line only when that message is out of sight, and in a notification (fixed words) when that conversation is not being read. An edit's
  refused words are kept. A newer gesture on the same message replaces what has not started. And it is memory only, like drafts.
- **Delete is one message, never a conversation** (2026-12-24, macOS 27.3; `delete=on`, `imsg-delete`). The bubble's action is
  `Delete…`, answered in a sheet; the first time only, a second sheet says where deleted messages go, and nothing is deleted
  until its OK. The tool finds the bubble by words and minute, so a lookalike within a minute stops it, and it cancels unless
  Messages' own record says this conversation is the selected one. With yourself, a message is its sent copy and
  its echoes: the tool deletes each in turn (30 s for three, measured), and `like` hides the echoes meanwhile. `still_selected` holds Edit and Undo Send in a GROUP to the same.
- **An edit is made in the bubble, on both machines** (Jon, 2026-12-23; `edit=on`, `imsg-edit`). On macOS 27.3 an own
  message offers the AX action `Edit`; the bubble becomes a field with the keyboard, holding its words, with no
  identifier (the draft's is `messageBodyField`). Its value is set, and Return, posted to Messages' own process, saves
  it: 5.7 s, `date_edited` stamped, one more version in `ec`. The tool types only into a field that is not the draft and
  that held the message's own words. In Blip `EditBubble.qml` stands in the bubble, which a reload builds again, so the
  words, the caret and whether it had the keyboard live on the view (`editWords`, `editCaret`, `editHasKeys`) until it is saved.
  Saved, it is a job in the action queue (above).
- **A file the Mac does not have is fetched by its Messages, and only when it is looked at** (Jon, 2026-12-26, macOS 27.3;
  `icloud_attachments=on`, `imsg-download`). With Messages in iCloud most attachments in chat.db are not on the disk.
  `transfer_state` 0 was never fetched, and its place in the conversation says the file's name. 5 without a file was
  deleted again by macOS: it is still drawn, without a name, and still offers Quick Look, so neither the state nor that
  action says the file is there. Only the disk does. Five things to keep. Showing the message fetches nothing; its place
  has to be pressed, and chat.db is the referee. Without a name the picture nearest the middle of the window is pressed,
  where the message's own link (`p:<part>/<guid>`) puts it: right 26 times of 26. That press opens a Quick Look window,
  which can be closed only once it has stopped growing, and closing it does not stop the download. An RCS picture often has
  a second attachment row the message's body does not name: Messages shows nothing for it, so it is refused before anything
  is opened. And a link to another conversation sometimes leaves Messages in a loop of its own (a core busy, every
  Accessibility answer 0.3 s late) until the next link, so reading the window has one second and `calm` asks once more at
  the end. In Blip `missing-files.ts` decides: one at a time, what was clicked before what is on screen, each file once, and
  nothing by itself while a conversation with something new in it is only peeked at.
- **Deleted messages stay in chat.db for 30 days** (`chat_recoverable_message_join`).
  claude-on-mac's `imsg` hides them (1.4.0+); Blip assumes that.
- **Announcements are not messages.** Joins, leaves, renames and location-sharing
  notices share the message table with `item_type != 0`, and Apple never marks
  them read. `imsg` hides them at the source; let one through and it is an
  empty bubble that counts as unread forever. Group names still come from
  rename rows (`cmd_groups` reads the raw table).
- **The conversation Flickable is `interactive: false`.** An interactive
  Flickable grabs every drag, and drag IS text selection in a bubble; a
  slightly-moving click on a link became a flick. Wheel scrolling never
  needed it (next invariant). Ctrl+C in a bubble goes through `wl-copy`.
- **Wheel scrolling = `MouseArea.onWheel`, direct 1:1 by default, and
  INSTRUMENT before tuning.** A `WheelHandler` on the Flickable received ZERO
  events on this stack (proved by logging after four "fixes" that were
  placebos — the Flickable's native decaying kinetic path was doing the
  scrolling the whole time). Omarchy's own panels use `MouseArea.onWheel`; so
  does Blip now. Never animate wheel scroll BY DEFAULT: two schemes (restarted
  easing, SmoothedAnimation chase) collapsed under MX Master hi-res event
  floods, and one physical click of an MX Master 4 is FOUR notches in 0.13 s
  (evdev, 2026-09-25), so that flood is the normal case on Fred's desk, not
  an edge. `scroll_gain=` in bridge.conf is how a notch gets smaller; it is
  not an animation. OPT-IN glide (#115, `smooth_scroll=on`, default off):
  `WheelGlide` animates a mouse-wheel notch 180 ms OutCubic; a notch
  mid-glide moves the TARGET, never restarts from the current position, which
  is what the two dead schemes did; any other `contentY` write cancels it;
  touchpad `pixelDelta` is never animated. Unproven on an MX Master until
  Fred's hand says so; the default flips only on that verdict, never on a
  harness. Two other scroll killers, both fixed and both invisible without
  logging: async image growth ABOVE the viewport cancels wheel motion
  (chipRow/linkRow compensate contentY by their own height delta, carrying a
  running glide along via `convGlide.shift`), and model reassignment rebuilds
  Repeaters and resets scroll (skip identical assignments; restore contentY
  after a list rebuild). The bottom-stick that gates the deferred push reload
  is owned by `scrollConversation()` (wheel by default, arrows, paging, Esc,
  touchpad) and its animated twin `glideConversation()` (the wheel with
  `smooth_scroll=on`), which sets it from where the glide is heading.
  **Which event is a wheel's is decided by its PHASE, never by whether it has a pixel distance** (Jon,
  2026-12-16: scrolling with the wheel "feels very belabored"). Qt hands a handler `pixelDelta` and `angleDelta`.
  Blip moves a list by the pixels for a finger and by the angle for a wheel, 120 px a notch, and it told the two
  apart with `pixelDelta.y !== 0`, which held while Qt's Wayland platform gave a wheel no pixels. From Qt 6.12 it
  gives every scroll both (qtbase d19bd66, "wayland: Always populate pixelDelta for axis scroll events"), 15 px
  for a notch, so every notch moved an eighth of what it was built to: a flick of forty notches took a
  conversation 600 px, not 4800, and `smooth_scroll=on` never glided, because nothing was a wheel any more.
  `fromWheel` (wheel-travel.ts, built into `WheelTravel.mjs`) asks `wheel.phase`, as Qt's own Flickable does: a
  finger's scroll is a gesture, with a begin, updates and an end, and a notch has no phase. The three handlers
  (the conversation, the list, the draft) take their distance from `wheelTravel` and read neither delta
  themselves; `wheel-travel.test.ts` holds them to that. Four things to keep. Qt's page for the QML `WheelEvent`
  does not list `phase`; it is there (measured on 6.12.1), and an event without one is asked the old way. A
  finger moving under a pixel an event is moved by its pixels only: the old rule took an event whose pixels
  rounded to nothing for a wheel's and moved it by the angle, so eight events of 0.4 px moved a list 28 px. A
  continuous source (a trackpoint's scroll button) has no phase, so it is a wheel now, moved by an angle of
  twelve times its pixels where it used to move by the pixels; that is Flickable's reading too, it is NOT
  measured on a real device, and `scroll_gain` is what slows it. And no harness under qmltestrunner can see any
  of this: QtTest's `mouseWheel` makes an event with an angle and nothing else. It was measured in a private
  Hyprland 0.57.2 with a virtual pointer (wlr-virtual-pointer, spoken as raw Wayland) sending a real Qt Wayland
  client what a mouse sends, a notch as `axis 15` with `axis_value120 120`: the shipping conversation handler,
  cut out of the file, moved 15 px a notch before and 120 after. Measure it that way again if Qt changes what a
  wheel event carries.
  **`scroll_accel=N` is a gain that follows the wheel's pace, not an animation** (Jon, 2026-12-16, the same
  evening: with a notch back at 120 px, "each notch moves too far for a slow single notch", "it should be like 1-2
  lines", "but it needs a velocity curve for when you spin the scroll wheel"). One number cannot do both: a gain
  small enough to read by (`scroll_gain=0.25`, 30 px) makes a flick of forty notches 1200 px. With `scroll_accel=4`
  the gain is what a SLOW notch moves and a notch that comes at speed moves up to four times that, so the same
  flick is about 4150 px and a notch at reading speed is still 30. Default 1, which is no acceleration and every
  notch its own distance, as before. `paceAfter` and `paceGain` (wheel-travel.ts) are the whole curve. The pace is
  a count of the notches turned lately in which each fades (37% left after 150 ms), kept per list in
  `wheelPaces`: one notch alone is 1, a steady R notches a second settles near R * 0.15 + 0.5, the multiple is 1
  up to a pace of 2 (about ten notches a second) and whole from 9.5 (about sixty), growing evenly between. Four
  things to keep. It is DIRECT: `wheelTravel` returns a bigger distance and the handler applies it at once, which
  is why this is allowed by default-off where an animation was not, and why it composes with `smooth_scroll=on`
  (the glide's target moves further). A faded count, not a window of event times or the time since the last
  event: the event loop hands over a backlog of events at once, and a rate taken from the gap between two of
  them is infinite. A turn the other way starts from nothing. And a finger is never paced: a touchpad already
  moves as far as the finger does. The numbers were set against one wheel's measured turns (rolls of 14 to 19
  notches a second, flicks of 75 to 120, a free spin of 136); `wheel-travel.test.ts` has them, so change a
  constant there first. Measured as the notch itself was, the shipping handler in a private compositor with the
  virtual pointer sending notches at a set rate: 30 px each at up to five a second, 1825 px for 21 notches in
  0.26 s, 4177 px for 40 in 0.43 s, and a finger's 4 px still 4.
  **`touchpad_momentum=on` is the one animation a finger gets, and only after it lifts** (Jon, the same evening:
  "momentum scroll / flick a trackpad"; OPT-IN, default off). A finger's pixels are applied 1:1 and at once, so a
  list stopped dead where the finger left it: the compositor sends no momentum (libinput leaves that to the
  application). With the key on, the end of a gesture (`Qt.ScrollEnd`) starts a coast: `fingerCoast` keeps the
  finger's speed through the gesture (`speedAfter`: its pixels lately, each event fading, 37% left after 60 ms)
  and `coastFrom` gives the distance, the speed times 325 ms, or nothing under 300 px a second. The coast is the
  existing `WheelGlide`, told how long to take (`by(dy, ms)`, 975 ms): an OutCubic over three times 325 ms starts
  at exactly the speed the finger had, so nothing jumps or stalls at the lift. Five things to keep. Qt delivers a
  gesture's begin and its end TWICE each (measured): the speed is spent by the first end, so the second starts
  nothing. An event that moves nothing no longer calls `scrollConversation`: the second end would set the
  bottom-stick from where the list IS while the coast is taking it to where it is HEADING, and the stick gates the
  deferred push reload. A gesture's begin stops a running coast, and in the conversation sets the stick from
  where it stopped. Any other writer of `contentY` (a key, a wheel notch, the finger's own next pixels) cancels
  the coast as it cancels every glide. And a wheel is not part of this: `fingerCoast` returns 0 for `fromWheel`.
  NOT measured on a real touchpad. The events were a virtual pointer's, in the private compositor with the
  shipping handler: 25 events of 16 px every 8 ms (2000 px a second) moved 400 px under the finger and 585 px
  after it, the first coasting frames at the finger's own speed; 40 events of 1 px left the list where it was.
  The numbers are the usual ones for a coasting list and are a first guess until a hand says otherwise.
- **The app window is RECREATED on show, never re-mapped.** Quickshell does
  not re-map a `FloatingWindow` after `visible` has been false once: the
  property flips true, no client appears (SUPER+M "did nothing", 1.8.3).
  BarWidget's `ensureWindow()`/`hideWindow()` toggle the Loader's `active`;
  BlipWindow persists size + was-open in `~/.local/state/blip/window.json`
  and restores on creation. Do not "simplify" this back to `visible`.
  Idle/DPMS maps a new client on the focused workspace; that is not a new
  home. Save workspace only from a user `movewindowv2`. Keep a live-title
  home rule so a remap returns where the window was.
  With no real screen there is no leader, so no window: Qt's placeholder
  (empty name, 0x0) gets a bar when the last monitor goes, and mapping the
  window then segfaults Hyprland 0.56 (`screen-leader.ts`). Moving it back
  segfaults the same way: a workspace whose output vanished keeps a null
  monitor, so `return` runs only when `moveIsSafe()` (`window-restore.ts`).
- **After an Omarchy plugin HOT-RELOAD, `qs ipc` keeps serving the OLD
  BarWidget.** Proved 2026-08-31 with a build tag (A after reload to B; C
  after D): the destroyed widget's IpcHandler stays bound to the target,
  its child objects (Process, Timers) are dead, its window state drifts —
  "SUPER+M does nothing" after every plugin update. `ipc.enabled=false` in
  onDestruction does NOT release it; only omarchy-restart-shell does.
  Therefore: the SUPER+M bind decides from Hyprland's real client list
  (focused → hl.dsp.window.close, elsewhere → hl.dsp.focus, none → ipc
  `app`), `ensureWindow()` RECREATES a hidden window (Quickshell never
  re-maps one), and focus is fired via `Quickshell.execDetached` — a
  `Process` silently ignores `running=true` on the zombie. Deploy with a
  restart, never rely on hot-reload for anything IPC.
- **EXIF orientation is baked at fetch time, and every `Image` sets
  `autoTransform: true`.** iPhone photos carry rotation as an EXIF tag;
  `sips` preserves it when converting HEIC, Qt ignores it by default, and imv
  (Omarchy's default viewer, what `xdg-open` launches) ignores it always —
  a portrait photo rendered on its side in both places (4032×3024 pixels
  tagged "Rotate 90 CW"). `fetch.ts` rotates the JPEG losslessly with
  `jpegtran -copy icc` (libjpeg-turbo, a hard dependency of Qt) before
  caching, dropping the EXIF block so nothing double-rotates; the QML flag
  covers files cached before that, and the fall-back when jpegtran fails.
  Never move this to the Mac side: `sips` cannot auto-orient.
- **The conversation list builds only the rows near the viewport.** A Repeater
  inside a Flickable instantiates AND renders every row it is handed, and the
  popout's layer surface is destroyed on close, so all ~300 conversations were
  rebuilt on every open: 441-627 ms of blocked GUI thread (frame-gap probe,
  2026-09-15), which froze the card's 140 ms fade half-way — "it hangs slightly
  transparent before fully opening". `rowBudget` starts at 24 and grows as the
  reader scrolls toward the end of what is built (`growRowsForScroll`, one
  batch per frame — `contentHeight` only catches up after a layout pass, so a
  synchronous loop rebuilds everything it was avoiding) or when the cursor
  addresses a row past it (`ensureRows`, for End and paging). Closing resets
  it. The model is the COUNT, never a slice: a Repeater handed a new array
  destroys and rebuilds every delegate, which is the whole cost — with an int
  model a `threads` refresh re-evaluates bindings instead. Two traps: an
  absent row's `chat` is `""`, which is also `cursorChat` with no cursor, so
  `hasCursor` tests both; and `scrollCursorIntoView` measures a row, so a
  cursor move that just BUILT one has to wait a frame (`cursorCatchUp`).
- **Never let one delegate's implicit width exceed the panel.** A single
  RowLayout of N attachment chips summed implicit widths and silently
  stretched the whole conversation column to 2× panel width — every
  right-aligned element rendered off-panel, invisible, with no QML warning.
  Attachment chips are one per row for this reason. Debug trick: log
  `bubbleRow.width` per delegate; 1136 in a 560 panel = this bug.
- **Emoji have two sizes, and `emoji-text.ts` decides where they are.** Qt draws an emoji at the size of
  the words beside it, where it reads small, and it has no size per glyph. So a bubble asks `EmojiText.mjs`
  (built from `emoji-text.ts`; rebuild it after touching that file). `jumboEmoji` says a message is one to
  three emoji and NOTHING else: those are drawn at `fontEmojiJumbo` (three times `fontEmoji`: Messages
  triples the emoji's own inline size, not the words') with no bubble, as Messages does. The Rectangle
  stays, clear, because the tapback pill and the stickers hang on it.
  `emojiHtml` wraps every other message's emoji runs in a sized span (`fontEmoji`, 1.5 times the text; the
  emoji font is bitmaps and only changes every other pixel, so 16 and 17 px draw alike) and
  returns "" when there are none, so a message without emoji keeps the plain-text path. Three things to
  keep. It is the SECOND place untrusted text becomes markup (the first is `linkify` in thread.ts): text is
  escaped there and only the text of an already linkified message is touched, never a tag.
  `white-space:pre-wrap` is what keeps runs of spaces, which rich text otherwise collapses. And a character
  that is text by default (a copyright sign, an arrow, a bare heart) is an emoji only with U+FE0F, because
  the theme font draws the bare one itself. `scripts/test-emoji-size-ui.py` runs the shipping bubble.
  **The DRAFT is sized too, and that is a different mechanism.** An editable TextArea takes a size only as a
  format on a stretch of its document (`select()` then `cursorSelection.font`, Qt 6.7), so `sizeEdits` in
  `emoji-text.ts` says which stretches after each edit and `ComposerInput.qml` applies them. Everything
  Qt does here was measured in QtTest, and each rule exists because the obvious version was wrong:
  a size reaches a selection only when its LAST character lacks it, so old and new text are never set in one
  stretch; new text takes the size the CARET carries, which after Backspace is the size of what was deleted
  and after `text = …` is the size the last draft ended in (send a message ending in an emoji and the next
  one arrived large), so `emojiSized` never resets; the caret moves before `textChanged`, so the selection
  before an edit is recorded while the document still equals the text last sized (`noteSelection`); and
  setting a size fires `textChanged` with the text unchanged, which the handler must ignore or a paste
  holding an emoji reads as a keystroke and opens the `:name` matches. Each size is also a step in Qt's
  history that changes no text, so Ctrl+Z and redo are taken by `undoTyping`/`redoTyping`, which walk
  until the TEXT changes and never set a size while walking (a new step would drop everything there is
  to redo). An edit that cannot be placed from the selection sets every character (`sizeAll`). The fuzz
  in `emoji-text.test.ts` models those rules and is the thing to extend before changing any of them;
  `scripts/test-composer-emoji-ui.py` reads the sizes off the real field.

- **Both emoji pickers have one search field and one category box** (`EmojiSearchField.qml`, `EmojiCategory.qml`; Jon,
  2026-12-24). Their height follows the font. Every row of the category is Blip's own plain Text: the style's reads the `&`
  of "Food & Drink" as a shortcut key's mark and draws an underlined space. The list opens over its box and `room` keeps it
  inside the picker.

- **A tapback pill hangs off the corner; it never lies on the words** (Jon, 2026-12-16: "The reaction is too far
  right. It should sit more in the upper left corner and only overlap a little. It's even blocking some text").
  The pill was placed from its own far corner, 6 px out and 12 px up, which suited a pill of small text. When its
  emoji took `fontEmoji` the pill grew and those margins did not, so most of it lay inside the bubble, over the
  first word. `TapbackPill` is placed from the corner it sits on: it lies over what carries it by `overX` across and
  `overY` down, which leaves the corner of the words' box outside its round end. Four things to keep. A pill of many
  tapbacks grows away from the bubble, but no further than `reach`, because a bubble at its full width leaves a
  fifth of the row beside it; what is left lies along the bubble's top edge, and there `overY` is less than a
  bubble's top padding, so it stays above the words. The room a row leaves above itself is `root.pillRise`: the most
  any pill stands over what carries it (`rise`), read off a pill nobody sees (`pillMeter`), so the pill's place and
  the room come from one height, in all three rows that carry a pill (text bubble, link card, first attachment). The
  numbers live inside the component, because the harnesses cut the component out alone. And
  `scripts/test-emoji-size-ui.py` measures the shipping pill on the shipping bubble: over it by a corner's worth, the
  words' corner outside its outline, six tapbacks inside the row and above the first line.

- **Whose tapback is whose is a card beside the pill, and it never has the keyboard** (Jon, 2026-12-28; `TapbackPeople.qml`).
  Resting on a pill shows it, a click or `w` keeps it (`held`). The draft goes on being typed in under it, so a kept card
  takes Esc with a `Shortcut`, which comes before the draft's own Esc, the one that leaves the conversation. Six things to keep. The lines are in the
  pill's order: the third name is the third emoji. The bridge says who by NAME, so the photo is the one member of that name (171 of 174 in
  fifteen real groups, never two); anybody else gets initials (`tapbackPeople`, tapback-actions.ts). The pill's press is a MouseArea: under a TapHandler the
  picture it lies on opened too. Qt can say "entered" for the next pill, or for the card, before "left" for the last one, so what is open is
  decided by where the pointer IS (`under`, `over.hovered`) and never by which of the two came last. A second press on the pill is outside the card, which
  has closed itself by then (`justClosed`). And a reload destroys the pill: the card finds the new one by the message's guid (`pillOf`), a
  moment later (`settling`), because rows not laid out yet are all at 0. A harness moves the pointer onto a pill before it presses it.

- **Latency is startup, not work — measure before tuning.** Every bridge call
  pays a fixed tax while the SQL underneath is ~1 ms: ssh round trip 16 ms,
  `blip-dispatch` Python start ~25 ms, `imsg` Python start + module parse
  ~20 ms, sqlite connect (218 MB chat.db) 27 ms. That is why Blip feels
  subtly laggy rather than slow, and why "make the query faster" is almost
  always the wrong move. Two measured examples: replacing `cmd_chats`'
  300-query N+1 with a single window function made it SLOWER (70 ms → 107 ms)
  — the per-chat lookups are indexed; and in `cmd_chats` name resolution
  costs ~104 ms, of which 46 ms is 60,112 `_same_number` calls, because a
  handle that misses the exact last-ten key falls back to a linear scan of
  every contact. Profile on the Mac with `cProfile` + `runpy` before changing
  anything (see the war-room note on wheel scrolling for the same lesson).
  **Except where it WAS work, and that was found only by measuring (2026-11-10).** On a 530 MB chat.db
  (282,650 messages) every poll paid 0.6 s for `read-state`, a window function over every inbound message
  ever received, and every deep poll (window or panel open: all of them) paid ~1 s for `chats`, ~300
  per-conversation lookups ordered by an expression, so a shallow collector run took 0.77 s and a deep one
  2.1 s. The fix is the INDEXES Apple ships, not caching: `message_idx_is_read` finds the 24 unread rows of
  144,621 in 1 ms, and `chat_message_join (chat_id, message_date, message_id)` walks a chat newest-first and
  stops at the first row that qualifies. `read_state()` is the indexed answer; `read_state_scan()` is the old
  whole-table one, kept as the fallback AND as the oracle `test_read_sync.py` fuzzes it against. Any change to
  what counts as unread is made in the scan's contract first, then proven equal on a real database
  (`read_state(con) == sorted(read_state_scan(con))`). Two traps found on the way: SQLite scans the table for
  `is_read IS NOT 1` and for any OR of `is_read` tests (55 ms) where each branch UNIONed is an index search
  (0.8 ms), and `ORDER BY <expression>` defeats an index that `ORDER BY <column>` uses.
  **Same lesson, third place (2026-11-10): the reaction scan in `enrich()`.** A conversation load read every
  reaction in chat.db (28,413 of 282,650 rows, a full scan, 93 ms of a 100 ms load once the cluster map and contact index
  are cached on the serve channel). It now reads from the window's oldest message minus 90 days (`TAPBACK_SKEW_NS`),
  2 ms through Apple's `message_idx_date`; `skew_ns=None` is the old query, the fallback and the test oracle
  (`test_tapback_window.py`). The margin is real data, not caution: 3 of 28,305 reactions are stamped BEFORE their
  target, the worst by 0.83 days, so "reactions come later" is false and a bound without margin drops real ones.
  Two traps: an `ORDER BY` in the SQL makes the planner prefer the full scan again (sort in Python, and let the plan
  test guard it), and the date index returns date order, which reorders the reactions on a message unless the rows are
  sorted by ROWID as the old scan returned them. Do not "optimise" this to probe `associated_message_guid` by guid
  shape: `_strip_assoc` is deliberately lenient and a macOS update that changes the shape would lose reactions silently.
  **What is left, measured through the live channel on the 530 MB gateway (2026-11-10):** `chats 400` 421 ms (an exact
  `COUNT` per chat over 3,358 chats; the `messages` field is part of the vendored claude-on-mac JSON and no Blip code reads
  it, but leave it alone unless a client needs the speed), `groups` 94 ms and 602 KB, `recent 500` 48 ms, `read-state`
  40 ms, `session` 16 ms; a warm shallow collector run 0.17 s, a deep one 0.8 to 1.0 s, `thread.ts` 0.14 s end to end.
  Do not chase `chats`: with `watch=true` the poll timer is 60 s and a deep run happens once per push while a surface is
  open, not once a second.

- **The persistent channel is an ACCELERATOR; the one-shot path is the
  contract.** `blip-bridged` (Linux, started by the LEADER BarWidget) holds
  two `imsg serve` channels open over ssh, so a query costs the query instead
  of ~90 ms of startup. The dedicated key still runs a bare `imsg serve`
  (dispatch's forced-command gate is unchanged), and it does so on its OWN
  connection — `ControlMaster=no -o ControlPath=none`, spelled out because
  blip-setup puts `ControlMaster auto` and a ControlPath in the Host block of
  `~/.ssh/config`, so an option left out means a mux, not no mux.
  **A channel is never a mux client.** With `ControlPersist` ssh forks a mux
  master and re-parents IT to init the moment the channel starts, so the pid
  the daemon tracks is only a client of it; killing that pid closes nothing on
  the Mac, because the mux holds the channel open and holds the inherited
  stdin fd — so `imsg serve` never sees even the EOF it would exit on, and its
  sshd-session lives forever. Every deadline kill and every 15-minute idle
  exit leaked one set (2026-11-29: 42 over 26 h, until launchd refused to
  spawn sshd and the gateway rejected ssh from every host). So `kill()` closes
  stdin first — `serve` exits on EOF, and the connection goes with it — then
  SIGTERM, then SIGKILL, and the pid it signals is the connection's owner.
  `test_bridged.py` pins the flags, the EOF-first order, and that the daemon
  exits when the process that started it is gone: a shell reload otherwise
  leaves it answering on the socket with stale code, holding channels the next
  daemon cannot claim. When the key is absent, `python`/`remote_bin` are
  interpolated into the remote command only after the shim's path allowlist
  accepts them. There is still no `ssh -n` preflight on this path either (a
  probe without `-n` would eat stdin; a probe at all would pay the toll this
  channel exists to avoid).
  `bridgeRun()` in collector.ts routes through it and
  falls back to the one-shot shim (`bridgeFor(chat, "imsg")`, so `bin_dir=`
  and source routing hold; a conversation another source owns never rides the
  channel) on ANY fault — no socket, no socat, a dead daemon, a frame that
  will not parse, a short body, or the daemon's own `{"fallback":true}` frame
  (busy, a deadline, a dead channel, a refused bridge.conf). Five rules:
  (1) A caller that passes its own `runner` NEVER touches the socket. That is
  what keeps the suite honest — every existing test injects a runner and
  asserts on real argv.
  (2) `serve` answers read-only queries only (`SERVE_ALLOWED`). `attachment`
  and `avatar` stream binary and would park the channel behind a 100 MB photo;
  `watch` blocks forever; `serve` would recurse. Those stay one-shot.
  (3) A request carries `stdin` separately, so message text still never rides
  argv. Framing is `{"status","len"}\n` + exactly len BYTES — length-counted,
  not escaped, or a 122 KB payload gets re-encoded into a JSON string.
  (4) The socket is trusted only when provably ours: `$XDG_RUNTIME_DIR/blip`
  (or `/tmp/blip-<uid>/blip`, a name anyone can take first) must be real
  directories owned by this uid with no group/other bits, and the socket a
  socket owned by this uid, mode 600. `trustedBridgeSocket()` checks it with
  lstat before every connect, the daemon refuses to start otherwise and
  answers only peers with its uid (SO_PEERCRED). `existsSync` is not a check.
  (5) Every wait on the Mac has a deadline (spawn handshake, write, the whole
  reply; 12 s): a silent half-open peer costs one deadline, then that ssh
  child is killed and reaped and the slot is free. At most 4 clients queue;
  the rest get a fallback frame at once. The daemon prepends the shim's
  `--hide-spam`/`--hide-unknown`, reading bridge.conf per request as the shim
  does — `test_bridged.py` runs the real shim against a fake ssh and compares.
  Channels are POOLED (2): Blip refreshes the list and reloads the open
  conversation in parallel on every ping, and one channel would queue the
  reload behind a 259 ms `chats` call. Do not pass `encoding: "buffer"` to
  Bun's `spawnSync` — it throws `ERR_UNKNOWN_ENCODING`, the catch swallows it,
  and the fast path silently never runs (cost us a whole debugging round).
  **"Offline" in a test means clearing HOME *and* XDG_RUNTIME_DIR**, or the
  socket answers underneath the test.

- **A name lookup that misses must not scan the address book.** `_same_number`
  only matches when one national number is a SUFFIX of the other with a floor
  of seven digits, so the last seven digits ALWAYS agree — which is what makes
  `_PHONE_SUFFIX` (last-seven → cards) sound. Before it, every handle without
  an exact last-ten key scanned all 442 cards: 298 conversations cost 60,112
  `_same_number` calls, 46 ms of a 292 ms `chats`. Verified identical against
  the full scan over all 750 distinct handles in a real chat.db — zero
  mismatches — and that check is the one to repeat if this is ever touched,
  because the matching rules have been got wrong twice before.
  **Caches invalidate on what they DERIVE from, never on chat.db's mtime**,
  which changes on every message and would cache nothing during exactly the
  busy minute that matters: group clusters key on a fingerprint of the chat
  rows (identity, style, group_id, name), the membership joins, the newest
  message ROWID and Recently Deleted (a new message can move the canonical
  alias); pins on the pinning plist; and the Contacts index on every address
  book, Accounts4.sqlite and the global preferences, each SQLite file WITH its
  -wal (a commit sits there until a checkpoint). The last one exists because
  the serve channel outlives an edit in Contacts.app, where a one-shot run
  always rebuilt.

## Working on it

**Two remotes, both pushed by hand.** Every commit and tag goes to `origin` (GitHub) AND `forgejo` (the backup) in the
same sitting, then `git ls-remote` on both must agree. No mirror syncs them: a forced push mirror erased a merge made on
GitHub (#171, removed 2026-11-25). A pull request merged with GitHub's button is fetched and pushed to `forgejo`.

```
bun test                                   # 860+ tests, ~30 s (read-sync.test.ts is 25 s of it: 16 sequences x 6 collector spawns)
bun collector.ts --deep | jq .unread       # live against the Mac
bun thread.ts <chat-id> 40 | jq .bubbles   # one conversation
cp -r *.qml *.ts *.mjs otp-desktop.py notify-preview.py manifest.json icons ~/.config/omarchy/plugins/nixfred.blip/
# NEVER leave a backup copy INSIDE ~/.config/omarchy/plugins/ (nixfred.blip.bak-*): it carries the
# same manifest id, PluginRegistry scans `plugins/*` in glob order and the LAST id wins, so the
# backup silently replaces the live plugin. A .bak-113 dir ran on gus and vic from 23 to 25 Sep
# while three deploys reported success; `status` still lacked a field the new file printed.
# Back up to ~/.local/state/omarchy/plugin-backups/ instead, and after a deploy verify a field
# the new code emits (e.g. `status` → scroll_gain=), not just "healthy=true".
omarchy-restart-shell                      # ALWAYS restart (hot-reload leaves IPC on a zombie)
# The plugin files are only HALF of a deploy. The Linux shims and the channel daemon live in ~/bin and are
# installed by scripts/blip-setup, so a plugin-only copy leaves them at whatever was last set up. On 2026-11-12
# gus's were from 12 Oct and vic's from 4 Oct (no IdentityAgent=none, and on vic no argument quoting). After a
# change under bridge/linux/, on EVERY host: install -m 0755 bridge/linux/blip-shim ~/bin/{imsg,imsg-send,imsg-read,
# imsg-react,imsg-reply,imsg-unsend,imsg-edit,imsg-delete,imsg-download,contacts,contact-save} and bridge/linux/blip-bridged ~/bin/, then restart the shell once. A shell
# restart can ORPHAN the old blip-bridged (parent systemd, same socket, old code); it now notices on the next request
# it accepts — and within 30 s of losing its parent when idle — and exits with its Mac channels, but the fast way is still
# to find it with
# `ps -eo pid,ppid,args | awk '$2=="python3" && $3 ~ /blip-bridged$/'` (its name is python3, so pgrep -x finds
# nothing) and SIGTERM that pid; the widget starts the new one when its 30 s `bridgeRestart` timer fires (measured 26 to 30 s;
# its parent must be quickshell). A change to blip-bridged ALONE needs no shell restart: install it beside and `mv` it over, then
# SIGTERM the daemon. To test the orphan path live without touching the production daemon, run a second copy under a wrapper that
# exits, with its own XDG_RUNTIME_DIR (a fresh 0700 dir), and ask its socket {"argv":["session"]} (read-only, allowed on the Mac,
# no message text).
# Verify with sha256sum against `git show origin/main:bridge/linux/<file>`, not with "healthy=true".
# MANDATORY after every deploy — a QML syntax error kills BOTH surfaces silently (2.1.4 shipped one):
qs log /run/user/1000/quickshell/by-id/$(basename $(readlink /run/user/1000/quickshell/by-pid/$(pgrep -x quickshell)))/log.qslog -t 400 | grep -iE 'nixfred.blip.*(error|warn|unavailable|token)'
qs -p /usr/share/omarchy/shell ipc call nixfred.blip open   # and LOOK at it (grim)
qs -p /usr/share/omarchy/shell ipc call nixfred.blip status
qs -p /usr/share/omarchy/shell ipc call nixfred.blip goto 15550100001   # bare digits: qs rejects a leading "+"
```

IPC function names must not collide with `qs ipc` subcommands (`show` did).

## Verifying UI changes

Screenshot it: `grim -g "1300,40 620x860" out.png` with the panel open, then
look at the image. QML has no unit tests; every layout bug so far was found
that way, not by reading code.

Never inject keystrokes (`wtype`) unless the panel is confirmed open — they go
to whatever has focus otherwise.

## Things that are not possible

- ~~Tapbacks, edits, typing indicators out — needs SIP-off code injection.~~
  **Half wrong; do not quote this as settled** (2026-09-07). macOS 26 Messages
  has real MENU ITEMS for three of them — `Edit ▸ Tapback Message…`,
  `Edit ▸ Reply to Message…`, `Edit ▸ Edit Last Message…`, plus `Send Later…`
  — enumerated over System Events on the gateway Mac. A menu item is
  scriptable, which is exactly how `imsg-read` overturned the old "marking
  read is impossible" note. Typing indicators have no menu item and stay out.
  What is NOT yet proved, and what anyone picking this up must establish
  first: all four read `enabled=false` from the background, which per the
  read-push note is evidence of NOTHING (AppKit validates menus against the
  ACTIVE app's responder chain) — so feasibility has to be tested with
  Messages frontmost. Then the real obstacles: the item acts on the SELECTED
  message, and selecting an arbitrary bubble from Linux is the unsolved part;
  the "…" suggests a picker that needs further navigation for the emoji;
  Messages must come forward, so it steals focus the way `--chat` read-push
  does; and a GROUP still cannot be addressed at all (next bullet).
  #69 is the live discussion: a working Accessibility-on-balloons patch
  (SIP on, the same grant `imsg-read` already holds) is reported there.
  Nothing from that issue is in-tree; do not treat the menu-item note
  above as a claim that outbound tapbacks ship.
- Outbound typing indicators. Undo Send is opt-in
  (`unsend=on`): `imsg-unsend` presses Messages' bubble action (`Undo Send`,
  measured on macOS 27.0.1) and checks `chat.db`. Incoming typing indicators
  are opt-in (`typing=on`): `imsg-typing` combines an unprivileged `log stream`
  trigger (imagent/Messages typing lifecycle events) with a read-only background
  Native AX snapshot of `ConversationList` and `TranscriptCollectionView` (no
  focus steal, no SIP change, covers pinned tiles + top visible sidebar rows +
  selected transcript).

## Things that ARE possible (verified)

- **Marking read ON THE MAC** (2026-09-03, macOS 26.6). The old note said this
  was impossible because `open imessage://<handle>` does not flip `is_read` —
  true, and still true. But Messages has a **Conversation ▸ Mark All as Read**
  menu item, and a menu item is scriptable through System Events. Proved by
  round trip: `is_read` 1 → "Mark as Unread" → 0 → "Mark All as Read" → 1.
  `bridge/mac/imsg-read` does it; the collector calls it after the local marks
  are committed. Never write `is_read` into chat.db directly — going through
  Messages is what makes the change reach the iPhone.
  - `--all` does NOT steal focus: no window raised, no selection changed,
    frontmost app unchanged (measured). `--chat` MUST open the conversation,
    which pulls Messages forward — that is why `push_read` defaults to `all`.
  - **The menu is DORMANT while Messages is in the background** (2026-09-04).
    With a real unread and the Dock badge at 1, EVERY Conversation-menu item
    read `enabled=false` through System Events, even with the menu forced
    open — AppKit validates menus against the responder chain of the ACTIVE
    app. `imsg-read` used to read "disabled" as "nothing unread" and exit 0,
    so every push was a silent no-op unless you happened to be using
    Messages. Now it counts what Messages itself calls unread in chat.db
    (trailing inbound unread rows, including reactions but excluding announcements; an
    explicit unread may sit below `last_read_message_timestamp`) before and
    after; when the menu is dormant it activates Messages for 0.7 s, clicks,
    hands focus straight back, and exits 75 with a reason unless the final
    count is zero. Partial progress or an unreadable database is not success. The collector records every push in
    `~/.local/state/blip/push-read.log` (exit code + status line, no content).
    A disabled menu item is NOT evidence of anything; chat.db is the referee.
  - **A LOCKED screen hides every window from System Events** (2026-10-06).
    Logged in, awake, Messages running — and `count windows` is 0, so every
    `--chat` push failed with "no accessible window" from 25 minutes after
    the owner last touched the Mac (20-min screen saver + 5-min lock, the
    defaults) until the next unlock, and the message sent him to "log in and
    open Messages", where Messages was open and fine. `imsg-read` now asks
    `ioreg` (`IOConsoleUsers[].CGSSessionScreenIsLocked`, no TCC) whenever
    System Events fails or finds no window, and names the lock instead. The
    cure is on the Mac, not in Blip: screen saver Never (README, "Keeping the
    Mac awake"). `--chat` is the only path that needs a window; polling never did.
  - With `push_read=all` a per-thread read pushes NOTHING by design — only
    mark-all does. Conversations read in Blip stay unread on the phone until
    the next mark-all. Documented trade-off, not a bug.
  - Needs **Accessibility** for `/usr/libexec/sshd-keygen-wrapper`, on top of
    the Full Disk Access it already has. Optional AND opt-in: `blip-check`
    reports it as a ➖ rather than failing, and does not probe it at all unless
    you pass `--markread`. The probe talks to System Events, which pops a
    SECOND Automation prompt, and a grant nobody asked for could not be
    switched back off in System Settings on macOS 26.6.2 (#36). Never fire a
    consent prompt the user did not ask for.
  - The menu item is disabled when nothing is unread, and the per-conversation
    item is NAMED for what it will do ("Mark as Read" only appears while the
    chat is unread) — treat an absent item as success, not an error.

- **Mark as Known** (2026-12-30, macOS 27.3.1; `imsg-read --known`). It is in no menu and no sidebar row: it is a button
  under the messages of a conversation in Unknown Senders, in the transcript itself (transcript, group, group, button).
  Pressed, it asks nothing, and `chat.is_filtered` went 1 to 0 in 0.4 s. Three things to keep. A message is drawn in the
  same transcript and can say anything, so `UNDER_JS` takes only a button in exactly that place, and none when there are
  two. It is pressed once, with the selection asked right before; `chat_known`, over the whole cluster, is the referee.
  And there is no way back, so nothing marks anybody known by itself. In Blip it leaves the list at once
  (`markedKnown`), and the run that told the Mac decides: a refusal puts it back.
  Measured on short codes only, not on a person, a group or macOS 26.
- **Not Spam** (2026-12-30, macOS 27.3.1; `imsg-read --not-spam`). The same button for a conversation in Spam, but no link
  selects one, so View > Spam is opened (that menu works only with Messages in front) and the row is pressed. Six things to
  keep. It opens a sheet with `Move to Messages`, `Move and Report` and `Cancel`: only the first is ever pressed, because the
  second sends the conversation to Apple, and a sheet with any other button is cancelled. A row has no identifier: its label
  begins with who it is and goes on with the sender's own words, so `label_is` reads the beginning only, and not exactly
  one row is a refusal. Messages records a row there as `junk-<chat guid>`, and nothing is pressed under the messages until
  that names the conversation. A row built just past the edge of the list takes a press and does nothing, so it is brought
  into view first (`AXScrollToVisible`). Opening a list opens a conversation in it, which reads it: one that was unread is
  marked unread again while it is still open. And Messages is put back on the list and the conversation it was on.
  In Blip it is `markedKnown` as well. 9.6 s for one RCS business sender, `is_filtered` 2 to 0; not measured on a group.
- **Pin, Hide Alerts and Mark as Unread on a GROUP** (2026-12-16, macOS 27.2.1).
  The old note said these were impossible because "those menu items address a
  handle". They address the SELECTED conversation, and
  `imessage:open?groupid=<id>` selects a group: the link a group read already
  used. Measured on an iMessage group (32 hex) and an RCS group
  (`chat<digits>`), each read back from Messages' own records and then put
  back: Pin and Unpin through the sidebar action (a row far down the list is
  paged to, as for a DM), Hide Alerts both ways, Mark as Unread and Mark as
  Read. With eight pinned, the ninth pin landed and the tenth was refused with
  Messages' own alert, which `pin_refusal()` quoted and dismissed.
  Nothing refuses a group any more, in any of the three places that did: the
  view (`macAddressable`), the collector (`canPushChat`, the one rule for what
  the Mac can select; `ui.test.ts` holds the view's pattern to it) and
  `imsg-read`. Four things to keep. The id in every command is the group's own,
  never the last speaker's handle (the first invariant); `read-sync.test.ts`
  and the menu harness check that the speaker reaches nothing. A conversation
  that is neither a person nor a group (a sender that is a name) has no link
  that selects it and keeps the three rows off, dimmed. Block is a person's:
  `conversationAct` and `imsg-read --block` refuse a group. And a group's mute
  is listed under its `group_id` (the mute invariant above), so a change to how
  the list is read is tested on a group as well as a DM.
  Not measured: macOS 26, where Pin and Unpin are Conversation-menu items and
  the mute is `ignoreAlertsFlag`. The code path is the DM's.

- **Naming a group** (2026-12-21, macOS 27.3): Conversation > Show Details, the panel's Edit button, `Edit Name & Photo`,
  and a sheet with ONE text field, Cancel and Done. Setting the field's AXValue leaves Done disabled: Messages counts
  only typing as a change, so `imsg-read --rename` sets one letter too many and sends Messages one real Backspace. That Backspace needs its flags
  cleared: made after a menu action it can carry Command, and then it empties the field (a real group, 2026-12-23: the
  tool refused, as it should). And with something typed, Cancel is answered by an alert: `cancel` presses Discard
  Changes too, or the alert stays up and blocks every later action in Messages. Done
  is pressed only while the field holds exactly the name and the group is still the selected conversation; any other end
  cancels the sheet, and `chat.display_name` is the referee. iMessage groups only: an RCS group's Edit menu has the
  background and nothing else, so the menu row is dimmed there. The name rides stdin on both machines and is in no log.
  A person's name belongs to Contacts and is never touched.

## Things that ARE possible (verified 2026-08-31)

- **Attachments out.** `send POSIX file` works on Sequoia IF the file is staged
  in `~/Pictures/` — from anywhere else Messages fails silently (`error=25`,
  "Not Delivered"). Verified delivered for PNG and PDF. See ROADMAP.md.

Local text-send failures retain their optimistic bubble and a bounded reason
in memory, including across thread reloads. `send-state.ts` builds the QML
module `SendState.mjs`; regenerate it with the command in its header (`bin-dir.ts` → `BinDir.mjs`
works the same way). Local
send IDs distinguish same-second sends. A reload started before a local send
or failure is discarded and retried, so it cannot erase the new state. Failed
local bubbles remain provisional and never advance read marks.
The composer keeps arrow/Home/End keys for native text editing. PageUp, from any caret, and Up at position 0
take the keyboard to the messages (Jon, 2026-12-22): `historyKeys` has the focus then, not the draft, so
plain letters act (`j` `k` walk, `r` opens the menu with the tapbacks, `t` replies, as in Slack) and the draft keeps its caret for the
Enter or Esc that comes back. Its keys are `historyKey()` and nowhere else;
the menu's letters (`letter` on a `MessageRow`) are the same ones without Ctrl, and never act on a held key. Four things to keep. A selected
bubble and a focused draft never coexist (the draft taking the keyboard clears the selection), and a bubble
that goes in a reload hands the keyboard back (`settleHistoryKeys`). `j` and a HELD Down stop at the newest:
the step after it is the draft, where the next `j` would be typed. A held Up does not leave the draft. And a held
Enter never sends, or the Enter that leaves the messages would. `ComposerInput.qml` exposes the editable accessibility
field and draws spelling ranges supplied by `spellcheck.ts`. Draft text stays
on bounded stdin, never argv or disk; the helper emits only UTF-16 ranges.

The draft's right-click menu is Blip's own (Jon, 2026-12-16: the one that came up was white, and offered
nothing for a misspelled word). `ComposerMenu.qml` is a third menu beside `messageMenu` and `contactMenu`,
given the same palette in BlipView, and `ComposerInput.requestMenu` says what it is about: a right-click
(a `TapHandler`) or the Menu key at the caret. Seven things to keep. The white menu was Qt's: from 6.9 the
style gives every TextArea a `ContextMenu.menu`, but only makes it when it is first asked for, so setting
null before that does nothing and the menu is made afterwards all the same. `Component.onCompleted` reads
it, then takes it away, through `input.ContextMenu` in script so the file still loads on a Qt without the
type. On a misspelled word (one of `misspelled`, and only when the click is ON the text: `positionAt`
answers for empty space too) the word is selected and `spellcheck.ts --suggest` is asked about it BEFORE
the menu opens, 40 ms here, so every row is there from the first frame; with no answer in 400 ms the menu
opens without the word rather than saying "No suggestions" as a guess. The word must be exactly one token
of `words()`, rides stdin behind hunspell's `^`, and never argv. A click inside the selection keeps the
selection, because Cut and Copy are about it. Copy and Cut go through `copyText` (wl-copy) and Paste
through `startPaste`, the paths the keys take: Qt's clipboard does not reliably reach Wayland from the
popout, and a pasted picture is a draft file. The menu calls `forceLayout()` in `onAboutToShow`: a ListView
lays out once a frame, so without it the menu took its place at the height it had last time and then grew
by the new rows, off the bottom of the panel the draft sits at the bottom of. The menu opens clear of
the line that was clicked, under it when there is room and over it otherwise, which for a draft at the
bottom of the panel is nearly always: left to Qt it is slid up until it fits, onto the word it is about.
The view needs the menu's height for that before it opens, and `settledHeight()` adds it up from the rows,
because a closed menu's list cannot say (it lays out the rows in view and guesses at the rest). That is
also why a row that comes and goes takes its height from its own `wanted`, never from `visible`: every row
of a closed menu reads `visible` false, so a height bound to it is 0 until the menu is on screen. And
`composerMenu.visible` is part of `editorActive`, so the key catcher leaves the menu its arrows and Esc; a
harness that cuts `editorActive` needs a stand-in for it. A row that is shown but not offered (Cut and Copy with
nothing selected, "No suggestions") is dimmed by its own `opacity: enabled ? 1 : 0.4`: the palette's text colour
is the disabled rows' too, so the style does not grey them. `scripts/test-composer-menu-ui.py` right-clicks
the shipping field and reads the shipping menu, down to where it opens and the colour of a pixel.

`:name:` emoji in the draft (docs/emoji-picker.md): `emoji-shortcodes.ts` is the whole policy
(what is a name, its matches, what the closing colon replaces) and is bundled into
`EmojiPicker.mjs` through `emoji-picker.ts`; rebuild that module after touching either.
`ComposerInput.shortcode` is the name at the caret, and the ONE emoji popup shows its matches
with `suggesting` set. The colon alone is a name too, the empty one, and offers every emoji
(`everyShortcode`: the ones used lately, then the catalogue, the same array back for the same
order so a caret blink does not hand the grid four thousand new rows); the first cell is
selected, so Enter takes it, and Esc or the next key that is no name leaves the colon as typed.
That list opens only when `colonAsksForEmoji` says the key just typed asked: the colon itself, or
Backspace on the one letter after it. Not the caret walking past a colon, and not `:)` deleted
back to one. The reason it needs the text before AND after: Qt moves the caret before it updates
`text`, so `onCursorPositionChanged` sees the new caret in the OLD text (measured in QtTest) and
cannot tell a typed colon from one that was there. While the list is up, the DRAFT keeps the keyboard: the popup has `focus: false`,
its cells are `Qt.NoFocus`, and the draft hands the picker first refusal on its keys with
`Keys.forwardTo` (which runs ahead of `Keys.onEscapePressed` and `Keys.onPressed`, so neither is
edited). Three things that are easy to undo by accident: the popup's `onClosed` hands the
keyboard back ONLY for the full picker (forcing focus after the matches close re-entered
`emojiSuggestWanted` when the window lost the keyboard: a binding loop and no popup, found only
in a real compositor, never in QtTest); text that arrives whole (restored draft, paste) and a
draft the keyboard has just returned to offer nothing until a key is typed, so a list never
sits under Enter unasked; and only the closing-colon KEYSTROKE converts, by comparing the text
before and after, so undo and paste keep their colons.

The emoji used lately lead every list (Jon, 2026-12-07): `frequentEmoji` gives the 21 most
recently used (three rows of the picker's seven), the most used of those first, and
`composerEmoji` puts them ahead of the catalogue while `searchShortcodes` puts the matching ones
ahead of the other matches. It is ONE list for the composer's popup, the list a `:` opens and the
tapback picker. Seven things to keep. A use is a pick from the popup, a pick from the matches, a
closing colon (`ComposerInput.emojiTyped`) or a tapback GIVEN (`sendTapback`; taking one back is
not a use), never an emoji that was typed, pasted or restored: nothing reads the draft to count.
`recordEmojiUse` counts under the catalogue's spelling (`canonicalEmoji`), because the bridge and
an older client spell a heart differently and it is one heart. A name typed out exactly stays
first among the matches, so Enter still gives what was typed. A popup takes the order when it
OPENS (`emojiPopup.first`, `MessageMenu.reactionFirst`): bound live, the grid reshuffled under
the pointer as the pick that closed it was recorded. Under the six classic tapbacks the list
leaves those six out (`ReactionPicker.lead`): they are right above, and the same glyph picked from
the grid is a different reaction on the Mac (type 2006, not 2000 to 2005). That row under the
strip is reached by key as well as by click (Jon, 2026-12-09: Down from the strip skipped it for
the menu's rows): the picker's `cursor` is one number over both rows, the strip's seven and then
the row's cells, and `stepTapbackRow` says where Down and Up go or `null` when the key is not the
picker's, which is how the menu gets it (a key the picker does not accept). No marker (a menu
opened with the mouse) leaves Down the menu's, as before. In every emoji GRID (the tapback
picker's, the composer's, the list a `:` opens) Up and Down are one rule, `stepGrid` in
emoji-picker.ts: the cell above or below, the last cell where a short last row has none below, and
`GRID_ABOVE` / `GRID_BELOW` when the step leaves the grid, which the caller answers (the search
field above; in the tapback menu the menu's own rows below, by not accepting the key). A GridView's
own Up and Down stop at both of those, so the way into a grid was not a way out. Left and Right
stay the view's own. The way in is the way out everywhere: grid, search field, strip. The list lives on
BarWidget (`emojiRecents`, `setEmojiRecents`), because the panel and the window are rebuilt on
every show; `EmojiRecents.qml` runs one helper at a time and saves the whole list as it stands
when the helper is free, so quick picks cannot write out of order. And the list STARTS from the
Mac: once the bridge answers and once a day after, the `history` helper counts the owner's own
emoji and tapbacks in the newest 3000 messages (0.2 s through the channel, about six weeks here,
2026-12-07) and answers with those in front of what the file holds (`withHistory`), so a machine
that was never used shows the same emoji as the phone. An answer that arrives after something was
used here is dropped and asked for again in a minute (`touched`), so the read can never undo a
pick; a Mac that does not answer is asked again in ten.

Read-sync UI regression: `python3 scripts/test-read-ui.py` executes the shipping
QML badge bindings and read/unread functions with synthetic data under QtTest.
`threadsJson` must remain bound to the CURRENT threads, including optimistic
edits; a poll-only cache allowed a 3-unread badge alongside only 2 unread rows.

Sticker Save also accepts the `-png-` transform: HEIC is a bounded PNG conversion, and HEICS is a single-frame still, not the original sequence.
