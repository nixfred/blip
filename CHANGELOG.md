# Changelog

## 3.13.0 - 2027-01-01 - Host-owned send queue, draft previews & filter, first-unread landing, Not spam, and bare long-number thread fix

Update the plugin and Mac helpers (`imsg`, `imsg-read`) together, then restart the shell.

- **Host-owned send queue (`#293`, `SendQueue.qml`, `BarWidget.qml`, `BlipView.qml`, `send-state.ts`)**: Moves text, file-batch, and new-group sends off the ephemeral view onto `SendQueue.qml` hosted on `BarWidget` so hiding or closing the app window never drops queued texts, remaining batch files, or new-group results. Keeps all payloads in memory and over stdin, never retries uncertain sends, reports background send failures via fixed-word notifications (without duplicating Messages failure rows), and adds `scripts/test-send-queue-ui.py` to CI.
- **Draft previews and Drafts filter (`#291`, `inbox.ts`, `Inbox.mjs`, `BarWidget.qml`, `BlipView.qml`)**: Displays accent **Draft:** previews on sidebar rows and compact **Draft** labels under pinned tiles from the shared in-memory `draftCache` (`Inbox.setDraft`), and adds **⋯ -> Drafts (N)** with a **Drafts ×** pill to filter the current folder without persisting draft text to disk or rebuilding the list on each keystroke.
- **Move a conversation out of Spam (`#289`, `bridge/mac/imsg-read --not-spam`, `BarWidget.qml`, `BlipView.qml`, `collector.ts`)**: Adds **Not spam** to the conversation menu for Spam threads. Navigates `View > Spam` on the Mac, matches the unique sender prefix, confirms `junk-<guid>` selection, presses **Not Spam**, clicks only **Move to Messages** (never reporting to Apple; cancels any unexpected sheet), verifies `chat.db`, and restores unread state and the previous Messages list with optimistic UI rollback on refusal.
- **Open conversations at the first unread message & reliable Load Earlier (`#290`, `bridge/mac/imsg`, `inbox.ts`, `Inbox.mjs`, `thread.ts`, `BlipView.qml`)**: Opens long unread conversations at a **New Messages** divider with a counted floating jump button (`↓ N new messages`) tracking opening unreads plus new arrivals; updates `imsg thread --chat` to fetch `n + 1` rows and flag `earlier: true` on the oldest returned row so **Load Earlier** appears even when tapbacks fold away.
- **Bare long-number conversation IDs & empty-load read guard (`#292`, `thread.ts`, `BarWidget.qml`, `BlipView.qml`)**: Passes conversation IDs verbatim to `thread.ts` (instead of prefixing 10+ digit bare IDs with `+`), and requires a rendered `seenTs` in `markRead()` and `activeReadChat()` so empty thread loads can never mark unread conversations read unseen.

## 3.12.0 - 2026-12-30 - Mark as known, Messages screening parity, redesigned Settings & menus, and per-button bar clicks

Update the plugin and Mac helpers (`imsg`, `imsg-read`) together, then restart the shell.

- **Mark as known (`#286`, `bridge/mac/imsg-read --known`, `BarWidget.qml`, `BlipView.qml`)**: Adds **Mark as known** to the conversation menu for selectable Unknown Senders conversations. Moves the thread to Messages optimistically in Blip (with rollback if refused) and presses Apple Messages' exact transcript **Mark as Known** button via Accessibility with pre-press selection checks and `chat.db` verification.
- **Follow Messages' own screening setting & Senders tab (`#287`, `bridge/mac/imsg`, `bridge/mac/imsg-read --screening`, `screening.ts`, `SettingsPanel.qml`)**: `imsg` reads `FilterMessageRequests` / `IncomingMessageAlertFiltration` (CoreFoundation first, plist fallback) so `chat.is_filtered = 1` conversations only move to Unknown Senders while Messages actually screens unknown senders. Adds a **Senders** tab in Settings with a single **Unknown senders** control (**Show** / **Separate** / **Hidden**; Show and Separate toggle Messages' own switch on the Mac), keeps 2FA security codes arriving even from Hidden senders via `recent --unknown-since 300`, refreshes immediately when `hide_unknown` or `hide_spam` changes, and moves Spam into the `⋯` menu.
- **Clearer Settings & menus, per-button bar clicks, and self-registering `sms:` links (`#288`, `SettingsPanel.qml`, `settings.ts`, `Settings.mjs`, `sms-handler.ts`, `BarWidget.qml`, `BlipView.qml`)**: Places labels left and controls right across every width (folding choices into a popup button below 440 px or >3 choices), previews each choice's description on hover/focus without layout shift, raises sheet max height to 640 px so tabs stay single-page and non-scrolling, adds independent `bar_right_click` and `bar_middle_click` settings (preserving `bar_clicks=menu` compatibility), adds `track_window` for package-tracking links, lets the **Open text-message links in Blip** switch register/unregister `blip-sms.desktop` directly (with a **Set up** prompt when another app owns `sms:`), standardizes sentence-case menu rows with icons, and fixes stale conversation menu state after Pin or Hide alerts.
- **Integration & hardening folded into 3.12.0**: Aligned `#286`'s conversation menu row to **Mark as known** (with matching QtTest updates) to satisfy `#288`'s menu-capitalization invariant while keeping Apple's `Mark as Known` AX button name on the Mac, normalized `sms_links` truthiness in `settings-store.ts` via `acceptSetting()` so `yes`/`true`/`1` stay in sync with `blip-sms.desktop`, and switched `bridge/mac/test_filtered.py` `says()` to atomic `.new` + `replace()` (matching `cfprefsd`) to avoid tmpfs inode-reuse flakes on Linux.

## 3.11.1 - 2026-12-29 - Notify about unknown senders with notify=all, and macOS VM gateway guide

Update the plugin and restart the shell (no Mac helper or shim changes).

- **Unknown Senders & allowlist notifications (`#285`, `collector.ts`)**: Moves folder gating into `selectToasts()` via `folderOf()` so `notify=all` ("Notify me about: Everyone") announces Unknown Senders again while keeping Spam quiet, and anyone explicitly allowed in `allowlist.json` (**Allow Blip Notifications**) is announced from any list unless silenced by **Stop Blip Notifications**, Hide Alerts, mute, or block. The bar badge still counts Messages only, 2FA codes still surface from all lists, and Spam/Unknown URLs stay excluded from arriving Share Link popups.
- **macOS VM gateway guide (`#284`, `docs/MACOS-VM.md`, `README.md`)**: Documents running Blip against a headless Tart macOS 15+ VM for Macs that must lock, covering VM creation, keeping the VM unlocked, `LaunchAgent` startup with `umask 077`, SSH `ProxyCommand` + `ControlMaster`, TCC/Accessibility grants, `icloud_attachments=on`, and security boundaries.

## 3.11.0 - 2026-12-29 - Voice message recording, shared-media photo grid & pagination, and Messages / Unknown Senders / Spam lists

Update the plugin and Mac `imsg` helper together, then restart the shell.

- **Record a voice message into the draft (`#281`, opt-in `voice_messages=on`)**: Adds a microphone button and `Ctrl+M` shortcut beside the composer (`VoiceRecorder.qml`, `voice-record.ts`, `icons/mic.svg`). Captures PCM in memory via `pw-record` and encodes an M4A draft (`0600` in `$XDG_RUNTIME_DIR/blip`, swept like pasted pictures) with `ffmpeg` only when kept; stopping with `Enter`, `Ctrl+M`, or ✓ stages a playable grey draft chip with its own send button and never auto-sends. Closing Blip stops and keeps the draft, switching chats or pressing `Esc` cancels without creating a file, muted mics warn after 2 seconds, and recordings cap at 10 minutes.
- **Paginated photo/video grid gallery (`#282`, `InboxPanel.qml`, `search.ts --page`)**: Turns the conversation gallery's **Photos** tab into a responsive grid of photos and videos (excluding stickers) with keyboard navigation, click-to-open media, and caption clicks to jump to message context; **Photos**, **Files**, and **Links** now paginate on scroll using timestamp cursors (`olderThan`) and fetch only visible thumbnails in bounded batches without requiring a Mac tool update.
- **Messages, Unknown Senders, and Spam lists (`#283`, `bridge/mac/imsg`, `collector.ts`, `inbox.ts`, `Inbox.mjs`, `BlipView.qml`, `BarWidget.qml`)**: Surfaces `chat.is_filtered` (`1` Unknown Senders, `2` Spam) as three lists with measured title-line chips that automatically overflow into the `⋯` menu at narrow widths and rail mode. The bar badge and desktop notifications count the Messages inbox while each list shows its own unread count, 2FA verification codes still surface from any list, and search spans all three; `hide_spam` and `hide_unknown` remain opt-in hard filters (with updated Settings hints) and older bridges without `filtered` stay a single list.
- **Review hardening folded into 3.11.0**: `BlipView.qml` `openThread()` now switches `folder` back to Messages when opening an inbox conversation from Search, Contacts, Forward, Pinned shortcuts, or IPC while viewing Unknown Senders or Spam; `forwardChoices()` excludes Spam and searches `allThreads`, `threadRecencyJson()` reads `allThreads`, `collector.ts` filters `selectIncomingLinks()` through `!inOtherFolder()` so Spam/Unknown URLs cannot trigger the arriving Share Link sheet, and `settings.ts` / `Settings.mjs` fold the `hide_spam` / `hide_unknown` wording into single-line labels so the **Notifications** tab stays on one non-scrolling page at 500x560 on Omarchy fonts.

## 3.10.0 - 2026-12-29 - Show who gave each tapback

Update the plugin and restart the shell (no Mac helper or shim changes).

- **See who reacted (`#280`, `TapbackPeople.qml`, `tapback-actions.ts`)**: Hover over a message's tapback pill to see a popover card listing each person's avatar (or initials when a group has duplicate names or departed members), name, and emoji in pill order. Click the pill, press `w` on a selected message, or choose **See who reacted** (`w`) in the message menu to keep the card open without stealing keyboard focus; `Esc`, `w`, or clicking elsewhere dismisses it. Works with `tapbacks=off` and needs no Mac bridge change or setting.

## 3.9.0 - 2026-12-27 - Offline voice message transcripts, Send as Text Message, and 1-hour late-delivery notifications

Update the plugin and Mac helpers (including new `as_text.py` and updated `imsg`, `imsg-send`, `install.sh`) together, then restart the shell.

- **Local offline voice message transcripts (`#277`, opt-in `transcripts=on`)**: Adds **Transcribe** under voice message waveforms (`transcribe.ts`, `Transcripts.qml`, `AudioMessage.qml`) using local Voxtype Whisper isolated inside `unshare --map-current-user --net` with a private `0600` config in `$XDG_RUNTIME_DIR/blip/voxtype.toml` and scrubbed environment variables. Audio travels over stdin and words return over stdout (memory-only on `BarWidget`, shared by popout and window, never touching disk or argv), one recording at a time, capped at 10 minutes, and offered only when `voxtype`, `ffmpeg`, `unshare`, and a Whisper model are installed.
- **Not Delivered Yet + Send as Text Message / Send as SMS (`#278`)**: Shows **Not Delivered Yet** after 3 minutes for undelivered 1:1 iMessage/RCS messages (skipping messages answered on the same service or RCS threads without receipts) and offers **Send as Text Message** / **Send as SMS** immediately in the message menu (`T`) or via `Shift+T` (`bridge/mac/as_text.py`, `imsg-send --as-text <guid> --yes`). Runs Messages' native bubble action on the Mac so pictures and device history stay one message, falling back to a plain AppleScript text resend only when locked or unavailable and there are no attachments; folds resent rows cleanly via `foldResent` and adds `as_text.py` to `TOOLSET` and `install.sh`.
- **1-hour late-delivery notifications & sticky failure toast fix (`#279`)**: Sends a single content-free **"Not delivered yet to ..."** notification per conversation for messages still awaiting delivery between 1 and 24 hours old (gated on `--late` after 5 continuous minutes of healthy polls so wake-from-sleep receipt catch-up never false-alarms, and never auto-texting); fixes `#274` so `notify_stay=on` keeps failed-send and refused-action notifications up until dismissed.
- **Review hardening folded into 3.9.0**: `Transcripts.qml` stops any in-flight transcription process and clears `job`/`lost` when `transcripts` is toggled off; `BarWidget.qml` requires `d.ok === true` in `notePoll()` so a TCC-stalled poll (`online=true, ok=false`) resets the 5-minute steady clock before `--late` fires.

## 3.8.1 - 2026-12-27 - Honest macOS TCC deadlock diagnosis, zero orphan watchers, and instant recovery

Update the plugin and Mac helpers (`imsg`, `imsg-typing`) together, then restart the shell.

- **Never misreport macOS TCC/sandboxd `chat.db` stalls as `"Mac unreachable"`**: `bridge/mac/imsg` now exits `75` (`EX_TEMPFAIL`) instead of `69` when `open_db()` or `cmd_watch()` times out on `chat.db`, and `collector.ts` + `thread.ts` handle both exit `75` and legacy exit `69` with `timed out opening/stating chat.db` stderr by keeping `online: true`, setting `healthy: false`, and showing the real diagnosis (*"Mac is awake, but chat.db timed out — check for an unanswered macOS permission prompt on the Mac"*) in the UI, tooltip, and Bridge health (`Sync error` / `Check permissions`).
- **No more orphaned `imsg-typing` or frozen `imsg watch` processes on the Mac**: `bridge/mac/imsg-typing` now opens `chat.db` through `imsg.open_db()` (inheriting the 10-second `os.open()` `ITIMER_REAL` guard instead of hanging forever inside `libsqlite3` `robust_open()`), and both `imsg watch` and `imsg-typing` exit immediately if their parent `sshd-session` exits (`ppid -> 1`); `imsg watch` also guards its `os.stat(chat.db)` tick with `ITIMER_REAL` so a mid-session macOS TCC wedge unwinds cleanly instead of freezing.
- **Instant Live stream recovery after outages (`BarWidget.qml`)**: When `collector` recovers to `online && ok`, Blip immediately resets `watchFails`/`typingFails` and wakes `watchProc` and `typingProc` out of exponential backoff (up to 4+ minutes) using `Qt.binding(...)` so **Updates** returns to **Live** in under a second.

## 3.8.0 - 2026-12-27 - Automatic SMS/RCS retry on iMessage refusal, sticky notifications, same-second arrivals, and bridge resilience

Update the plugin, Mac helpers (updated `imsg`, `imsg-send`, `imsg-react`, `imsg-reply`), and Linux `blip-shim` together, then restart the shell.

- **Automatic SMS/RCS fallback on error 22 (`#275`, `#276`)**: `collector.ts` now checks the newest telling iMessage (`reachedByImessage()`) so contacts who left iMessage stop alternating failed blue sends, drops the old `prefer_imessage` toggle (30-day `LEFT_AFTER_MS` fallback handles quiet departures), and updates `imsg-send` (when called without `--service`) to wait up to 8 s for Apple's verdict (skipped within an hour of a successful iMessage) and retry once as RCS or SMS only on error 22 (`is_sent=0`). Blip folds the refused + text pair into one `"Sent as Text Message"` bubble (`foldRefused`), shows `"Sending..."` via `imsg`'s new `sending` flag until settled, and waits 30 s before firing an error-22 failure toast.
- **Sticky desktop notifications (`#274`, opt-in `notify_stay=on`)**: Adds **Settings -> Notifications -> Keep them up until I act** (default off) using `omarchy-sticky` + `omarchy-exec-argv` (security codes stay non-sticky), and closes `shortcutSheet`, `settingsSheet`, and `inbox` when the popout hides.
- **Same-second notifications & code pairing (`#273`)**: Tracks `seenRow` (`chat.db` ROWID) in `state.json` via `arrivedSince()` (10-minute watermark clamp, time-only for self-thread) so messages arriving in the same second as a prior poll still trigger notifications, codes, links, and group lookups; pairs security codes and toasts by message key instead of `chat+ts`.
- **Reply thread scroll preservation (`#272`)**: Keeps conversation scroll place when opening or closing a reply view (`clearBubbleCursor()`), reparents the jump-to-bottom pill to `flick` using `newBelow`, and preserves quoted-message jump position across thread reloads.
- **RCS/SMS duplicate photo dedup & app card quotes (`#271`)**: Deduplicates photos echoed twice by Messages via `shown_files()` in `bridge/mac/imsg` (shared by `imsg-react` and `imsg-reply`) and extracts app card text via `message_text()` instead of `U+FFFD`.
- **Opt-in arriving Share Link popup & bridge hang resilience**: Makes the arriving-link Share Link auto-popup opt-in (`auto_share_links=on`, default off, under **Settings -> Messages -> Pop up Share Link for arriving links**; manual Share Link always works), traps `TERM`/`INT`/`HUP` + adds `ServerAliveInterval=10`/`ServerAliveCountMax=2` in `bridge/linux/blip-shim` so cancelled polls never orphan `ssh` processes on the Mac, and probes `os.open(DB_PATH)` under a 10 s `ITIMER_REAL` guard before `sqlite3.connect()` in `bridge/mac/imsg` (skipping DB open for `imsg session`).

## 3.7.0 - 2026-12-26 - Searchable GIF picker (KLIPY, GIPHY, Recent, and Local)

Update the plugin and restart the shell (no Mac helper or shim changes).

- **Searchable GIF picker (`GifPicker.qml`, `gif-search.ts`)**: Click **GIF** beside the emoji button or press `Ctrl+G` in a conversation to search and preview animated GIFs across **Online** (KLIPY v2 and GIPHY v1 via bring-your-own free API key, configured inline with one paste or via `KLIPY_API_KEY` / `GIPHY_API_KEY` / `~/.config/blip/gif.conf`), **Recent** (last 24 staged GIFs in `~/.local/state/blip/gif-recents.json`), and **Local** (`~/Pictures/GIFs` and `~/.local/share/blip/gifs`, searchable offline with zero API key).
- **Stage-first compose workflow & security hardening**: Picking a GIF stages it as an animated draft attachment (`addAttachment(path, label)`) so you can preview, add a caption, or cancel before pressing Enter. Queries, URLs, and API keys travel strictly over stdin JSON (never argv), keys are stored atomically `0600` and never echoed, every online API and CDN hop enforces HTTPS + `*.klipy.com` / `*.giphy.com` host allowlists + public-IP DNS pinning, and downloads verify `GIF87a`/`GIF89a` magic bytes with a 15 MB ceiling and automatic smaller-variant fallback into auto-GC'd `$XDG_RUNTIME_DIR/blip/draft-*.gif` (`0600`).

## 3.6.1 - 2026-12-26 - Reliable image opening and viewer always opens in front of Blip

Update the plugin and restart the shell (no Mac helper or shim changes).

- **Viewer and links always open in front of Blip**: `openInViewer()` and `openLink()` now close the bar popout (whose `WlrLayer.Overlay` sat above every app window) before handing off to `xdg-open`, and `openInViewer()` resolves the newly mapped or single-instance viewer window in Hyprland and dispatches both `hl.dsp.focus` and `hl.dsp.window.bring_to_top()` so `imv`/`omaview` never lands behind Blip under `focus_on_activate=false`.
- **Reliable image and link-card clicks**: `enqueueFetch()` no longer drops user clicks (`open`/`copy`/`save`/`video-play`) while an auto-fetch preview for the same attachment is in flight and promotes user clicks to the front of `fetchQueue`; inline image, file-chip, link-card, and Photos-gallery thumbnail `TapHandler`s use `TapHandler.ReleaseWithinBounds` so slight mouse movement never cancels a click; `keepInline` preserves the inline photo during `open`; `QuickLook.qml` sets `popupType: Popup.Item`, `z: 1000`, safe parent fallback, non-negative size clamping, and a larger clickable pill for `Open in viewer ↵`.

## 3.6.0 - 2026-12-26 - Fetch iCloud-offloaded attachments back to the Mac

Update the plugin, Mac helpers (including new `imsg-download` and updated `imsg`, `blip-dispatch`, `install.sh`), and Linux shims (`imsg-download` + refreshed `blip-shim`) together, then restart the shell.

- **iCloud attachment recovery (`#270`, opt-in `icloud_attachments=on`)**: When Messages in iCloud has evicted or not yet fetched an attachment on the Mac, Blip can now ask Messages to download it via native macOS Accessibility (`bridge/mac/imsg-download`, zero JXA/Automation prompts, dry-run unless `--yes`) and then display or open it cleanly (`AttachmentDownloads.qml`, `MissingFiles.mjs`, `missing-files.ts`). Off by default; enable in **Settings -> Messages -> Fetch attachments from iCloud**.
- **Review hardening folded into 3.6.0**: Stopped `AttachmentDownloads`'s late-stderr timer on finish/next and ordered watchdog teardown before `finish()` so a queued next download is never aborted by a stale timer; cleared queued jobs immediately when `icloud_attachments` is toggled off; guarded `imsg-download` against `None` AX teardown in `calm()`, enforced `imsg._in_message_store()` and `rx.BUBBLE` parity, scoped AX traversal to Messages' `SceneWindow`, guarded empty transfer names, and re-checked `app.in_use()` right before pressing.

## 3.5.1 - 2026-12-25 - Quoted link replies show the site's icon

Update the plugin and restart the shell (no Mac helper or shim changes).

- **Quoted page icons (`#269`)**: `autoFetchImages()` now fetches a link card's `icon_id` when a reply in the open conversation quotes that page (in addition to posts on X), so reply quotations show the site's icon instead of a cropped preview image.

## 3.5.0 - 2026-12-25 - Inline video, Messages-style link cards & replies, forward, delete, group edit/unsend, and live bridge-tool checks

Update the plugin, Mac helpers (including new `imsg-delete` and updated `imsg`, `imsg-read`, `imsg-react`, `imsg-reply`, `imsg-edit`, `imsg-unsend`, `blip-dispatch`, `install.sh`), and Linux shims (`imsg-delete` + refreshed `blip-shim`) together, then restart the shell.

- **Inline video playback & first-frame posters (`#262`)**: Shows a video's first frame via Mac Quick Look (`imsg attachment --poster`, clamped dimensions) and plays H.264/HEVC MP4/MOV clips right inside the bubble (`VideoSurface.qml`, `VideoControls.qml`, `video-playback.ts`) with full media cleanup on thread switch or close.
- **Delete messages, group Edit & Undo Send, and optimistic ActionQueue (`#268`)**: Opt-in `delete=on` (`imsg-delete`, confirmation sheet `DeleteMessage.qml`, System Events consent & selection guards, self-thread echo cleanup), group support for Edit (`edit=on`) and Undo Send (`unsend=on`), and `ActionQueue.qml` / `MessageQueue.mjs` showing pending tapbacks, edits, unsends, and deletes immediately while serializing Mac actions cleanly.
- **Replies to links & groups, message forwarding, and full menu hotkeys (`#266`)**: Messages-style inline reply threading (`ReplyFocus.qml`, thread connectors, reply counts, bidirectional same-minute ambiguity refusal), **Forward** staging text and attachments safely into the chosen conversation's compose box (never auto-sending), and a unique keyboard shortcut for every message menu row.
- **Messages-style link cards (`#265`)**: Samples card artwork tints (`CardColor.mjs`, `CardTints.qml`) and renders Apple/Mac link cards with matching proportions and rounded author badges (`icon_id`).
- **Mac bridge toolset digest & two-step updater (`#263`)**: Bridge health compares a SHA-256 digest of all installed Mac tools against the shipped set (`bridge-tools.ts`) and offers a two-step **Update** flow (click -> floating terminal Enter confirmation via `scripts/blip-setup --update`).
- **RCS business senders & UI polish (`#261`, `#264`, `#267`)**: `imsg-read` opens `@rbm.goog` RCS business senders via `groupid=`, emoji pickers show full category names with roomy search/category fields (`EmojiCategory.qml`, `EmojiSearchField.qml`), and the composer sizes itself like Messages.

## 3.4.1 - 2026-12-24 - New group notifications carry group name and avatars on first arrival

Update the plugin and restart the shell (no Mac helper or shim changes).

- **New group metadata on background polls (`#260`)**: When a message arrives in a group created while Blip was closed, a background poll now fetches the group list once (`newGroupWrote()` in `collector.ts`) so the very first desktop notification carries the group's name and participant avatars instead of a placeholder silhouette.

## 3.4.0 - 2026-12-24 - Mac link cards, link cards on send, and opt-in notification previews

Update the plugin (including `notify-preview.py`), Mac helpers (`link-card`, `link-card.js`, `link_send.py`, `imsg-send`, `blip-dispatch`, `imsg`), and Linux shims (`link-card` + refreshed `blip-shim`) together, then restart the shell.

- **Mac-rendered link cards (`#246`, opt-in `mac_link_cards=on`)**: Ask Apple's `LinkPresentation` framework on the Mac for rich cards on links you sent and posts on X (author + post id only), with full Python 3.9 SSRF validation, IP-pinned redirects, post-fetch URL re-checks, and small-icon rendering for author avatars.
- **Rich link cards on send (`#256`, opt-in `link_card_send=on`)**: Send iMessages containing links through Messages' composer (`link_send.py`) so recipients get full link previews instead of bare text, with stdin-only JXA, zero clipboard use, System Events consent pre-check, empty-draft and iMessage-only guards, and strict no-retry semantics after Return.
- **Group names & opt-in notification previews (`#258`, `notify_preview=on|keep`)**: Desktop notifications now name the group while keeping default message bodies generic (`New message from <sender>`). Opt into `notify_preview=on` (transient, memory-only via `notify-preview.py` stdin JSON + D-Bus) or `notify_preview=keep` (persisted in Omarchy notification center with content-hashed `0600` icons), while keeping security codes out of previews.
- **Earlier 2026-12-24 polish (`#233`, `#254`, `#255`, `#257`, `#259`)**: Popout sizing & polish, Settings sheet refinements, and Mac bridge cleanups merged ahead of 3.4.0.

## 3.3.0 - 2026-12-23 - Settings sheet, message editing, file replies, calendar events, tracking links, and full keyboard control

Update the plugin, Mac helpers (`imsg-edit`, `blip-dispatch`, `imsg-reply`, `imsg-read`, `imsg-react`, `imsg-facetime`, `imsg`, `group_compose.py`), and Linux shims (`imsg-edit`) together, then restart the shell.

- **Zero-scroll Settings sheet & opt-in bar menu (`#232`)**: Edit `bridge.conf` live across 4 category tabs (`Ctrl+,` or `⋯` -> Settings) with atomic `0600` line-surgical writes; opt-in `bar_clicks=menu` adds a bar icon menu while preserving default right/middle-click behavior.
- **Edit sent iMessages in-bubble (`#252`)**: With `edit=on`, edit your own messages within 15 minutes right inside the bubble, verified against `chat.db`.
- **Reply with a file & Messages-style reply focus (`#251`)**: Attach a file to inline replies and blur the background around the replied thread (`ReplyFocus.qml`).
- **Rename iMessage groups (`#226`)**: Rename groups from the conversation menu (`RenameGroup.qml`) with stdin-only Mac bridge verification.
- **Keyboard message walking & Shortcuts sheet (`#236`, `#237`)**: Walk and act on messages by keyboard (`historyKeys`, single-letter `MessageMenu` hotkeys, floating `StatusToast`), press `?` or `Ctrl+/` for the shortcut sheet, and `Shift+U` for Mark all read.
- **Calendar events, place search, and package tracking (`#242`, `#243`, `#244`, `#249`)**: Turn dates/times in messages into calendar events by click or keyboard (`EventCard.qml`), optionally search places (`place_search=on`), and open UPS/USPS/FedEx/DHL/Amazon tracking numbers through Blip's private loopback redirect.
- **Rich media & notification polish (`#235`, `#238`, `#239`, `#240`, `#241`, `#245`, `#248`, `#250`, `#253`)**: Conversation avatars on desktop notifications, scroll-anchored tapback reloads, small link icons & X post oEmbed cards, picture/card/file bubble tails + Qt multi-scale `layer.enabled` crash fix, proper-aspect GIF playback, `CGEventPostToPid` new-group sends, and `⋯` menu staying open while adjusting photo size.

## 3.2.1 - 2026-12-23 - Custom contact photo sizing, visible app version, and macOS 27 polish

- Restore the running version (`v3.2.1`) visibly beside `Blip` in the main header in both the popout and the full app window, enforced as a standing UI invariant.
- Lower default pinned contact photo size from 88 px to 56 px and add custom user resizing (`avatar_size=32..88` in `bridge.conf` plus a live **Photo size** `-` / `px` / `+` control in the `⋯` menu that persists atomically).
- Merge macOS 27 group avatars, sender avatars, single-path bubble tails, floating glass conversation header, Quick Look photo viewer, collapsible avatar rail, `notify=all`, popout corner resize grip, and Spam / On My Mac / New Message bridge fixes (`#217`–`#234`).

## 3.2.0 - 2026-12-19 - Message search, reminders and bridge health

Update the plugin and Mac helpers together and restart the shell.

- Browse the exact message and its neighbors without moving your conversation.
  Filter by sender, local date, attachments or links. Browse shared media.
- Filter unread conversations, bookmark messages and set local reminders.
- Inspect bridge compatibility, sync timing and pending reads. Reconnect
  or copy a report without message content or contact information.
- Keep uncertain sends in memory across window changes and check for a
  matching row on reconnect. Never replay a send after a lost acknowledgement.
- Open web maps through a short-lived local redirect, keeping street addresses
  out of command lines. A native-only map handler requires Copy address.
- Handle the missing bulk-read menu on macOS 14.8.9 without selecting
  individual conversations in bulk mode. Thread mode uses the original
  read boundary. Includes the Python 3.9 and macOS 27 picker fixes.

## 3.0.2 - 2026-12-17 - Group actions, pinned navigation and scrolling

Update the Linux plugin, rerun `blip-setup` to refresh the Mac helpers, then
restart the shell. See the [update instructions](README.md#update-blip).

- Pin and unpin groups, mark them unread and toggle Hide Alerts by group ID.
  Messages must confirm the selected conversation before a click. Blip checks
  again on retries and before restoring unread state. Block remains DM-only.
- Navigate pinned conversations as a grid with the arrows or `h j k l`.
  Moving the bar icon also moves the popout the next time it opens.
- Disabled menu actions are dimmed. Tapbacks sit clear of the message text.
- Restore wheel travel on Qt 6.12. Optional `scroll_accel` and
  `touchpad_momentum` settings leave the default scrolling behavior intact.
- Shared city understands Nearby, longer English ages, local numbers and a
  cold Find My launch. Local numbers use the Mac's region to avoid matching
  a second contact abroad. With shared city enabled, `shared_place=on` can
  also reveal a venue, personal label or street. Both switches default off.

This release includes 13 pull requests (#195, #197, #198, #199 and #202 through #210).

## 3.0.1 - 2026-12-17 - Safer sends, private alerts and reconnects

[Reliability milestone](https://github.com/nixfred/blip/tree/milestone/blip-reliability-2026-12-17)

**Update both sides.** Re-run `blip-setup` from the updated checkout and
restart the Omarchy shell after installing the plugin. Native replies now
declare the exact UTF-8 byte count. For direct CLI use, pass bodies with
`--text-stdin` and file captions with `--caption-stdin` to `send-file.ts`.
Positional message bodies and captions are rejected.

- Desktop alerts show the sender and **New message**. Previews stay in Blip.
  The Mac sender removes AppleScript output that can echo the message.
- Text, retries, attachments and FaceTime links share a recipient check.
  A group needs its own verified identifier. A batch stops if that changes.
- Offline Enter keeps the draft. Lost acknowledgments show **Delivery
  unconfirmed**. Confirmed file parts leave the draft individually. An
  earlier identical message cannot acknowledge a retry of itself.
- The Mac checks for a new outgoing attachment in the intended conversation
  before sending its caption. If the record never appears, the batch stops
  and a possible upload keeps its staged file.
- Both New Message buttons use a standard plus sign, support keyboard focus
  and announce their action to screen readers.
- A failed refresh can recover even when the next snapshot is identical.
  Read actions preserve newer arrivals and later gestures across reconnects.
- Fixed shared-city contact lookups and database cleanup. The Linux
  bridge rejects malformed, oversized and truncated responses.
- Setup transfers just the required files, preserves repeated settings,
  stages key-file changes and checks metadata without reading a message.
- CI exercises JPEG orientation, checks every shell script individually
  and parses all shipped QML. The tests use isolated home directories.
- The README introduces Blip 3.0 with new screenshots, a diagram of the
  Mac bridge and instructions for updating both machines.

## 3.0.0 - 2026-12-16 - Universal tapbacks & message actions, FaceTime reliability overhaul

- **Tapbacks and message actions on every delivered message (`tapback-actions.ts`, `TapbackActions.mjs`, `message-actions.ts`, `MessageActions.mjs`, `MessageMenu.qml`, `bridge/mac/imsg-react`, `bridge/mac/imsg-reply`, `bridge/mac/imsg-unsend`):**
  - Removed the attachment, audio, and empty-text gates in `canTapback()` so every delivered message with a GUID (text, links, rich-link cards, attachments, attachment+caption combos, audio messages, and app cards) offers the tapback strip.
  - Enabled native inline `Reply` on attachments with captions in `canReply()` and `bridge/mac/imsg-reply`, and kept `Quote and reply` / `Copy message` visible when right-clicking an attachment that carries text.
  - Extended `bridge/mac/imsg-react` (`resolve()`, `attachmentBodyIs()`, and `collect()`) to resolve attachments, attachment+caption messages, audio messages, and non-URL app cards in Messages.app AX, while keeping `imsg-unsend` on its strict `allow_attachments=False` contract.
- **FaceTime Web Links reliability fixes (`bridge/mac/imsg-facetime`, `facetime-launch.ts`, `BarWidget.qml`, `BlipView.qml`):**
  - Ordered `facetime-launch.ts` to anchor the Mac host (`imsg-facetime host`, wait for `joined`) before sending the FaceTime link or opening the browser, preventing dead links on host failure and eliminating the join-approval race; tracked `sendProc` in `stopAll()` and surfaced non-zero browser exits instead of returning 0.
  - Dismissed open FaceTime sheets/popovers directly via AX in `create_link()` (even when FaceTime is backgrounded), bounded CF/AX refs inside polling loops, and waited for `leaveButton` to clear before quitting FaceTime on hangup.
  - Fixed the `BarWidget.qml` `facetimeProc` stderr race (`facetimeFailTimer`) and labeled active FaceTime banners in `BlipView.qml` when viewing another chat.
- **Draft right-click context menu with Hunspell spelling suggestions (#194, Jon Kinney, @jondkinney).**
  Adds `ComposerMenu.qml` (Cut, Copy, Paste, Select All, plus up to five Hunspell suggestions on underlined words via `spellcheck.ts --suggest` on stdin) in place of Qt's unstyled `TextArea` menu.
- **Bubble-focus UI test harness fix (#193, Jon Kinney, @jondkinney).**
  Adds `selectingBubble` and `selectPoint` to `scripts/test-bubble-focus-ui.py` so the `onBubblesChanged` drag-selection clear runs cleanly in CI.

## 2.9.0 - 2026-12-10 - FaceTime Web Links, typing indicators, Undo Send, Block, emoji overhaul, and full hardening

Sixty-three commits since 2.8.1, including fifteen merged pull requests from four outside contributors (#176 Gerald LaMontagne, #177 Ian Swope, #178 through #185 and #187 through #192 Jon Kinney, #186 SoMaCoSF), new native features (opt-in FaceTime Web Links, opt-in incoming typing indicators, native Block + Apple-blocked contact hiding, group tapbacks), and a full 5-agent top-to-bottom security, bridge, state-machine, and QML lifecycle audit. The entries below are newest first.

**Before you update**
- **Re-run `blip-setup` on your Linux machine (or sync both the Mac `~/.blip/bin/` tools and Linux `~/bin/` shims + `blip-bridged`), copy the updated plugin files, then run `omarchy-restart-shell`.** New Mac bridge tools landed (`imsg-facetime`, `imsg-typing`, `imsg-unsend`, `group_compose.py`) alongside updates to `blip-dispatch`, `imsg`, `imsg-read`, `imsg-react`, `imsg-reply`, `imsg-send`, `contacts`, `contact-repair.js`, `findmy_city.py`, `blip-bridged`, and `blip-shim`.
- **New interactive capabilities are opt-in in `~/.config/blip/bridge.conf`:** `facetime=on`, `typing=on`, `unsend=on`, `sms_links=on`, and `hide_spam=on` all default to off so existing setups stay unchanged until you opt in. Apple-blocked 1:1 contacts are hidden automatically (`IMSG_INCLUDE_BLOCKED=1` or `--include-blocked` overrides).
- **Bun 1.3.13+ compatibility:** top-level `await` has been removed from all twelve CLI TypeScript modules so CJS/mixed imports and scripts stay clean across Bun versions.

- **Full 5-expert top-to-bottom bug audit and hardening pass across Mac bridge, Linux bridge, collector/read-sync, and QML UI.**
  - **Mac bridge (`bridge/mac/imsg`, `imsg-read`, `imsg-typing`, `imsg-facetime`, `imsg-reply`, `imsg-react`, `imsg-send`, `group_compose.py`, `contacts`, `contact-repair.js`, `findmy_city.py`, `install.sh`):**
    - Switched `imsg-typing` log stream reading and `imsg-facetime` host stdin polling to unbuffered `os.read` bytearrays so `select.select()` never stalls or drops multi-line bursts behind `TextIOWrapper`; handled `SIGHUP` in `imsg-typing`; sliced the tail of `TranscriptCollectionView` (`tail=True`) so typing bubbles are detected in conversations with >80 nodes; restricted `_row_matches_chat()` to word-matching the name segment (preventing 2-letter names from matching `Hide Alerts` / `Pinned`).
    - Fixed unpinning the last conversation in `imsg` (`out is not None`) and `imsg-read` (`pins is not None`) so empty pin lists never resurrect ghost pins via fallback flattening; caught `SystemExit` and validated `stdin` inside `imsg serve` so one failing subcommand never kills the persistent SSH channel; preserved surviving inbox DM aliases in `cmd_chats` when a newer merged alias is filtered out; fixed international 10-digit E.164 normalization (`+` checked before 10-digit US rule), added `st_ino` + error gating to `_CMF_BLOCK_CACHE`, and filtered handle-only rows in `base_select` queries.
    - Scoped `imsg-read.newer_than_seen()` to full `cluster_ids()`; captured `frontmost()` before `bring_window_back()` in `--all`; moved `--help`/`--status` ahead of `messages_ui_lock()`; matched `AXSubrole === 'AXDialog'` in `CONFIRM_BLOCK_JS`.
    - Fixed `imsg-facetime create` stale-clipboard race, bounded per-poll CF/AX refs in `_try_approve_waiting`, wrapped `host_link` opener/signals in `try/finally` with `ignore="FaceTime"` focus restore, and replaced `osascript` activate/quit on FaceTime and Find My (`findmy_city.py`) with `open -a` / `SIGTERM` plus `-U <uid>` on `pgrep`.
    - Fixed `contacts.selected_card()` preserving `source_rank` ordering, closed SQLite handles via `contextlib.closing`, added null-check in `contact-repair.js`; used `rx.REACTED.pattern`, phone-digit normalization, in-lock `resolve()`, and nested `finally` focus restore in `imsg-reply`; fixed dynamic `CFStringGetLength` buffer and constructor exception safety in `imsg-react`; resolved existing group GUIDs before `BLIP_GROUP_SEND_ATTEMPT`, cleared aborted drafts, caught pre-UI lock failures as `uncertain=False`, added `messages_prompt_blocker()` preflight on `--new-group-stdin`, fixed `--self`/DM `chat_ident` correlation in `imsg-send`, and created `~/.blip` with `0700` in `bridge/mac/install.sh`.
  - **Linux bridge, setup, security, media, and CLI modules (`blocklist.ts`, `toast-allowlist.ts`, `bin-dir.ts`, `BinDir.mjs`, `send-group.ts`, `send-file.ts`, `sms-link.ts`, `contact-search.ts`, `save-attachment.ts`, `fetch.ts`, `paste.ts`, `linkpreview.ts`, `facetime-launch.ts`, `otp-desktop.py`, `walkie-address.ts`, `walkie-call.ts`, `avatar.ts`, `city.ts`, `contact-details.ts`, `contact-save.ts`, `contact-vcard.ts`, `emoji-recents-store.ts`, `spellcheck.ts`, `bridge/linux/blip-bridged`, `bridge/linux/blip-shim`, `scripts/blip-setup`):**
    - Removed top-level `await` from all 12 CLI `.ts` entrypoints so CJS `require()` works cleanly under Bun 1.3.13+; added `mjs-parity.test.ts` verifying all 18 `.ts` <-> `.mjs` mirrors and guarding against top-level `await` regressions; added `bridge/mac/test_send_unloaded_chat.py` to GitHub CI.
    - Fixed `blocklist.ts` international `+` E.164 normalization and `isGroupIdentifier()` so formatted phones and alphanumeric senders can be blocked; unified last-line-wins `#`-comment-stripped `bridge.conf` parsing across `linkpreview.ts`, `collector.ts`, `bin-dir.ts`/`BinDir.mjs`, `BarWidget.qml` (`sms_links`), and `scripts/blip-setup`; tightened `blip-bridged` shutdown locking + inode-checked unlink + `errors="replace"` conf reading; added `ServerAliveInterval` and tightened host/path regexes in `blip-shim`; hardened `scripts/blip-setup` permissions, atomic `bridge.conf` writes, and `$key.pub` validation before rewriting Mac `authorized_keys`.
    - Fixed `facetime-launch.ts` Hyprland window focus dispatch (`focuswindow address:<hex>`), early signal/EOF teardown, kill escalation, and fast Chromium hand-off handling; fixed `send-file.ts` CLI flag parsing, 64 KiB caption cap, and non-blocking `fstatSync`; hardened `fetch.ts` `--sticker` argv position, write-all + temp cleanup, `rewrapCaf` ffmpeg flags, and `O_NOFOLLOW` `futimesSync`; removed duplicate symlink-bypass loop and hardened draft staging in `paste.ts`; fixed `linkpreview.ts` paired-quote `meta()` and codepoint bounds in `decodeEntities()`; fixed `otp-desktop.py` startup `SIGTERM` responsiveness, `BrokenPipeError`, `@` netloc guard, and `IO_IN` draining before `IO_HUP`; tightened `walkie-address.ts` endpoint/card validation and `walkie-call.ts` video re-escalation/receipt guards.
  - **Collector, thread, and read-sync state machine (`collector.ts`, `thread.ts`, `search.ts`, `contact-review.ts`):**
    - Fixed `push_read=all` wiping explicit Mark as Unread on Poll 2 by keeping `unreadSince` until read and exempting forced-unread chats from the `row.latest <= readMark` floor; fixed `push_read=thread` resurrecting non-pushable unreads (`!canPushChat`) and bounded `readMarks` growth; refreshed `chatAliases` before mute/block filtering and purged blocked chats from persisted `pendingReads`/`readMarks`/`unreadSince`/`pins`/`alertsOff`; canonicalized `readChat`/`unreadChat` across alias clusters; preserved attachment/link/scheduled/failed self-thread rows in `dedupeSelfEcho`; added ROWID tie-breaking on equal-second timestamps; cleared `syncError` when `reconcileReadIntents` resolves the failing chat; spliced pending sends before trailing Send Later bubbles in `thread.ts` and treated spawn/timeout failures as `online: false` in `thread.ts` and `search.ts`.
  - **QML UI lifecycle, focus, and process races (`BlipView.qml`, `BarWidget.qml`, `BlipWindow.qml`, `scripts/demo/DemoShell.qml`, `scripts/test-city-view.py`, `scripts/test-landing-ui.py`, `scripts/test-read-ui.py`, `scripts/test-window-list-keys-ui.py`):**
    - Eliminated `Process.onExited` vs `StdioCollector.onStreamFinished` races and added failed-to-start guards across `previewProc`, `avatarProc`, `groupSendProc`, `threadProc`, `sendProc`, `fetchProc`, `replyProc`, and `prepareRestore`.
    - Dismissed transient block/share/contact overlays on `resume()`, surface close, and `openThread()`; synced `conversationBlocked` across hidden surfaces and added `localBlocks` poll suppression + `deepThreads` filtering + bare-digit IPC `block()` normalization; fixed `focusDefault()` when peeking, `Esc` focus return from bubble text/audio, `readSyncPill.maxPillWidth` alongside `blocked (N)`, reused avatar delegate fetching (`onAvatarHandleChanged`), split-view list scroll preservation, and `u` group-chat guard.
- **Draw `Delivered` and `Read` on the timestamp line without shifting (#192, Jon Kinney, @jondkinney).**
  Combines delivery/read receipts onto the existing timestamp row (`SendState.sendInFlight`, `scripts/test-receipt-line-ui.py`) so incoming receipts no longer shift bubble height or scroll position.
- **Arrow keys reach every emoji in pickers and exit cleanly (#191, Jon Kinney, @jondkinney).**
  Fixes keyboard grid navigation across short last rows, recent strips, and search fields in both `ReactionPicker.qml` and `ComposerEmojiPicker.qml`.
- **Offer `mark all read` only while the Mac has unread messages (#190, Jon Kinney, @jondkinney).**
  Reports `macUnread` from the complete Mac read-state snapshot (falling back to offering the link when unknown or senders are hidden) so `mark all read` stays visible when the Mac/iPhone still has unread messages and hides once caught up.
- **Read-sync notice no longer shifts the list layout (#188, Jon Kinney, @jondkinney).**
  Sizes `readSyncPill` to the link line height (`scripts/test-read-sync-layout-ui.py`) so `Read sync paused` appearing or clearing never jumps the search box or conversation list.
- **`u` toggles read/unread on a conversation row, matching Messages (#189, Jon Kinney, @jondkinney).**
  Pressing `u`/`U` marks an unread row read or a read row unread in both the popout and the app window.
- **Give the app window conversation list the popout keys and revert type-to-reply (#187, Jon Kinney, @jondkinney).**
  Unifies keyboard shortcuts (`j`/`k`, `/`, `n`, `u`, `r`, `a`, `1`–`9`, `Enter`/`Space`, `Esc`) across the popout and split app window (`scripts/test-window-list-keys-ui.py`), replacing `#179`'s type-to-reply experiment.
- **Walkie seats: addressing by identity, a second source, and video escalation (#186, SoMaCoSF).**
  `walkie-address.ts` (seat cards whose pin is the SHA-384 of the public key, recomputed and checked before enrollment — the card is the address, a UUID, with no directory to look it up in), `walkie-source.ts` (a `Source` for the #70 seam, deliberately unregistered: stock Blip still resolves every id to the Mac byte-identically, and the tests prove both halves), and `walkie-call.ts` (call phases, the one uniform bind refusal, escalation decisions — the peer seat's native video class first, FaceTime through the existing coordinator as the interop road — and metadata-only receipt lines), each with its tests; the design, the adapter contract, and what is proven versus what still needs a Mac gateway are in `docs/WALKIE.md`. The seat daemon is external; nothing here spawns, sends, or changes stock behavior.
- **Hide Apple-blocked contacts automatically + native Block feature.**
  - **Mac bridge (`bridge/mac/imsg`, `bridge/mac/imsg-read`, `bridge/mac/test_blocked.py`):** `imsg` now reads Apple's iCloud-synced Blocked Contacts list (`~/Library/Preferences/com.apple.cmfsyncagent.plist`, stat-cached for `imsg serve`) plus `chat.is_blackholed = 1` and omits blocked 1:1 conversations (including `(filtered)` rows and merged phone/email aliases, while keeping group chats) across `chats`, `recent`, `read-state`, `search`, and `thread` by default (`--include-blocked` / `IMSG_INCLUDE_BLOCKED=1` overrides). Added `imsg-read --block <handle>` to trigger Messages' `Conversation -> Block Person…`, confirm the native Block sheet via AX, and verify the addition in `com.apple.cmfsyncagent` via `defaults export`.
  - **Linux blocklist & UI (`blocklist.ts`, `blocklist.test.ts`, `collector.ts`, `search.ts`, `BarWidget.qml`, `BlipView.qml`, `icons/block.svg`):** Added an atomic `0600` local blocklist (`~/.config/blip/blocklist.json`) so blocking a 1:1 sender from the right-click conversation menu, pinned avatar menu, or thread header `…` menu (with confirmation dialog) removes the conversation, unread dot, toasts, typing state, and search hits immediately — even if the Mac is locked or offline — while syncing the block to Apple Messages in the background. Locally blocked handles can be reviewed and unblocked from the `blocked (N)` sheet beside `mark all read` (or via `block` / `unblock` / `blocked` IPC when `automation=on`).
  **Deploy:** update Mac tools (`bridge/mac/imsg`, `bridge/mac/imsg-read`), copy updated plugin files (`blocklist.ts`, `collector.ts`, `search.ts`, `BarWidget.qml`, `BlipView.qml`, `icons/block.svg`), optionally set `hide_spam=on` in `~/.config/blip/bridge.conf` to also hide Apple's Spam folder (`chat.is_filtered = 2`), and run `omarchy-restart-shell`.
- **Recent emoji lead every picker and colon match (#185, Jon Kinney, @jondkinney).**
  Up to 21 recently used emoji (explicit picks, closing-colon conversions, and outgoing tapbacks; draft text is never read) now lead the composer emoji popup, lone `:` popup, `:name` matches, and `ReactionPicker.qml`, persisted in `0600` atomic JSON (`emoji-recents-store.ts`) and seeded from recent outbound Mac history when reachable.
- **Messages-sized emoji in bubbles, tapbacks, and draft (#184, Jon Kinney, @jondkinney).**
  Lone 1-3 emoji messages render large and bubbleless; inline emoji render at 1.5x beside words in bubbles and the composer draft (`emoji-text.ts` / `EmojiText.mjs`, HTML-escaping plain text and preserving link tags); tapback pills and the smiley button match the emoji size.
- **Slack-style `:name:` emoji shortcodes and match popup above draft (#183, Jon Kinney, @jondkinney).**
  Typing `:name:` converts exact Slack/Unicode shortcodes inline, and two+ letters open a filtered match popup flush above the draft while keeping keyboard focus in the composer (`emoji-shortcodes.ts`, `ComposerInput.qml`, `ComposerEmojiPicker.qml`).
- **Start a new group conversation from New Message (#182, Jon Kinney, @jondkinney).**
  New Message supports selecting 2-31 recipients with removable chips (`new-conversation.ts` / `NewConversation.mjs`) and sending the first group text via bounded stdin (`send-group.ts` -> `imsg-send --new-group-stdin --yes` -> `bridge/mac/group_compose.py`). Reuses an existing exact-recipient group when present, preserves unsent Mac drafts, double-verifies recipient tokens before sending, and confirms the new group GUID in `chat.db`.
  **Deploy:** install `bridge/mac/group_compose.py` and updated `bridge/mac/imsg-send` on the Mac, copy updated plugin files (`*.qml`, `*.ts`, `*.mjs`), and run `omarchy-restart-shell`.
- **Keep `Esc` working after bubbles rebuild under focus (#181, Jon Kinney, @jondkinney).**
  Resets `bubbleFocused` and returns keyboard focus via `keysHome()` when `onBubblesChanged` destroys a focused bubble (e.g., right-click mouse tapback reloads or inbound messages mid-selection), and releases bubble focus before opening right-click menus (`releaseBubbleKeys()`).
- **Opt-in `sms:` link opener (`sms_links=on`, #180, Jon Kinney, @jondkinney).**
  `sms-link.ts`, `BarWidget.qml`'s `smslink` IPC (default off), and `.desktop` registration in `scripts/blip-setup` open single-number `sms:` links straight to that conversation without reading `?body=` or echoing links into toast notifications.
- **Open on the newest received conversation and resume hidden popouts (#178, Jon Kinney, @jondkinney).**
  `collector.ts` tracks `last_in_ts` and `list-landing.ts` / `ListLanding.mjs` lands the cursor on the conversation holding the newest received message (peeking without marking read in the window); a popout hidden mid-conversation now resumes on that conversation until `Esc` returns to the list.
- **Incoming typing indicators ("...", opt-in `typing=on`).**
  - **Mac bridge (`bridge/mac/imsg-typing`, `blip-dispatch`, `blip-shim`, `install.sh`, `blip-setup`):** Added read-only `imsg-typing` (plus `--once` diagnostic mode), gated behind `typing=on` in `bridge.conf` (exit 78 when off) and launched with `ControlMaster=no` / `ControlPath=none` + `exec ssh` so stopping Blip tears down the Mac watcher and its child `log stream` cleanly. Uses unprivileged `/usr/bin/log stream` as a zero-idle-polling trigger on `imagent`/`Messages` typing events and reads `Messages.app`'s `ConversationList` and `TranscriptCollectionView` in the background via Native AX (zero focus steal, zero `System Events`, zero `messages-ui.lock`). Maps rows 1-to-1 to canonical Blip chat identifiers via `imsg`, detects typing via explicit AX typing labels/children, language-agnostic sidebar baseline diffs (clock/status segments stripped, gated on unchanged `chat.db`), and open-transcript typing cells, with immediate clear on stop events, incoming messages, or a 60 s TTL. Logs non-PII diagnostic codes only to `~/.blip/typing.log`.
  - **Linux state & UI (`typing-state.ts`, `TypingState.mjs`, `typing.test.ts`, `BarWidget.qml`, `BlipView.qml`):** Supervised `typingProc` on `BarWidget` with 90 s liveness watchdog, exponential backoff restart, 65 s client TTL prune timer (runs only while active), immediate clear on incoming thread updates, and `typing=on` in IPC `status`. Rendered animated pulsing three-dot bubbles at the bottom of the open conversation, inline `Typing…` previews in sidebar rows, and pulsing typing pills on pinned tiles (animations pause when hidden).
  **Deploy:** install `bridge/mac/imsg-typing` and updated `bridge/mac/blip-dispatch` on the Mac, re-install Linux shims (adding `imsg-typing`), update plugin files (`typing-state.ts`, `TypingState.mjs`, `shim-path.ts`, `source-id.ts`, `BarWidget.qml`, `BlipView.qml`), optionally add `typing=on` to `~/.config/blip/bridge.conf`, and run `omarchy-restart-shell`.
- **Opt-in Undo Send for your own recent messages (#177, Ian Swope, @ianswope).**
  Right-click a plain-text 1:1 message you sent in the last two minutes (or select it and press `Ctrl+E`) and the message menu offers **Undo Send** when `unsend=on` is set in `bridge.conf` (default off at both the Linux shim exit 78 and `canUnsend()` in the UI).
  - **Mac bridge (`bridge/mac/imsg-unsend`, `blip-dispatch`, `blip-shim`, `install.sh`, `blip-setup`):** `imsg-unsend --guid GUID [--yes]` refuses anything not sent by you, already retracted, two minutes old or older, or in a group / attachment / link / card before touching Messages. Dry run unless `--yes`; presses Messages' `Undo Send` AX action once inside `messages_ui_lock()`, confirms that only the target row gained withdrawal in `chat.db`, reports stray withdrawals without undoing them, and logs outcome codes only to `~/.blip/unsend.log`.
  - **Linux UI (`message-actions.ts`, `MessageActions.mjs`, `tapback-actions.ts`, `TapbackActions.mjs`, `MessageMenu.qml`, `BarWidget.qml`, `BlipView.qml`):** Wired `unsend=on` config and IPC status, `unsendProc` (with stderr race guard) living on `BarWidget` so closing the view never drops an in-flight unsend, and the **Undo Send** menu item.
  **Deploy:** install `bridge/mac/imsg-unsend` and updated `bridge/mac/blip-dispatch` on the Mac, re-install Linux shims (adding `imsg-unsend`), update plugin files (`MessageActions.mjs`, `TapbackActions.mjs`, `SourceId.mjs`, `message-actions.ts`, `tapback-actions.ts`, `shim-path.ts`, `source-id.ts`, `MessageMenu.qml`, `BarWidget.qml`, `BlipView.qml`), optionally add `unsend=on` to `~/.config/blip/bridge.conf`, and run `omarchy-restart-shell`.
- **FaceTime Web Links from Blip (opt-in `facetime=on`, plus automatic standalone launcher for incoming links).**
  - **Mac bridge (`bridge/mac/imsg-facetime`, `blip-dispatch`, `blip-shim`, `install.sh`, `blip-setup`):** Added `imsg-facetime create` and `imsg-facetime host --url-stdin` using native macOS Accessibility (`NewFaceTimeCall` -> `CreateLinkButton` -> `ShareSheet.Popover` -> `Copy Link`, preserving the Mac's clipboard) to generate official `https://facetime.apple.com/join#...` links and silently hold the room cam-off/mic-muted (`toggleVideoButton`/`toggleMicMenuButton`), auto-approving the Linux guest (`Accept Join Request`) and pressing `leaveButton` on stdin EOF / `leave`. Gated behind `facetime=on` in `bridge.conf`; `host` runs with `ControlMaster=no` (`exec ssh`) and its own `~/.blip/facetime-ui.lock` so active calls never block Messages read pushes or tapbacks.
  - **Linux UI & launcher (`facetime-actions.ts`, `FaceTimeActions.mjs`, `facetime-launch.ts`, `BarWidget.qml`, `BlipView.qml`, `icons/facetime*.svg`):** Added a FaceTime video button in the conversation header (for sendable 1:1 and group threads when `facetime=on`) and an active-call status banner with an End control. Starting a call creates a link on the Mac, sends it to the thread via `imsg-send --text-stdin`, opens a dedicated Chromium/Brave `--app` window (persisting camera/mic permissions in `$XDG_CACHE_HOME/blip/facetime-browser`), and tears down cleanly when the call window closes. Clicking any incoming `facetime.apple.com/join#...` link in a thread also opens straight in the dedicated app window even when `facetime=off`.
  **Deploy:** update Mac tools (`bridge/mac/imsg-facetime`, `bridge/mac/blip-dispatch`), re-install the Linux shims (adding `imsg-facetime`), update plugin files (`facetime-actions.ts`, `FaceTimeActions.mjs`, `facetime-launch.ts`, `SourceId.mjs`, `source-id.ts`, `shim-path.ts`, `BarWidget.qml`, `BlipView.qml`, `icons/facetime.svg`, `icons/facetime-active.svg`), optionally add `facetime=on` to `~/.config/blip/bridge.conf`, and run `omarchy-restart-shell`.
- **Outgoing tapbacks now work in group chats (including re-keyed groups).**
  - **UI & menu (`tapback-actions.ts`, `TapbackActions.mjs`):** `canTapback()` no longer hides the right-click / `Ctrl+E` reaction strip in group conversations, keeping the existing delivered plain-text bubble checks (no attachments, links, or cards).
  - **Mac bridge (`bridge/mac/imsg-react`):** Removed the `style == 43` refusal in `resolve()`, resolved re-keyed group (and merged DM) rows to their canonical `chat_identifier` via `imsg._group_cluster_map()` so `imsg-read.select_chat()` always opens the live conversation via `imessage:open?groupid=...` while `ordinal`, `newest`, and `stray` scan the full cluster, expanded `REACTED` / JXA `bodyIs()` to recognize multi-reaction group labels (`Latest: …` and count tallies after `N reactions`), and stripped leading `Reply…, ` in `native_emoji_picker()` context matching.
  **Deploy:** update `bridge/mac/imsg-react` on the Mac and `tapback-actions.ts` + `TapbackActions.mjs` on Linux, then run `omarchy-restart-shell`.
- **Tapbacks now appear reliably on link cards, live updates, attachment bubbles, and outgoing reactions.**
  - **Link-card bubbles (`BlipView.qml`):** URL-only messages (both Apple rich-link cards and Blip's fetched link previews) hide `textBubbleRow` and previously had no `TapbackPill`, leaving every reaction on a link card invisible. Wrapped `linkCard` in a non-clipped `linkCardWrap` carrying `TapbackPill` bound to `shownTapbacks` with top-margin headroom.
  - **Attachment bubbles (`BlipView.qml`):** Unified `chipRow.pillHere` (`!textBubbleRow.visible && !linkRow.visible && shownTapbacks.length > 0`) and bound all 6 `TapbackPill` sites (text, link card, picture, sticker, audio, file chip) to `bubbleRow.shownTapbacks`.
  - **Live reaction reloads (`collector.ts`, `BlipView.qml`, `bridge/mac/imsg`):** Carried `activity_ts` on `Thread` when a tapback or sticker is newer than `last_ts` (without changing sidebar ordering) and checked `activeActivityTs` in `onThreadsChanged` so reactions without a follow-up text message reload the open thread on polls too; fixed `pushReload()` stale-pending suppression, cleared `pinToBottom` on no-op reloads, synced `flick.stick` when dragging the conversation scrollbar so deferred reloads flush, and watched `(st_mtime_ns, st_size)` in `imsg watch`.
  - **Outgoing tapbacks (`bridge/mac/imsg-react`, `tapback-actions.ts`, `TapbackActions.mjs`, `BarWidget.qml`):** Waited for freshly opened Messages transcripts to hydrate (`seen == 0` / `no-bubbles`) before failing with `not-rendered`, passed `require_app=False` for preflight event-access checks and `-U <uid>` to `pgrep`, moved `--yes` `resolve()` inside `messages_ui_lock()`, raised `SETTLE_TRIES` from 8 to 20 (restoring the 5 s settle window at 250 ms reloads), and guarded `reactProc` against `onExited` racing `stderr`.
  **Deploy:** update Mac tools (`bridge/mac/imsg`, `bridge/mac/imsg-react`) and Linux plugin files (`BlipView.qml`, `BarWidget.qml`, `collector.ts`, `tapback-actions.ts`, `TapbackActions.mjs`), then run `omarchy-restart-shell`.
- **Twelve high-severity security, read-sync, and UI reliability fixes from a full codebase audit.**
  - **Clipboard draft GC (`paste.ts`):** `gcDrafts()` now deletes only regular `draft-<ts>-<pid>.<ext>` files via `lstatSync().isFile()`, preventing it from unlinking `bridge.sock` or `contacts-dump.json` in `$XDG_RUNTIME_DIR/blip` after an hour of daemon uptime.
  - **Link-preview SSRF hardening (`linkpreview.ts`):** `isPrivateAddress()` now parses IPv6 into 8 hextets covering `::/96` (including deprecated IPv4-compatible `[::127.0.0.1]` / `[::7f00:1]`), `::ffff:0:0/96`, NAT64 (`64:ff9b::/96`, `64:ff9b:1::/48`), 6to4 (`2002::/16`), Teredo/documentation/ORCHID (`2001::/32`, `2001:db8::/32`), discard (`100::/64`), link-local (`fe80::/10`), site-local (`fec0::/10`), ULA (`fc00::/7`), and multicast (`ff00::/8`). `resolveSafeUrl()` strips trailing dots (`localhost.`, `nas.local.`), and `fetchPinned()` pins the vetted IP list directly via `node:http`/`node:https` custom `lookup` on every redirect hop to eliminate DNS rebinding.
  - **Attachment open/save allowlist (`message-actions.ts`, `MessageActions.mjs`, `fetch.ts`, `BlipView.qml`):** `openableMime()` and `saveableMime()` now share one explicit allowlist matching `fetch.ts`'s `MIME_EXT` map (no `image/*`/`video/*`/`audio/*` wildcards, excluding `image/svg+xml`), and `fetchProc` refuses `.bin` fallback paths before calling `xdg-open`.
  - **Config parsing (`tapback-actions.ts`, `TapbackActions.mjs`, `BarWidget.qml`, `scroll-gain.ts`, `ui-font.ts`):** `automation`, `otp_autofill`, `ui_font`, `ui_font_size`, `scroll_gain`, `touchpad_scroll_gain`, and `smooth_scroll` now use shared last-line-wins parsing with inline `#` comment stripping matching `blip-shim`, so `automation=off` after `automation=on` reliably disables IPC automation.
  - **Read-sync and group alias folding (`collector.ts`):** `remoteReads` no longer deletes cached re-keyed group aliases from `chatAliases` on every poll; offline-queued mark-all intents no longer fire unbounded `imsg-read --all` over newer unread arrivals on reconnect (expanding to bounded per-chat `--chat --through` under `push_read=thread`, dropping under `push_read=all`); and a failed `--all` under `push_read=all` now retries safely when no newer unread has arrived (or clears cleanly when one has) instead of wedging read-sync status forever.
  - **Multi-file send reliability (`BlipView.qml`):** `fileSendProc` now separates `fileSendChat`/`fileSendText` from text `sendChat`/`sendText`, drives subsequent parts from `onExited` via `Qt.callLater(root.pumpFileSend)` with failed-to-start cleanup on `onRunningChanged`, and `clearAttachments()` preserves an active in-flight `fileQueue` across thread switches or peeks.
  - **Window keys, contact review, popout/window signals, and peek commits (`BlipView.qml`, `BlipWindow.qml`, `ContactReview.qml`):** `catchNavText()` no longer eats `u`/`U` in a focused composer or fires while emoji/message/contact menus or the share sheet are open, and `BlipWindow.navText()` ignores `Ctrl`/`Alt`/`Meta` combos before `Key_Slash`/`Key_N`; `ContactReview` clears stale `selectedCard`/`savingHandle` on reopen and `resetToList()`; `onTapbackExited`/`onReplyExited` require `root.surfaceOpen` so a hidden popout cannot steal failures from the visible window; `commitPeek()` requires `!loading && rendered`, `openThread()` reloads failed peeks, and context-menu "Mark as Read" clears `peeking` only when marking that same peeked row.
  **Deploy:** update the plugin files (`paste.ts`, `linkpreview.ts`, `fetch.ts`, `message-actions.ts`, `MessageActions.mjs`, `tapback-actions.ts`, `TapbackActions.mjs`, `scroll-gain.ts`, `ui-font.ts`, `collector.ts`, `BarWidget.qml`, `BlipView.qml`, `BlipWindow.qml`, `ContactReview.qml`) and run `omarchy-restart-shell`. Nothing changed on the Mac.
- **Sends fail fast and name the culprit when a Mac permission dialog is blocking Messages (`-1712`), and failure reasons wrap on word boundaries.**
  On macOS, `Messages.app`'s `AE.framework` holds a serial queue (`designatedCodeRequirementsCacheQueue`) across
  `TCCAccessRequestIndirect`: while any app has an unanswered Automation consent dialog for Messages open in
  `UserNotificationCenter`, every AppleEvent to Messages — including from Blip's already-authorized bridge —
  blocks until AppleScript's 120 s default timeout fires (`-1712`), before `imsg-send`'s 150 s subprocess timeout
  can fire. `imsg-send` now checks for a `UserNotificationCenter` prompt targeting Messages directly via
  Accessibility (`AXUIElementCreateApplication`, no `osascript`, no System Events, never prompts) and fails fast
  naming the blocking app; if Accessibility is unavailable or `-1712` still occurs, `imsg-send` turns `-1712` into
  a plain diagnosis (and skips retrying the caption when a file send times out). `friendlySendError()` in
  `send-state.ts` / `SendState.mjs` also maps raw `-1712` for older Mac bridges, and the bubble error label in
  `BlipView.qml` uses `Text.Wrap` instead of `Text.WrapAnywhere` so error text stops splitting words mid-word.
  **Deploy:** copy `bridge/mac/imsg-send` to `~/.blip/bin/` on the Mac (or re-run `blip-setup`) and update the
  plugin files (`BlipView.qml`, `SendState.mjs`, `send-state.ts`).
- **An orphaned daemon leaves on the next request, not the next lull (#176, #175 follow-up, Gerald LaMontagne, @gjlama94).**
  `parent_gone()` was only consulted when `accept()` had been quiet for 30 s, so a shell reload that took the daemon's owner
  away while requests kept arriving left it answering on the socket with stale code. The replacement the widget starts
  finds a live daemon on the socket and gives up, and the orphan holds the Mac channels the new one would use, for as long
  as the requests keep coming. The parent is now checked after every accept, and a connection accepted in that window is
  dropped rather than served: the client gets no usable frame and takes the one-shot path, which is the contract anyway.
  Measured on the live gateway: a daemon orphaned with a request every 300 ms left 0.4 s later, with no channel left on
  Linux and no process left on the Mac. `test_bridged.py` pins the per-accept check, the dropped connection, the quiet
  paths, and that a lull is still measured from the last request.
  **Re-install `~/bin/blip-bridged`:** re-running `blip-setup` does it. Nothing changed on the Mac.

## 2.8.1 - 2026-11-30 - the Mac stops filling up with leaked sessions

Everything since 2.8.0: three merged pull requests from three outside people (#172, #173, #175), a fix of mine for a hung
read push (#171), and a direct fix for sends to older groups. The headline is #175. A day of Blip could leave dozens of idle
ssh sessions on the gateway Mac until sshd ran out of process slots and the Mac refused ssh from every host, not just
Blip's. That is fixed, on the Linux side. The entries below are newest first.

**Before you update**
- **Re-run `blip-setup` on your Linux machine, then restart the shell.** Files changed on both sides: on the Mac `imsg`
  (names, #173), `imsg-read` (read pushes, #172) and `imsg-send` (group sends); on Linux `blip-bridged` and the
  `~/bin/imsg*` shims (#175). Copying only the plugin files leaves the old shims and daemon running, and the leak with them.
- **Already seeing the leak?** Sessions an older version leaked are not closed by this update. The README section "If the
  Mac starts refusing SSH" shows how to count them on the Mac and clear the stale ones.
- **Known limit, macOS 27.2.1:** when Blip stops a watcher its ssh session ends at once, but the `imsg watch` on the Mac can
  take up to about 30 s to notice and exit. It is bounded and it exits on its own; before this release it never did.

- **Blip's long-lived Mac sessions stop when Blip stops (#175, reported as #174, Gerald LaMontagne, @gjlama94).** Two paths held an ssh
  session open through a `ControlMaster` mux: the channel daemon's `imsg serve`
  channels, and the push watcher. A mux is a process ssh forks and re-parents to
  init, so the pid Blip tracks is only a client of it — stopping a channel killed
  a process that owned nothing, the mux kept the channel open and held the stdin
  fd, and the remote `imsg serve`/`imsg watch`, blocked by design, never saw the
  EOF it would exit on. Every 15-minute idle exit and every watcher restart
  leaked a session: measured on a gateway Mac, 42 leaked `sshd-session` pairs in
  26 hours, until launchd refused to spawn sshd and the Mac rejected ssh from
  every host, Blip included. Both paths now take the connection with them: the
  daemon's channels never multiplex and `kill()` closes stdin before signalling
  (serve exits on EOF), the daemon also stops itself if the process that started
  it is gone, and the shim execs ssh for the watcher so the widget's stop lands
  on the connection owner. One-shot calls keep their warm mux. **Re-run
  `blip-setup`.**

- **Sends to an older group no longer fail with -1728 (direct fix, Fred Nix).** Messages' AppleScript only knows the
  ~200 chats it has loaded, so a group that `chat.db` holds in full but Messages had not loaded failed every send with
  "Can't get chat id", and Blip showed "Not Delivered". `imsg-send` now opens the group in the background
  (`open -g imessage:open?groupid=...`, no focus steal), waits up to 5 s for the chat to resolve, and retries once; text and
  file sends both take that path. Measured on macOS 27.2.1: the id resolved on two populated groups that failed before. A
  group row with no messages at all still cannot be loaded. **Re-run `blip-setup`.**

- **A first-name card beside the full card is one person (#173, Nick, @k7cfo).** One Contacts source with `Alex` and
  `Alex Rivera` on one number counted as two people, so the conversation showed a bare number and no photo. When one
  name's words lead the other's, the fuller name now wins, in either card order; photos follow the same rule. Different
  surnames still name nobody, and so do `Ann` and `Anna Smith`. A known catch: `John Smith` and `John Smith Jr` sharing
  a number now show the Jr. Names are display only; sends still go to the number. **Re-run `blip-setup`.**

- **Read pushes wait for Messages to rebuild its window (#172, Ian Swope).** Opening a conversation makes Messages
  close its window and build a new one, and `imsg-read` looked for it exactly once, 1.5 s later. On a loaded Mac every
  look landed in the gap, so every push failed with "no accessible window" while Messages sat open and fine. It now looks
  every half second for about 7 s, and gives up at once if the scripting call itself hangs. Ian timed the gap on macOS
  27.0.1 and confirmed on his gateway that a push which had failed 13 times went through. **Re-run `blip-setup`.**

- **A hung read push no longer stalls polling (#171, #125 item 2).** `imsg-read` ran inside the collector with a 180 s
  timeout, so one stuck Mac call held every poll, toast and refresh behind it for up to three minutes. The action now
  runs in its own worker process. The collector waits 5 s for it, so a normal action reports in the same poll, and picks
  a slower one up later. The queue is still durable: the attempt is saved first, a failed intent is never dropped, and
  the collector is the only writer of `state.json`. A review of the first version found that a slow mark-all was treated
  as a failed one (which opened conversations on the Mac one by one), and that a dead worker blocked read actions for
  three minutes; both are fixed here, and pin and mute now say the Mac is busy instead of waiting a minute. One thing
  changed for the worse and is accepted: a read queued behind a slow one starts on the next poll, not the instant the
  first ends.

## 2.8.0 - 2026-11-23 - text that reads at the desktop's size

Everything since 2.7.0: nine commits, three merged pull requests from two people. Blip's text now sits on the same type
ramp as the rest of the Omarchy shell, the window and sidebar grow with the desktop's text size instead of staying
put, and a Mac that has locked its screen no longer paints a red alert over the panel. The entries below are newest
first.

**Before you update**
- **Nothing on the Mac changes.** No file under `bridge/` and not `scripts/blip-setup` differs from 2.7.0, so there is no
  `blip-setup` re-run. Copy the plugin files and restart the shell.
- **Your text is one step larger by default.** At the default text size, names, bubble text and the composer go from 11px
  to 12px, and previews and times from 10px to 11px. Font, colours and layout are the same. If you set `ui_font_size`
  yourself, nothing changes for you: it still means bubble text in pixels.
- **Not yet looked at on a live desktop:** the read-sync pill (#168). It is covered by tests and the author checked it
  against a locked gateway, but I have not seen it drawn.

- **Blip reads at the desktop's size (#170, Tim Pearson).** Blip followed `omarchy display text size` yet read about 20%
  smaller than the shell around it at every scale. Tim traced it to token choice, not scaling and not the font: the
  dominant token in the panel was `caption` (34 uses, 10px at the default size) where every Omarchy panel leads with
  `body`, and SF Pro against the theme's monospace differs by only about 4% of x-height. The ramp is now semantic:
  `body` for what you read (bubble text, the composer, thread and contact names, empty states, the search and
  new-message fields, Contact Review), `bodySmall` for supporting text (previews, times, sender names, day dividers,
  attachment chips, tapbacks, the reply banner, notes and errors), and `caption` only for fine print (receipts, bubble
  metadata, the version tag, section headers, key hints, avatar initials). After: `body` 17 uses, `bodySmall` 32,
  `caption` 9. Voice-message and sticker labels stay `caption` because their boxes are fixed size. He had run the
  ramp on his own machine since September, attached before and after screenshots, and the three new "type ramp" tests
  fail on 2.7.0 and pass here. It is a change to defaults, not a new setting.
- **The window, sidebar and pinned avatars follow the text size (#169, Tim Pearson).** Four sizes were bare pixel
  literals: the window's 1040 by 720 default and 720 by 480 minimum, the sidebar's 320, and the pinned avatars' 56 to 88
  bounds. At a larger text size the text grew inside containers that did not, so pinned names elided ("Dana Whitf..."),
  previews wrapped and cut off, and the window opened cramped. They now go through `Style.space()`, so at base-size 15 the
  sidebar is 400px and the window opens at 1300 by 900; at the default size nothing moves. The saved-size guard compares
  against the scaled minimum, so a window size saved at a smaller text size is not restored too small. He left the newer
  fixed-size components (audio, reaction picker, emoji picker, message menu, sticker) alone on purpose and offered to
  follow up.
- **A locked Mac is a quiet pill, not a red alert (#168, Danny Cecil).** Under `push_read=thread`, reads queued behind a
  locked gateway used to show a four-line red "imsg-read: ..." banner, which made a normal pause look like a broken
  bridge. They now show a muted "Read sync paused (N)" pill beside "mark all read": hover for the detail, click to
  expand it inline. `status` reports `read_sync=locked(N)` with `healthy=true`. Real failures (Accessibility or Full Disk
  Access denied, a state write failure, a missing read-state snapshot, any non-locked error in a mixed queue) still show
  the red banner, and the queue's durability, backoff and `--through` rules are untouched.
- **`ui_font_size` still means bubble text (found merging #170).** The setting is documented as bubble text in pixels, and
  it was anchored to `bodySmall`, which was the bubble step. When #170 moved bubbles up to `body` the anchor stayed, so
  `ui_font_size=14` would have drawn 15px bubbles for everyone who had set it. It now anchors to `body`; a test pins it.
- **The screenshot harness works again (Tim Pearson).** `scripts/demo/blip-shots` drew every conversation as "loading"
  because its stand-in shell lacked `replyPending`, which `BlipView` has read since native replies (#160). Tim found the
  line while preparing #169; added with his credit.

## 2.7.0 - 2026-11-17 - any-emoji reactions, native replies, stickers and voice messages

Everything since 2.6.2: 200 commits from 22 people and 42 merged pull requests. The big pieces are reactions with any
emoji on any message, opt-in native replies, stickers drawn as stickers, voice messages that play inline, a bridge that
costs the Mac far less per poll and per conversation, and a long run of macOS 27 and 27.2 fixes. The entries below are
newest first.

**Before you update**
- **Mac side: re-run `blip-setup`** (or `install.sh` on the Mac) so `imsg`, `imsg-read`, `imsg-react`, `imsg-send` and
  the new `imsg-reply` match this version.
- **Linux side, new optional packages.** Voice messages play inline with `ffmpeg`, `qt6-multimedia` and
  `qt6-multimedia-ffmpeg`. Animated stickers need `ffmpeg` and `qt6-imageformats`. Without them a voice message is a
  chip and a sticker is a still, as before. `blip-setup` says what is missing.
- **Opt-in and off by default:** `replies=on` (native replies), `tapbacks=on` (reactions), `shared_city=on` (a friend's
  city under their name). Reacting with any emoji needs macOS 27.2 or newer on the gateway.
- **Not yet proven live:** a send to a real RCS (Android) contact through the Mac (#165), and a native reply on a 27.2
  gateway (#160). Both are covered by tests and went through review; neither has had a real send in someone's own
  thread yet.

- **Up and Down in the message field keep your selected bubble (#123, Erik Fillipsveen, closes #118).** Select a bubble
  with PageUp or PageDown, press an arrow, and the selection was gone, though an empty field has no caret to move. Up,
  Down, Home and End still move the caret and now leave the selection alone, as typing does. Erik asked before changing
  it and Jon Kinney confirmed nothing depended on the old behaviour. (Added to these notes on 2026-11-25; it was missed
  when 2.7.0 was cut.)

- **A send now follows what the conversation's own messages say, not the Mac's chat label (#165, Jason Alexander).** A
  contact texting you on RCS while their chat row was still labelled iMessage got every send as iMessage, failing with
  error 22. The send now reads the service from the opened conversation's recent rows (most recent delivered proof wins;
  a failed iMessage does not count), and only a phone number or short code ever carries SMS, so a merged phone + email
  conversation can no longer hand an email address SMS; a group still sends by chat id with no service. Review found the
  email-address case and five should-fix items, all closed over two rounds; rebased onto #160 by me, `SendState.mjs`
  regenerated. Not yet proven on a real Android contact through the Mac's RCS service.
- **A failed Mark All as Read is retried per conversation without losing newer messages (#167, Curtis Chambers), under `push_read=thread`.**
  A bulk mark-all that failed or was interrupted (a locked Mac, a dropped link) used to be forgotten, or worse repeated
  as an unbounded `--all`. The attempt is now saved before the bridge runs and, once a snapshot shows what the click
  covered, becomes bounded per-chat reads (`--through` the newest message you had seen), so a message that arrived after
  the click stays unread. Found on a real locked gateway (#166). My review caught that the expansion also ran under the
  default `push_read=all`, where it would have opened Messages on the Mac once per unread conversation; it is now gated
  to `thread`, with a test that fails without the gate. Still open from review, not blocking: the leftover marker for
  business threads keeps the old error on screen, and a message stamped ahead of the Linux clock can come back unread.
- **Mark All as Read works with Messages minimized or closed (#164, Jared Moody).** On macOS 27.2 the Mark All as Read
  menu item stays disabled while Messages has no window on screen, however long it is the active app, so every push exited
  75 ("stayed disabled even after waking Messages"): 20 in a row from 20 Oct to 11 Nov on his gateway, hidden because
  Blip's local read state covered it. `imsg-read` now looks at the window first (read-only), restores a minimized one or
  asks Messages to reopen when there is none, clicks, and minimizes it again; an unreadable state changes nothing, and the
  window goes back even if the click fails. `imsg-read --status` names the window as the reason when the menu is dormant.
  Proven on the gateway with the tool's own functions (minimized, restored, visible), nothing marked read.
- **Native replies (#160, Marcus Vorwaller), opt-in.** `replies=on` in bridge.conf lets you reply to a specific message
  in a direct conversation (text or a single picture) and have Messages thread it, through a new Mac tool, `imsg-reply`.
  Off by default, and refused by the shim, the dispatcher and the installer unless on. Every check runs before the single
  Return: no draft already on the Mac, the window title matches the recipient, the reply view names the target, the
  focused field holds your exact text, Messages is in front. Afterwards chat.db must show your row; anything unconfirmed
  says "Check Messages before sending again" and never hands your words back or resends (a helper killed by a signal
  counts as unconfirmed). Identical messages in the same minute are refused. My review reproduced an undefined name that
  broke tapbacks, a hand-back after a possible send, and untested guards; all fixed over four rounds. Not yet proven live
  on a macOS 27.2 gateway: the window-title shape and the field fill need one real send in your own thread.
- **Shared city works on a macOS 27.2 gateway (#152 follow-up).** Find My on 27.2 writes a People row as plain text with
  commas ("Name, 1 mi, Boston, MA · Now") where 27.0 and 27.1 used a button with dots, so the reader found no rows and
  every header kept the phone number. It now reads both layouts and rewrites the new one to the old shape before any
  check runs, so every privacy rule is unchanged: no Home, no street, no Paused, a unique contact match, a 24-hour limit.
  Proven on the gateway with no name or place printed: two people read, one yields a city. One more thing it needs from
  you: Find My has to be on its People tab, and Blip never switches tabs for you (press People once; it remembers).
- **React to any message, with any emoji, on macOS 27.2 (#159, Marcus Vorwaller).** macOS 27 took the tapback actions off
  message bubbles, so Blip could only react to the newest message. It now opens the Tapback Picker on the bubble you chose,
  whichever it is, and presses the classic button there; a custom emoji is chosen through a searchable picker (a smiley in
  the bubble's menu) and confirmed against chat.db, which stores the exact emoji, so a 🦊 is never mistaken for a 😀. A
  reacted bubble reads "ok, Ann loved this" on the Mac, which Blip now understands, and a message whose own text looks like
  that is refused rather than guessed. Opt-in as before (`tapbacks=on`). Needs macOS 27.2 or newer for the picker; 27.0
  and 27.1 refuse before Messages opens, and a Mac without the event-posting permission refuses a custom emoji before any
  picker opens. The custom-emoji press is one mouse click at the emoji's verified position (the picker ignores an AX
  press on 27.2): it is refused if a button or modifier is held, never retried, and the pointer is put back. Proven on the
  real 27.2 gateway in the self-thread only: a Heart on a month-old message, a 🦊, a reaction on an already-reacted bubble,
  and removal, each confirmed in chat.db.
- **Tapbacks no longer hang on a macOS 27.2 gateway.** Before every reaction the Mac asks macOS, without ever
  prompting, whether the bridge may automate System Events. Over ssh on 27.2 that question never came back: it named
  System Events by bundle id, a lookup ssh sessions on 27.2 cannot make, and Apple's call has no timeout, so the
  reaction sat in the Messages lock for minutes before touching anything. It now names System Events by process id and
  gives up after 5 seconds, which refuses ("cannot confirm"), as any other unknown answer does. Measured on the gateway:
  blocked past 15 s before, granted in 0.15 s after. Nothing was ever pressed while it hung.
  The first reaction after a Mac reboot is no longer refused either: a System Events that has just launched has a pid
  at once but answers "not running" for about a second, so the check now asks again until it answers.
- **Voice messages play inline, with a real waveform and seeking (#163, Marcus Vorwaller).** An audio attachment gets
  play/pause, a waveform measured from the recording itself, remaining time, click and keyboard seeking, and only one voice
  plays at a time. Playback belongs to the view, so a new message arriving no longer cuts off the one you are hearing, and
  closing the panel or switching conversations stops it. Qt only ever opens a WAV Blip generated: ffmpeg decodes with the
  container format named, and the audio starts at byte 4096 behind Blip's own header, so FFmpeg's format guess sees only
  Blip's bytes (my review reproduced an MPEG-TS video hidden in a genuine WAV reaching Qt; on the merged code FFmpeg reads
  that file as plain WAV). Recordings over ten minutes, or ones whose length cannot be confirmed, play through mpv with the
  format forced, and mpv now stops when you leave. Needs `ffmpeg`, plus `qt6-multimedia` and `qt6-multimedia-ffmpeg` for
  inline playback (without them a voice message is a chip, as before); `blip-setup` says what is missing.
- **Stickers render as stickers (#162, Marcus Vorwaller).** A sticker used to be an empty bubble or a made-up star
  tapback. Now it is drawn on the message it was dragged onto, at the position, size and angle Messages recorded, or on
  its own when it stands alone; Memoji, Genmoji and app stickers say what they are to a screen reader. GIF, APNG and
  WebP stickers play inline (an APNG is converted to a lossless animated WebP, because Qt draws APNG as a still), and a
  Live Sticker (HEICS) becomes an animated WebP through ffmpeg, or the Mac's transparent still when ffmpeg is missing.
  Everything is bounded: 2048 px, a 64M-pixel animation budget, 100 frames, 8 seconds, a cache that remembers a failed
  preview for an hour. ffprobe and ffmpeg are told the container format before they see the file (my review reproduced a
  two-line text file sent as a video making ffmpeg read a different picture from disk; that no longer works). Needs
  `ffmpeg` for animation and `qt6-imageformats` for WebP; `blip-setup` says which is missing. Known limit: ffmpeg now
  decodes sender-supplied video stickers on your machine without a click; running it sandboxed is requested of Marcus.
- **A conversation loads in about a tenth of the Mac time (9b4f8d9).** Folding reactions onto messages read every
  reaction in chat.db, a scan of all 282,650 messages, for every conversation open and every push reload: 93 ms of a
  100 ms load. It now reads only reactions stamped from the window's oldest message minus 90 days, which Apple's own
  `message_idx_date` answers in 2 ms (6 ms for a three-month-old window, 24 ms for a year-old one). Measured on the real
  gateway: a typical window 103 ms to 7 ms, a 3,200-row window 126 ms to 32 ms. The answer is identical, not
  approximately: 90 real windows (4,440 rows, 421 reactions) hash-equal against the old query, 1,200 seeded random
  databases agree with it, ten mutations each fail a test, and a plan test fails if the planner stops using the index.
  The margin is deliberate: 3 of 28,305 real reactions are stamped before the message they react to, the worst by 0.83
  days, so a plain "reactions come later" bound would have dropped real ones. Limit, tested: a reaction stamped more
  than 90 days before its message is not read.
- **Blip says the Mac is signed out before a send fails.** When the gateway Mac is at its login window (a logout, or the
  10 Nov WindowServer crash; FileVault means only you can log back in) reading keeps working, because that is plain
  sqlite over ssh, and every send fails with Launch Services error -10810. Blip found out only when a send died. The
  Mac now answers a read-only `imsg session` (`launchctl print gui/<uid>`: exit 0 while someone is logged in at the
  screen, 112 "Could not find domain" when not; under 10 ms, touches no app, asks for no permission). The collector
  asks over the persistent channel at most every 20 s, keeps the answer in `~/.local/state/blip/mac-session.json`
  (a state and a clock, 0600, nothing else), and when it is a definite "signed out" the list and the composer each
  show one line: "The Mac is signed out: Blip can read, but cannot send until you log in at the Mac." Anything
  unclear (an older bridge, a probe that failed or timed out, an unreadable reply) is "unknown" and shows nothing,
  because a notice that cries wolf is worse than none; an unreachable Mac says that instead. `status` adds
  `mac_session=signed-out` only when it is. Tests: the probe's exit codes, the argv, the timeout and the unknown
  cases on the Mac; the parse, the 20 s cache, a clock that went backwards, junk cache files and the 0600 mode in
  the collector; the two notices and the `online &&` gate in the view; each has a mutation that fails one.
  Deploy: `imsg` on the gateway and the plugin files (`collector.ts`, `BarWidget.qml`, `BlipView.qml`); a plugin
  against an older Mac simply never shows the notice.
- **A sent message shows Delivered until it is Read** (#158, Marcus Vorwaller). iMessage says Delivered under your
  newest message and Blip said nothing until it was read. `imsg --rich` now adds `delivered` for your own iMessage and
  RCS rows (`message.is_delivered`), and the receipt belongs to the newest sent message only: Delivered, then Read with
  the existing time label. Failed, withdrawn and scheduled rows never claim it, Carrier SMS is unchanged, a message you
  send yourself keeps its receipt in either echo order, and an older bridge that omits `delivered` still shows Read.
  The old rule put Read under the newest READ message, which a later unread send left stale, so one test now says
  "newest sent message". Deploy: the plugin files and `imsg` on the gateway.
- **A searchable emoji picker beside Send** (#161, Marcus Vorwaller). A smiley opens a Unicode catalogue: search by
  name, nine categories, an exact pasted sequence always first, arrow keys and Enter. Choosing an emoji replaces the
  selection or inserts at the caret and returns focus to the composer without sending; Escape keeps the draft. The
  grid is a `GridView` over a JS array, so only the visible cells exist. It adds a generated 327 KB catalogue module
  from licensed data (the Unicode and Beeper/Automattic MIT notices ship in `docs/`). Rendered in a clean Omarchy VM on
  invented data: themed popup, search, categories. An emoji newer than the installed font draws as an empty box.
  Deploy: the plugin files (`ComposerEmojiPicker.qml`, `EmojiPicker.mjs`, `emoji-picker.ts`, `emoji-catalogue.ts`).
- **A poll costs a fraction of what it did: the unread snapshot and the chat list stop reading the whole message
  table.** Every poll ran `imsg read-state`, one window function over all 144,621 inbound messages on the
  gateway's 530 MB chat.db (about 600 ms, and it grows with history). While the window or panel is open every
  poll is a deep poll that also runs `imsg chats`, whose newest-message lookup ordered by an expression and so
  scanned each of ~300 conversations whole. `read_state()` now finds the few chats that can have anything unread
  from Apple's own `message_idx_is_read` index (24 rows of 144,621), runs the unchanged window query over only
  those, and takes every other chat's newest inbound date from `chat_message_join`'s
  `(chat_id, message_date, message_id)` index: 600 ms to 17 ms. `cmd_chats` takes each chat's newest visible
  message from the same index: 1.0 to 1.3 s to 0.33 s. The old `read_state` stays as `read_state_scan`, the
  fallback for a schema without `message_date`, for a predicate that reaches the message table and for more than
  400 candidate chats, and the oracle the tests hold the new one to. End to end on gus, wall clock of a collector run:
  a shallow poll 0.77 s to 0.2 s, a deep poll (window or panel open) 2.1 s to 1.0 s; what is left is the exact
  per-chat message count in `chats` (238 ms) and the 616 KB `groups` reply, both left alone on purpose. The output is identical on the real
  database: compared for the snapshot over four variants and byte for byte for the chat list over five.
  `read-state` also joins the persistent `serve` channel, so a poll no longer pays a Python start and a database
  open for it; a Mac whose `serve` predates it answers 64 and the client asks one-shot. `saveState()` removes
  `state.json.<pid>.tmp` files an hour old (a 160 KB one from 14 Sep was still there). One edge is corrected on
  the way: a stray NULL schedule column used to outrank a newer ordinary row in `cmd_chats` (`ORDER BY` sorts
  NULL first); Messages writes 0, never NULL, so real data is unchanged. Tests: 1,500 random databases against
  the oracle, join-index previews against the expression query, `fetchReadSnapshot`, the temp sweep; each new
  branch has a mutation that fails one. Deploy: `read_state.py` and `imsg` to the gateway (`~/.blip/bin`, via
  `install.sh`) and `collector.ts` to the plugin; the wire format is unchanged, so any order works.
- **A failed send clears itself when the same words are delivered later.** A failed attempt used to stay on
  screen for the life of the shell, so after the gateway Mac was logged back in and the retry went out, a red
  "Not Delivered" bubble still sat under a message that had been delivered (10 Nov). `withPendingSends()` now
  drops a failed attempt when a real row from you with the same text, strictly newer than the attempt, is in the
  thread, for every earlier failed attempt of those words. A copy in the same second, an older copy, a row
  Apple itself marked failed and a withdrawn row still do not count, and the attempt does not use up the row,
  so an in-flight send of the same words can still claim it. Four new tests; three mutations each fail one.
  Deploy: `thread.ts` (the QML view reads it through `bun thread.ts`); nothing on the Mac.
- **A send that fails because nobody is logged in on the Mac now says so.** On 10 Nov the gateway's WindowServer
  died (macOS 27.2 beta, build 26B5091g) and loginwindow logged the user out, which leaves no GUI session to launch
  anything into. Every send then showed Messages' launch failure as raw osascript text, "execution error: An error
  of type -10810 has occurred. (-10810)", and nothing in it named the cause. `friendlySendError()` in
  `send-state.ts` turns exactly that code into "Messages can't start on the Mac: nobody is logged in there. Log in
  on the Mac, then send again." for the failed bubble, the status line and a failed file send. Every other error
  keeps the Mac's own wording; a guess at an unproven code would be worse than the number. Two new tests, both
  killed by a mutation. Deploy: the plugin files only (`BlipView.qml`, `SendState.mjs`, `send-state.ts`), nothing
  on the Mac.
- **A pin Messages refuses says why, and its alert is dismissed.** Messages allows nine pinned conversations.
  On macOS 27 a tenth pin puts up an alert sheet ("You can pin up to 9 conversations. To pin this conversation,
  unpin another one first.") while the sidebar action itself still reports success, so `imsg-read --pin` ended
  in "clicked but the conversation is not pinned" and left the sheet open on the Mac (found live on the 27.2
  gateway, 9 Nov, while testing #154). After a pin that did not land, `imsg-read` now reads the Messages
  window's sheet and reports Messages' own words as the error (exit 75, unchanged). It presses the button only
  on a one-button sheet whose text is about pinning; any other alert is read out and left alone. Thirteen new
  tests, one of them running the real JXA under bun against a fake AX tree. Deploy: `bridge/mac/imsg-read` to
  the Mac.

- **A tapback failure names its real reason instead of "Mac unreachable" (#155, thanks @lama7).** Exit 69
  was two failures sharing one code: `blip-shim`'s translation of ssh's 255 (the bridge is down) and
  `imsg-react`'s own `EX_UNAVAILABLE` for Mac-local states it already states on stderr (screen locked,
  Messages started with no window). `tapbackFailure` called every 69 transport, so a reachable Mac with a
  locked screen read "tapback: Mac unreachable" for days while sends through the same bridge worked. A 69 is
  now unreachable only when the shim's own marker line is on stderr or no `imsg-react:` line ran at all;
  otherwise the status line shows the tool's reason. 255 stays ssh, always. One new test, and a note under the
  `blip-shim` exit-code invariant in `CLAUDE.md`.

- **A tapback that has to start Messages lands on the first try (#157, thanks @lama7).** `imsg-read`'s
  `ensure_messages()` treated "the Messages process exists" as ready, but a background launch (`open -g -j`)
  puts the process on the list seconds before System Events can see its menu bar, so the very next probe
  answered `Can't get menu bar 1 of process "Messages" (-1719)` and the tapback failed with exit 77; it worked
  a minute later. Success now means System Events can drive Messages: the gate polls the same menu-bar probe
  (20 x 0.5 s) after starting it. A denial or a locked screen answers the same at every probe, so the gate
  neither launches Messages nor sleeps behind them (a locked attempt fails in about 2 s with the lock reason).
  `accessibility_why()` returns the kind alongside the reason; `accessibility()` is a wrapper, so exit codes
  are unchanged (77 denied or locked, 69 Messages would not start). Four new tests. Verified on the
  gateway Mac by the author: Messages quit, then a tapback cold-launched it and landed in 5.8 s. Deploy:
  `bridge/mac/imsg-read` to the Mac.

- **Pin works on a conversation far down the list (#132).** On macOS 27 Messages builds only the ~15
  sidebar rows near the viewport, and opening a conversation through `open imessage:` does not scroll its row
  into view, so for a chat 54th of 397 no row was selected and Pin stopped with "0 conversations are selected
  in the sidebar". That was true on 27.0.1 as well as 27.2: #150's round trips used a chat already on screen.
  `imsg-read` now pages the sidebar from the top with its own `AXScrollDownByPage` action until the selected
  row is built, pins it, and pages the list back to the top. It still acts only on the row Messages reports
  selected, never on a name match; a list with no selected row anywhere ends with the same error as before.
  Verified on the 27.0.1 gateway with a DM 48th by recency: `--pin` exit 0 in 10 s and `--unpin` exit 0 in
  14 s, the other app stayed in front, and the pin list was back to its original five in order. A new test
  runs the real `SIDEBAR_JS` under bun against a sidebar that builds only nearby rows. Deploy:
  `bridge/mac/imsg-read` to the Mac.

- **A friend's shared city under their name (#152, thanks @mmdisbrow).** With `shared_city=on` in
  `bridge.conf` (off by default), an open direct conversation shows the city the friend shares with you
  through Find My, in place of their phone or email, in both the panel and the app. A location older than
  five minutes carries its age (`Portland, OR · 1 hr ago`), one older than 24 hours is hidden, and a person
  Find My matches but cannot place shows `Location unavailable`. On the Mac, `contacts` gains a bounded
  `shared-city` query (new sibling file `findmy_city.py`) that reads Find My's People list through the public
  Accessibility API, with the grant `imsg-read` already uses. It never prompts, switches tabs, selects a
  person, decrypts a cache or reads a message. Only the handle, a coarse city and two timestamps cross back to
  Linux, and the city lives in memory for at most five minutes. Identity is exact: the full phone digits or
  email, or the exact saved personal Contacts name with every same-name card holding that handle; anything
  ambiguous shows nothing. **Changed after review:** a stale row brings Find My to the front for two seconds,
  and Blip looks once a minute, so the first version would have done that every minute for a friend whose
  phone was off. The author's second round limits it to once per handle per 15 minutes (a private 0600
  `~/.blip/findmy-refresh.json` on the Mac holding SHA-256 handle hashes and attempt times; failed attempts
  count; a clock rolled back keeps the cooldown; corrupt or oversized state fails closed), and a Paused row
  never activates Find My at all. Checked before merging: the whole diff was read; 806 bun tests, the 41
  Mac-side tests and both QtTest view checks pass on the merged tree; `City.mjs` equals a fresh build of
  `city-policy.ts`; `.github/workflows/ci.yml` only gains the new test. NOT checked by Larry: the Find My
  window itself (the author reports macOS 27.2). Deploy: re-run `blip-setup` or `install.sh` on the Mac so
  `contacts` and `findmy_city.py` land, then add `shared_city=on`; `qs ipc call nixfred.blip citystatus`
  reports per-surface state with no names, cities or handles.

- **Pin and Unpin on macOS 27.2: the helper now finds Messages, and one limit is still open (#150
  follow-up, #132 reopened).** Running #150 on a real macOS 27.2 gateway (build 26B5091g) failed with
  `objectAtIndex: index 0 beyond bounds for empty array`. Over ssh on that build `NSRunningApplication` and
  `NSWorkspace` list only background apps (25 of them, no Finder, no Messages), so the by-bundle-id lookup
  came back empty; and JXA hands `count` back as a string, so the `count === 0` guard never fired.
  `imsg-read` now takes Messages' pid from `pgrep -x -U <uid> Messages` (exactly one process, or it refuses)
  and hands it to the JXA, which reads Accessibility by pid (that works over ssh), and every `count` goes
  through `Number()`. Two tests and three mutations pin it. **Still open:** on that gateway Messages renders
  only 15 sidebar rows, and `open imessage:` did not bring the row of a chat outside them into view (the
  test chat was 54th of 397), so nothing is `AXSelected` and Pin stops with "0 conversations are selected
  in the sidebar". No Pin has yet succeeded on a 27.2 gateway; a chat whose row is already rendered has not
  been tried. The pin list was identical before and after both attempts. Deploy `bridge/mac/imsg-read`.

- **Pin and Unpin work on macOS 27 (#132, #150, thanks @ianswope).** Messages on 27 dropped Pin and Unpin from the Conversation
  menu, so `imsg-read --pin`/`--unpin` found nothing to click. The sidebar still offers both, as
  Accessibility custom actions on the selected conversation: a row carries `Pin <short name>`, a pinned
  tile carries a bare `Unpin`, and both work with Messages in the background. After the menu, `imsg-read`
  now falls back to those actions. It asks only the sidebar list's own entries, and only the one Messages
  reports as selected, because a message bubble also offers a bare `Pin` (which pins the message). It
  goes through the Accessibility API from JXA rather than System Events: walking the same tree
  through System Events took 3 to 27 s, this takes about 0.4 s. The pin list trailed the action by 4.4 to 5.5 s, so a pin waits up
  to 15 s for it. Verified on a macOS 27.0.1 gateway: six pin/unpin round trips all verified, then the
  shipped script pinned and unpinned with exit 0, front app unchanged, pins left as they were.
  Checked again before merging: the JXA is a fixed script whose only argument is `Pin` or `Unpin` from a
  fixed table, so no message text or handle reaches it; all 20 bridge suites and 794 bun tests pass; and
  undoing the fallback, the longer pin wait, or the selected-only filter makes Ian's tests fail. The live
  round trip is Ian's, on 27.0.1; it has not been repeated on a 27.2 gateway.
  Deploy `bridge/mac/imsg-read` to the Mac (re-run `blip-setup` or `install.sh`).

- **The bar glyph is drawn like the stock bar icons (#153, thanks @jmeller).** The speech bubble sat
  visibly smaller than every other icon in the bar: Blip drew its glyph as plain body-size text, and Nerd
  Font glyphs carry padding inside the em box, while stock widgets hand their icons to `OpticalGlyph`,
  which scales the glyph's ink to `Style.bar.iconSize`. Blip now does the same. The iMessage blue when
  unread, the outline, filled and slashed states and the unread count are unchanged. **Changed in the
  merge:** on Omarchy 4.0.2 `OpticalGlyph` has no `paintedSize`, and a QML file that assigns an unknown
  property does not compile, so the PR as written took the whole widget off the bar there (Test Drive
  on 4.0.2: `Plugin widget nixfred.blip failed: Cannot assign to non-existent property "paintedSize"`).
  The optical glyph now lives in `OpticalBarGlyph.qml` behind a Loader, with the old plain text as the
  fallback. On 4.0.2 Blip is back on the bar with the old glyph and one warning in the shell log; with a
  4.5 `OpticalGlyph` the Loader is Ready and the bindings flow. Three new tests keep the assignment out
  of `BarWidget.qml`.

- **A green DM stays green when your own failed send is the newest row (#151, thanks @dimagrigorchuk).**
  When a contact moves from iPhone to Android, the Mac keeps the old iMessage chat row in the same
  conversation cluster. One send that went out as iMessage and failed (error 22) became the cluster's
  newest row, so `imsg chats` called the DM iMessage, `mergeChats` let that override the window's SMS
  answer, and every later send went out as iMessage and failed the same way. The list may now move a
  green DM onto iMessage only when its newest row is inbound, because our own send proves nothing. It
  is the mirror of the #97 guard. @ianswope reviewed it and checked the paths on both sides. Verified:
  791 bun tests pass, the new test fails when the fix line is removed, and `last_from_me` is a field
  `imsg chats` really emits. Not run: a live send to an Android contact.

- **Hide Alerts works on macOS 27 (#132, #149, thanks @ianswope).** Messages on 27 no longer records a mute in
  `chat.properties`: it keeps it in `com.apple.MobileSMS.CKDNDList` (`CKDNDListKey`, handle → expiry,
  `distantFuture` for "until I turn it back on"). Blip read only the old flag, so a 27 mute was
  invisible to the chat list, and a Hide Alerts that had worked was reported as "clicked but the
  conversation is not muted". The note above that Messages does not mute on 27 was this misreading.
  `imsg chats` now reads the DND list as well as the flag, and `imsg-read` verifies against it through
  `defaults export` (cfprefsd), because the plist file on disk trails the change by a few seconds. 27 also
  has no Show Alerts item: one Hide Alerts item toggles, so `--unmute` falls back to it, and
  `--mute`/`--unmute` now read the state before opening anything: already in place is success without
  touching Messages, and unknown clicks nothing, because a toggle clicked in the wrong state does the
  opposite. Verified on a macOS 27.0.1 gateway: mute, mute again, unmute, unmute again all exit 0 with
  the DND list agreeing each time and the front app unchanged, and a chat muted from the Mac that Blip
  used to list as unmuted now lists as muted. Pin on 27 is still open on #132. Deploy `bridge/mac/imsg`
  and `bridge/mac/imsg-read` to the Mac (re-run `blip-setup` or `install.sh`).

- **Hide Alerts is readable again on chats macOS 27 stamps with a year-1 date (#132, thanks
  @ianswope).** macOS 27 writes `upiExpiryDate` as Foundation's `distantPast`, two days older than
  the oldest date Python's `datetime` can hold, so the Mac's stock Python 3.9 refused the whole
  `chat.properties` dictionary and `alerts_flag()` answered "unknown". That chat could never be
  listed as muted, and Hide or Show Alerts on it could never be verified. Out-of-range dates in a
  binary plist are now clamped in place before the read, which moves no offset; nothing else about
  the blob changes. On a real macOS 27.2 gateway 164 of 3,309 chat rows were unreadable before and
  none after, with the muted count unchanged. The group-photo lookup reads the same blobs and gets
  the same fix. **Not fixed here:** Pin missing from the Conversation menu on macOS 27, and Hide Alerts
  itself. On a real macOS 27.2 Mac the Conversation-menu click is accepted but Messages does not
  mute: no flag is written and the menu still offers Hide Alerts afterwards (Ian saw the same on
  27.0.1). With the read fixed Blip now says "Hide Alerts was clicked but the conversation is not
  muted" instead of "cannot confirm". Both stay open on #132. Deploy `bridge/mac/imsg` to the Mac (re-run `blip-setup` or `install.sh`).

- **Right-click a photo to copy or save it (#146, thanks @coltonfitzgerald).** A picture in a conversation now
  has its own menu: Open, Copy image (the picture itself on the clipboard,
  the same path as Ctrl+C on a picture bubble) and Save image…, which fetches
  the full original, opens a file picker in Downloads with the attachment's
  own name, and writes a copy that never replaces an existing file. Media and
  PDF chips get Open and Save…; anything Blip would not open is not offered
  for saving either. The picker is `zenity`, as for Save vCard….

- **Allow desktop notifications from a conversation's menu.** Right-click a
  person's row or pinned avatar, or use the thread header's ⋯ button, to allow
  or stop Blip toasts without editing JSON. Changes use the existing allowlist,
  preserve unrelated entries, and leave messages and unread counts alone.
  Invalid configuration is reported rather than overwritten. Messages'
  **Hide Alerts** remains a separate Mac-side action.

- **Security-code toasts now fire for alphanumeric sender IDs (#143, thanks
  @edmooredop).** Outside the US most 2FA text arrives from a name rather than
  a number (`msverify`, `Google`, `HSBC`, `NatWest`). Blip read those as group
  chats and dropped the code before it reached the toast. A conversation whose
  chat is the sender's own handle is now treated as a sender for codes. Groups
  are still never offered a code, and nothing about sending changed: an
  unknown id shape is still never a DM target.

- **`blip-setup` finishes when the Mac's login shell is fish (#144, #145,
  thanks @jaredmoody).** sshd runs the remote command under the Mac user's
  login shell, and fish rejects `${SSH_CONNECTION%% *}`. With `set -e` the
  wizard stopped after installing the Mac tools but before the dedicated key
  reached `authorized_keys`: `blip-check` was green and the bridge failed with
  `Permission denied`. The Mac now returns the plain variable, which every
  shell accepts, and the first field is trimmed on the Linux side. Not yet run
  end to end against a fish Mac with the patched wizard; the author reproduced
  the failure and enrolled the key by hand.

- **"Mark all read" is there when Blip says ALL CAUGHT UP.** Under the default
  `push_read=all`, reading a conversation in Blip clears Blip's dot and tells your
  iPhone nothing, so the phone could show unread dots beside a caught-up Blip,
  and the one gesture that reaches the phone was hidden (the button, and the `a`
  key, only worked while Blip counted an unread). They now work whenever the Mac
  can be told, and are hidden only with `push_read=off`. Right-clicking the bar
  icon always did this. To sync every conversation as you read it instead, set
  `push_read=thread`.

- **A host's ssh agent can no longer defeat the confined key (#140, John
  Zetterman).** ssh offers agent-held keys before keys read from disk, whatever
  `-i` says. If your `ssh_config` named an agent key for the Mac, that key
  logged in instead of `blip_ed25519`, the forced command was skipped, and the
  bridge ran with a full shell; `blip-setup` also reported "did not confine"
  over a correct `authorized_keys`. Every ssh call that uses the dedicated key
  now passes `IdentityAgent=none`. `blip-setup` now also stops when `bun` is on
  your shell's PATH but not on the PATH the bar sees (the graphical session
  never reads your shell rc), and prints the symlink that fixes it.

- **Seven fixes from a whole-project review (#141).** A muted conversation no
  longer flickers back into the badge when its messages leave the window. A
  security code older than five minutes, and a link you already read on your
  phone, are no longer offered after a long sleep. Sending "ok" twice no longer
  looks like it was lost. File names with a tab or newline reach the Mac
  intact. Clicking a notification from a phone-number conversation opens it.
  `blip-setup` with no terminal stops with an explanation instead of dying
  silently. A restarted bridge daemon stops when the bar loses leadership.

- **A send waits for the Automation prompt (#131, David Benedic).** `imsg-send`
  waited only 15 seconds for Messages, shorter than the Automation Allow
  prompt, so a first send died before anyone could click. It now waits 150
  seconds, the same budget as the rest of the bridge, and a timeout exits with
  one sentence that says to allow Automation on the Mac. Re-run `blip-setup`.

- **A monitor that sleeps off DisplayPort no longer crashes Hyprland a second
  way.** When the only monitor disappears, Hyprland reports its workspaces with
  no monitor until it comes back. Blip saw the monitor change, tried to move its
  window back home onto one of those workspaces, and Hyprland 0.56 segfaulted.
  Now Blip moves the window only while a real monitor exists and the target
  workspace sits on one; when the monitor returns, the window goes home as
  before.
- **Search no longer drops a reply that matches your own (#126, Greyforge
  Labs).** In a group, your "yes" and another member's "yes" in the same
  second came back as one hit, and a note to yourself could show as incoming
  depending on which copy the Mac returned first. Search now uses the same
  echo rules as the conversation view, and a note to yourself that iCloud
  re-synced as several copies is one hit, from you.

- **Opening a chat moves the sidebar highlight.** Clicking a conversation no
  longer leaves the keyboard cursor on a different chat. In the app window,
  the displayed conversation keeps a separate selected fill regardless of
  mouse hover, editor focus or list order. A pending sidebar preview is
  cancelled when a conversation is explicitly opened.

- **Voice messages play.** An iPhone voice message ("Audio Message.caf") arrived
  with no MIME type in chat.db, only Apple's type code, so Blip saved it as a
  `.bin` and refused to open it. The Mac bridge now fills a missing MIME from
  that code, and Blip turns the CAF into Ogg Opus with ffmpeg, which the
  default player opens. Re-run `blip-setup` so the Mac's `imsg` picks this up.
  Audio plays with no window (mpv opened an empty black one); click the chip
  again to stop it.
- **Conversation menu.** Right-click is Pin / Unpin, Mark as Unread or Mark as
  Read, and Hide Alerts / Show Alerts. Pin, alerts, and read-state click
  Messages' own menu (DMs). Hide Alerts also stops Blip's own toasts for that
  chat; the conversation stays in the list. Pin and alerts count as done only
  when Messages' own records confirm them across the whole conversation (both
  handles of a merged DM); an unreadable record is a failure, never success.
  Opening a DM to pin or mute it puts back an unread that opening it read, and
  focus returns to the app you were in. Mark as Unread, pin, and alerts stay on direct
  messages. A group read still reaches the Mac through
  Messages' groupid link. Mark-all-read stays on the list, the `a` key, and
  the bar right-click.
- **Blue dots follow Messages' `is_read`, not only the read cursor.** Mark as
  Unread can leave `last_read_message_timestamp` ahead of a row that is still
  unread. The dot follows the newest inbound `is_read=0`, including a reaction.
  The header and the bar badge count conversations, not messages.
- **Read sync retries until the Mac agrees.** A read or unread click is saved
  before the push and retried with backoff. `read_state.py` is the shared
  metadata snapshot, including manual unread below Apple's cursor and merged
  phone/email DMs. Re-run `blip-setup` so the Mac picks up `read_state.py`.

- **The persistent channel is safe to leave running.** Review fixes on top
  of the channel below, before it ships. The socket lives in
  `$XDG_RUNTIME_DIR/blip` (or a `/tmp/blip-<uid>` tree this user created
  0700), and both sides verify owner, mode and no symlinks before use: a
  socket another local user planted is never sent a request and never
  believed. The daemon answers only its own uid. Every wait on the Mac has a
  12 s deadline: a link that goes silent costs one deadline, then that ssh
  session is killed and its slot freed, and ssh's keepalives watch the idle
  channel; at most four requests queue, the rest fall back at once. The
  channel applies `hide_spam` / `hide_unknown` exactly as the shim does,
  re-read on every request, so the fast path no longer shows conversations
  the slow one hides. Group clusters, pins and Contacts names on the Mac
  re-read when what they come from changes, including edits Contacts has
  not yet checkpointed out of its WAL, where a group merged after the channel
  started used to stay split. A refused `bridge.conf` exits 78 as promised.

- **The conversation list stopped scanning the address book.** With startup
  amortised, what was left was compute — and `chats` was spending 104 ms of
  every request resolving names, because a handle with no exact last-ten key
  fell back to comparing it against all 442 saved numbers. 298 conversations
  meant 60,112 comparisons. They are bucketed by their last seven digits now,
  which is sound rather than lucky: the matching rule only ever matches when
  one number is a suffix of the other with a seven-digit floor, so the last
  seven always agree. Checked against the old full scan over all 750 distinct
  handles in a real chat.db: identical answers, zero mismatches.
  Group clusters and pins are memoised too, against the chat table's shape and
  the pinning plist's mtime rather than chat.db's — which changes on every
  message and would have cached nothing during the busy minute that matters.
  Opening a conversation is 83 ms now (223 ms before any of this), a poll
  39 ms (160 ms), a deep poll 342 ms (707 ms).

- **`blip-bridged` applies the shim's path allowlist before it starts a
  channel.** When the dedicated key is absent it interpolates `python` and
  `remote_bin` into a remote shell command, the same way the shim does. A
  malformed or hostile `bridge.conf` is now refused (exit 78) instead of
  reaching that string — the same regexes, the same threat the parsed shim
  was meant to close.

- **A persistent channel to the Mac.** Even with the probe gone, every query
  still paid ~90 ms before it read a row: ssh, `blip-dispatch`'s Python start,
  `imsg`'s own, and opening a 218 MB chat.db — for SQL that takes about a
  millisecond. `imsg serve` now answers many requests on one long-lived
  process with chat.db already open, and `blip-bridged` on the Linux side
  keeps two of those channels up (two, because Blip refreshes the list and
  reloads the open conversation in parallel, and a single channel would queue
  the reload behind a 259 ms `chats` call). The bar widget starts it, on the
  leader bar only, exactly as it already runs the push watcher — which is why
  Blip still needs no daemon of its own.
  It is an accelerator and never a dependency: no socket, no socat, a daemon
  that died mid-request, a frame that will not parse — anything at all — and
  the ordinary one-shot ssh path answers instead. The channel carries
  read-only queries only; attachments and avatars stream binary and would park
  it behind a 100 MB photo, and `watch` blocks by design, so those stay
  one-shot. Message text still rides stdin rather than argv.
  Measured end to end: opening a conversation 223 → ~105 ms, a poll 160 →
  ~36 ms, a deep poll 707 → ~370 ms.

- **The bridge stopped paying a toll on every call.** Blip felt subtly laggy
  rather than slow, and measuring said why: nothing was slow, everything paid
  startup. A bridge call cost ~133 ms while the SQL underneath ran in about a
  millisecond — 16 ms ssh, ~25 ms for `blip-dispatch`'s Python start, ~20 ms
  for `imsg`'s, 27 ms to open a 218 MB chat.db. On top of that the shim fired
  a *second* full ssh round trip before every call, purely as a connectivity
  probe: 41 ms, a third of the total, to turn a transport failure into a
  friendlier sentence. ssh already reports that as 255 and every caller in
  Blip has always treated 255 exactly like 69, so the probe is gone and the
  real call carries the news; the `69 → Blip greys out` contract is unchanged.
  That also retires the trap it came with — the probe had to be `ssh -n` or it
  ate stdin and silently emptied `--file-stdin` payloads.
  The push debounce came down from 250 ms to 60 ms. It is paid on every
  received message *and* on every send (Messages writing the row is itself a
  chat.db change), and at 250 ms it was more than twice the cost of the 116 ms
  fetch it was coalescing; a burst still costs one fetch. The post-send reload
  fell from 600 ms to 250 ms, now a fall-back for when the watcher is down
  rather than the mechanism.
  Measured, warm: a bridge call 132 → ~95 ms, opening a conversation 223 →
  ~185 ms, a poll 160 → ~118 ms, a deep poll 707 → ~590 ms.
  Two things measurement talked us OUT of: replacing `cmd_chats`' 300-query
  N+1 with one window function is slower (70 → 107 ms; the per-chat lookups
  are indexed), and bundling the deep poll's three calls into one would be
  undone by the persistent channel coming next.

## 2.6.2 — 2026-09-26 — scrolling that fits your mouse, pins that stay pinned

- **A pinned group whose id changed stays in Favorites.** Messages re-keys a
  group now and then, and its pin keeps the old iCloud group ids, which match
  no chat row any more. The phone and the Mac still showed the pin; Blip
  quietly dropped it. The Mac bridge now resolves pin ids through chat.db's
  `chat_lookup` table, the same mapping Messages uses. Re-run `blip-setup` so
  the Mac's `imsg` picks this up.

- **Opt-in glide for mouse-wheel notches (#115, Guido Jouret).** With
  `smooth_scroll=on` in `bridge.conf` a notch glides to its place over 180 ms
  (OutCubic) instead of landing at once; a notch that arrives mid-glide moves
  the target rather than restarting the easing, so a fast spin never loses
  distance, and any other write to `contentY` (keys, paging, the bottom-stick,
  a touchpad) cancels it. Touchpads are never animated. OFF by default: the
  two earlier animated schemes collapsed under MX Master hi-res floods, and
  this one is unproven on that mouse; `status` shows `smooth_scroll=on` while
  it is on. The PR shipped it on by default with a shell.json switch; the
  merge made it a bridge.conf key, off, like every other knob.

- **One wheel notch scrolls one notch, not half a screen.** The conversation
  and the thread list multiplied every wheel event by 4.5 (a standard notch,
  angleDelta 120, moved about 540 px) and touchpad deltas by 3, on top of the
  scroll factor the compositor had already applied. Both now apply the delta
  as delivered, so the system scroll setting decides the speed;
  `wheelMultiplier` / `touchpadMultiplier` on the view default to 1.0.
  **And a knob for wheels whose one click is several notches:** an MX Master
  4 sends four notches per click, so at 1:1 one click still moved 480 px in a
  609 px window (measured on the raw evdev stream, 2026-09-25). `scroll_gain=`
  and `touchpad_scroll_gain=` in `bridge.conf` (0.05–10, default 1, re-read on
  save) multiply the wheel's and the touchpad's delta separately; `status`
  reports the live value. `scroll-gain.ts` is the parser's tested twin.

- **Turning the monitor off no longer crashes Hyprland.** With the app window
  open, powering the only monitor off (or a monitor that drops off DisplayPort
  when it sleeps) took the whole session down. Qt swaps the lost output for a
  nameless 0x0 placeholder screen, Omarchy builds a bar on it, and Blip's widget
  on that bar crowned itself leader and restored the app window. Hyprland 0.56
  segfaults mapping a floating window with no output. Now nobody leads while
  there is no real screen; the leader on the monitor that comes back restores
  the window as before.

## 2.6.1 — 2026-09-20

- **A second monitor's bar icon works on a development shell too.** Blip's bar
  has one copy per screen, only the first owns the panel, and the others hand
  their clicks and hotkeys to it by running `qs -p <shell> ipc call`. That path
  was written with the shell's stock location baked in, which is correct on a
  normal install and wrong the moment the shell runs from a checkout (`omarchy
  dev link`): the forward found no matching instance, exited, and the shell
  still reported the summon as a success, so clicking the icon or pressing the
  hotkey on any screen but the first did nothing at all and said nothing. It now
  asks Quickshell where the running shell actually lives, which is the stock
  path on a stock box. Affects every forward, including the double-click app
  window, `goto`, refresh and mark-all-read, not only the popout.

## 2.6.0 — 2026-09-19 — codes that fill themselves, senders you can save

- **A window you move stays where you put it.** Sending the Blip window to
  another workspace worked for about 400 ms and then it flew back. Blip watches
  Hyprland for a deliberate move so it can save that workspace as the window's
  home, but it compared the window's own address (`0x5b1604b31bf0`) against the
  address in the event (`5b1604b31bf0`, no prefix) as plain text, so the two
  never matched. Every move you made was therefore filed as a stray remap and
  undone, and the window could never leave the workspace it first opened on.
- **Clicking the Blip icon on a second monitor opens the popout there.** The
  panel is owned by the bar on the first screen, and a click anywhere else was
  forwarded to it without saying where it came from, so the popout appeared on
  monitor one no matter which icon you clicked. The click now carries its
  screen and the panel is re-anchored to the bar you actually used.
- **`SUPER+CTRL+<n>` opens the Blip popout on a multi-monitor bar.** Omarchy
  sends a panel hotkey to the widget on the focused screen, but only the
  leader (first screen) owns a panel, so on any other screen `open()` did
  nothing — silently, no `summon:` warning, the shell counts it as success.
  A follower now forwards to the leader by IPC the way a click on its icon
  does, through a new open-only verb `openon <screen>` (a hotkey that means
  "open" must not close an open panel, which `toggleon` would), and the
  leader re-anchors to the asked-for screen so the popout appears under the
  focused bar instead of wherever it was last anchored. `close()` on a
  follower forwards too.
- **Security-code autofill fills in Zen and Firefox.** "Fill code" did nothing
  there: Gecko's accessibility layer reports success from `set_text_contents`
  but writes nothing, and the helper never checked, so the failure was silent.
  It now re-reads the field, and if it is still empty types the code through the
  same Hyprland key path Chromium already uses. A write that did land is left
  alone, so digits are never entered twice. Checked on a live sign-in page in
  Zen 1.22.2b.
- **The app window opens where you are.** Blip remembers a home workspace so
  the window goes back there after the screen idles off, but it claimed that
  home from wherever the window happened to land, and then restored onto it
  even when that workspace no longer existed: Hyprland created it and took you
  there. With a workspace compactor running (empty workspaces disappear and the
  rest are renumbered) that turned Super+M into a window that opened, flew to
  another workspace, resized and vanished. Now only a deliberate move claims a
  home, and a home that no longer exists is ignored rather than recreated.
- **Save an unknown sender as a contact.** Review the sender, type a name,
  confirm the fields, and a new card is created in Contacts on the Mac. It only
  ever creates: there is no edit and no delete. It refuses when a matching
  contact already exists, reads the saved card back and compares it before
  reporting success, and needs the conversation's own handle to be the phone or
  email you are saving. Requires Contacts access on the Mac, which it asks for
  the first time you use it; without it the feature reports unavailable and
  nothing is written. Re-run `blip-setup` so the Mac gets the new tool. See
  docs/SAVE-CONTACT.md. Thanks @Kb2uka (#91).
- **`bin_dir=` really moves every shim now.** Exact-card details and vCard
  export still called `~/bin/contacts` directly, so with the shims moved
  elsewhere both features failed while everything around them worked. Found by
  @Kb2uka while rebasing #91, along with the reason our guard test missed it:
  it matched only double-quoted paths and two of the tool names.
- **A read push now counts the whole conversation, not one chat row.**
  `imsg-read --chat` verified itself against a single `chat_identifier`, so
  when Messages had split a conversation across rows — a re-keyed group keeps
  its retired row, a merged 1:1 keeps a phone row beside an email row — an
  unread on an alias made the count read zero. The push then printed
  `nothing unread` and exited 0 without touching Messages, and a partly
  cleared cluster reported success. It now scopes the count to the cluster
  through `imsg`'s `chat_cluster_ids()`, the same rule the sidebar, pins and
  `thread --chat` already follow. Hit `push_read=thread` hardest, where it
  looked like a push that simply never arrived. Reported and fixed by
  @ianswope (#107, #108).

- **Reading a group in Blip can now clear it on your phone too.** Per-thread
  read push was DMs only, because a group's identifier has no `imessage://`
  form. Messages accepts its own deep link instead, `imessage:open?groupid=`,
  so with `push_read=thread` a group you read here is marked read on the Mac
  like any DM. The bridge addresses the group by its opaque identifier and
  never by whoever spoke last, serialises Messages selection and menu clicks
  behind an owner-only lock so two reads cannot cross, refuses to click when
  the URL fails or Messages has no window, and puts the app you were using
  back in front afterwards. Default policy is still `all`. Re-run `blip-setup`
  so the Mac picks up the new `imsg-read`. Thanks @jondkinney (#106).
- **A source-routing seam, and nothing else changes.** Every spawn that is about
  one conversation — loading a thread, catch-up rows, a read push, an avatar, a
  file send and a text send — now asks `source-id.ts` which bridge answers for
  that conversation id. Stock Blip has exactly one source, the Mac, and every id
  resolves to the same shim in `bin_dir` with the same arguments as before, which
  the tests pin. It exists so a fork can add a second messenger by adding one
  entry to `EXTRA_SOURCES`; iMessage remains the only source Blip ships, tests
  and supports (#70).
- **`bin_dir=` in `bridge.conf`.** The Linux-side shims (`imsg`, `imsg-send`,
  `imsg-read`, `contacts`) no longer have to live in `~/bin`. Set
  `bin_dir=~/.local/bin` (or any plain absolute path; `~` and `$HOME` expand)
  and `blip-setup` installs them there, and every spawn — the collector, thread,
  search, attachments, avatars, contacts, sends and the `imsg watch` channel —
  looks there. `BLIP_BIN_DIR` does the same for one `blip-setup` run and is
  written back to `bridge.conf`. Unset, nothing changes: `~/bin` as before.
- **A read dot no longer comes back while the badge says zero.** Reading a
  conversation clears its dot immediately and remembers that for 60 seconds. If
  that memory expired before the collector confirmed the read, the next
  identical poll matched a stale no-op cache, so the badge updated while the
  list kept showing the conversation as read, or the dot returned on its own.
  The no-op check is now derived from the model actually on screen.
  Thanks @damonjanis (#101).
- **A read push is only reported as done when the Mac agrees it is done.**
  `imsg-read` exited 0 when the Mac's unread count merely moved (3 to 2 counted
  as success) and when chat.db could not be read at all, so a partial or
  unverifiable push looked clean in `push-read.log`. It now waits out the same
  bounded settling window for a real zero in the scope it was asked about, and
  exits 75 with a reason otherwise. A missing menu item still succeeds when the
  database says the conversation is read. Consequence worth knowing: a message
  arriving during the three-second settle makes that push report failure even
  though it cleared what it could. Nothing retries; the exit code is recorded
  and the next mark-all clears the rest. Thanks @damonjanis (#102).
- **One never-opened unread no longer slows every poll.** The ledger has to
  cover every outstanding unread so a message deleted or read on another device
  is reconciled, but that boundary was collapsed into one global minimum and
  handed to the preview window, so a single dot nobody ever opened set the fetch
  depth for every poll: 150 rows doubling to 8192 across that many sequential
  ssh calls, for as long as it sat there. A 45-day-old dot cost 6 bridge calls,
  4798 rows and 3.18 s against a 6 s timer. The window now stops at the
  watermark and each conversation the window missed gets one bounded fetch of
  its own, oldest first, four per poll. A conversation the fetch cannot verify
  keeps the count it had, so a real dot is never dropped. Measured here with a
  six-week-old dot: 1.8 s to 0.63 s per poll, same unread count.
  Thanks @ianswope (#98).
- **A blue 1:1 is not turned green by Blip's own last send.** `mergeChats`
  used to overwrite the window's send service with the chat-list row, which
  is the cluster's newest bubble — including ours. One green send then made
  every later send green, even when every inbound row was iMessage. The list
  may still move a DM onto iMessage; it may not move one off. Thanks
  @ianswope (#97).
- **`prefer_imessage=on` keeps mixed 1:1s on iMessage.** Separate from the
  list overwrite: last-inbound RCS/SMS in a DM that already had iMessage
  still made the next send green. Opt in with `prefer_imessage=on` in
  `bridge.conf`. A successful iMessage anywhere in the loaded window wins, a
  never-iMessage green thread stays green, and a failed iMessage to a phone
  still flips to SMS. Off by default. Groups still send by chat id.
- **A Send Later message shows as Scheduled, not sent.** Messages writes a
  scheduled message into chat.db the moment you queue it, dated at the time it
  will go out. Blip showed it as already sent, made it the conversation's
  newest message (a thread jumped to the top of the list with tomorrow's
  date), and opening that thread would have set its read mark a day ahead,
  hiding every reply until then. The bridge now flags a waiting Send Later
  (`schedule_type` 2, `schedule_state` 2), the bubble reads "Scheduled for
  Sep 17 2:00 PM" in your own time zone, and it never counts as the newest
  message or moves a watermark or read mark. Once it sends, it is an ordinary
  message. Found on macOS 27; Send Later itself dates from macOS 15, so older
  Macs had it too. Re-run `blip-setup` so the Mac picks up the new `imsg`.

- **Fill a security code beside the field.** `otp_autofill=on` offers incoming
  codes through a Blip prompt using native Linux accessibility, including
  separate digit boxes. The prompt shares Blip's fonts and colors, falls back
  to the top right when field bounds are unavailable, and expires after five
  minutes. No browser extension or clipboard is needed.
- **Right-click a message to quote it.** Replying to something further up the
  conversation used to be hidden behind Shift+Page Up, then Ctrl+R. Right-click
  on a message now offers Quote and reply and Copy message; right-click on a
  link or its preview offers Open in browser, Copy link and Share link. Quoting
  puts the quote above whatever you had already typed and never sends. It is a
  plain "> quote", not an Apple inline reply thread. Right-click on text no
  longer copies instantly; Copy message is one item away. Thanks @jefehoser (#94).
- **Super+M no longer closes the wrong window.** The shortcut picked the first
  window whose title merely started with "Blip", so a focused browser tab or
  editor called "Blip documentation" got closed instead of Blip opening. It now
  matches only the real app, the way the window already identifies itself.
  If you copied the Super+M binding from the README, replace it with the
  updated example; updating the plugin does not change your Hyprland config.
  Thanks @jefehoser (#93).
- **Waking the laptop no longer replays the night's messages as toasts.** Nothing
  polls while the machine sleeps, so the watermark stood still and every
  allowlisted message that arrived meanwhile toasted on wake, one
  `notify-send` at a time, up to twenty, even ones already read on the iPhone.
  The badge already ignored those (`isUnread` honours Apple's read flag);
  `selectToasts` now does too. A bridge too old to report `read` toasts as
  before. Reported by @mwhuss (#89), fixed by @ianswope (#95).
- **The app window stays on its workspace after idle.** Walking away used to
  remap Blip onto whichever workspace was on screen. A user move is still the
  new home; a screensaver or display-off remap is sent back quietly.
- **GIFs move.** An animated GIF arrived as a still, and did so twice over. The
  inline-preview path asks the Mac to resample every image with sips, which
  flattens an animation to a single frame — a 1.4 MB GIF reached Linux as a
  198 KB JPEG, the motion gone before the panel ever saw it. Animated formats
  now skip that path and cross as their own bytes, into the same cache slot a
  click uses. And a QML `Image` paints one frame whatever you hand it, so
  animated attachments render through `AnimatedImage` instead; stills stay on
  `Image`, which is what applies `autoTransform` (the EXIF fall-back for
  anything cached before orientation was baked in at fetch time). Only the
  active renderer loads, so no photo decodes twice, and the decode is still
  bounded in both axes. GIF dimensions now come off the header too — they read
  0×0 before, leaving the bubble nothing to size itself from.
- **A message can carry several files.** Dropping five photos on a
  conversation attached one and threw the other four away without a word: the
  drop handler read `urls[0]` and the draft was a single path. Drafts are a
  list now — drag-and-drop takes every file, `/attach` and Ctrl+V add to it,
  and each chip has its own ✕. They ship one part per file in the order you
  queued them, with the caption on the first only (repeating it would post the
  same sentence five times), and the service is captured when the batch starts
  so switching threads mid-send cannot push a later part onto a different one.
  A part that fails stops the batch and leaves the rest attached, saying how
  many, rather than making you work out which of five went out. Capped at ten
  files, because a stray drop of a folder should be refused and not become
  eighty sends. Chips are one per row, like the received ones — a row of N
  sums its implicit widths and drags the whole column off the panel.

- **Time crosses the bridge as UTC.** Stamps used to arrive as the Mac's naive
  wall clock ("2026-09-07 14:33:12") and were compared against the Linux
  clock — the same string only while both machines sat in one timezone. A Mac
  an hour ahead put every read mark ahead of every message, so nothing ever
  counted as unread; an hour behind and the backlog re-toasted. And once a
  year, in the DST fall-back hour, the Mac's own clock repeated itself: two
  messages an hour apart carried the SAME stamp, so ordering, the watermark
  and "newer than the mark" all quietly stopped meaning anything for that
  hour. The bridge now emits ISO-8601 UTC (`2026-09-07T18:33:12Z`), which is
  monotonic and whose lexical order is chronological order — the property
  every ledger, sort and watermark in Blip was already assuming. Local time
  became a display concern: bubbles, day dividers, "Today"/"Yesterday" and
  read receipts are rendered in the READER's zone, so a day still breaks at
  your midnight and not at Greenwich's. `imsg`'s own plain-text output keeps
  the Mac's clock — a person reading `imsg recent` wants the time they
  remember. Upgrading migrates the marks in `state.json`, and stamps from a
  Mac still on the old bridge are normalised as they come in, so a
  half-upgraded pair keeps working instead of silently going quiet.

## 2.5.0 — 2026-09-13 — photos at once, and sends that stay put

- **Sending a link no longer opens the share sheet** (#54, @jondkinney). A
  sent URL used to pop the QR / copy / LocalSend sheet over the conversation
  as soon as it went through. The sheet now opens only when you ask for it.
- **Contact photos stop reloading every time the window opens.** The app
  window is rebuilt on every SUPER+M and kept its photo map to itself, so it
  started empty and asked again for every picture, one `bun` process at a
  time. Worse, it asked with `--retry`, which ignored the "no photo" marker
  outright: every photoless contact (251 of 318 on the dev box) went back to
  the Mac, ~170 ms of ssh each, on every open — about 45 s of photos
  trickling in. Now the map lives on BarWidget (`avatarCache`, paths only),
  one `avatar.ts --batch` answers the whole sidebar (disk first, the Mac only
  for misses, stopping once the Mac is unreachable), and `--retry` trusts a
  "no photo" marker for 15 minutes, so a picture someone just set still turns
  up.
- **A long draft scrolls back with the mouse wheel** (#62, @apexbenny). The
  compose box grows to five lines and then scrolls. Since 2.4.0 it follows the
  caret, so you no longer type blind past line five, but the earlier lines of a
  long draft could only be reached with the arrow keys. The wheel now scrolls
  the draft, 1:1 like the conversation, and a draft that fits passes the wheel
  on.

- **`blip-setup` no longer dies at "Press Enter" when stdin is a pipe** (#71,
  @ianswope). Eight `ssh` calls ran without `-n` and drained the script's
  stdin, so the prompt hit EOF and `set -e` exited 1 — after the Mac install
  and key enrolment had already succeeded, which read as a failed setup. A
  test now fails on any remote-command `ssh` in the wizard without `-n`.
- **README says how to remove Blip, and what it leaves behind** (#74, @ianswope).
  Plugin, the four `~/bin` shims and their `.pre-blip.<epoch>` backups,
  config/state/cache, the dedicated ssh key, `~/.blip` and the confined
  `authorized_keys` line on the Mac. The `~/.ssh/config` Host block and the
  `sshd-keygen-wrapper` privacy grants are left as deliberate, optional steps.

- **A copied security code no longer lingers in `/proc`** (#73, @ianswope).
  `copycode` handed the digits to `wl-copy` through an environment variable,
  and `wl-copy` stays resident to serve the selection, so the code sat in its
  `/proc/<pid>/environ` for as long as the clipboard held it — past Blip's
  five-minute window. It now goes to `wl-copy` on stdin.
- **A failed send keeps its bubble and says why** (#50, @jondkinney). A text
  Messages rejected used to vanish on the next reload. It now stays in the
  conversation marked Not Delivered with a short reason, and two sends in the
  same second no longer erase each other. Still memory-only, never on disk.
- **The composer is accessible, checks spelling, and keeps its arrow keys**
  (#51, @jondkinney). Screen readers see a named multiline field; misspellings
  are underlined from a local Hunspell check (optional; the draft travels on
  stdin, never argv); Left/Right/Up/Down edit the draft instead of leaving it,
  and PageUp/PageDown step through the history bubbles.
- **The bar panel is resizable and remembers its size** (#52, @jondkinney).
  Drag the corner grip; the size persists, capped at 500 px wide and 80 % of
  the display's height. The list header is one compact row — Blip, status,
  version, then the controls — with an outlined search icon; conversation rows
  get their separators back and 40 px avatars.
- **`Ctrl+1`–`Ctrl+9` open your pinned conversations, and there is a back
  arrow** (#53, @jondkinney). Works while typing; empty slots are ignored. The
  conversation view shows a visible back button in place of the Esc label.
- **Unnamed groups are named after their people and get a composite avatar**
  (#55, @jondkinney, plus a follow-up). A group with no title shows "Ann, Bob &
  Cy" instead of an opaque id, and up to four participant photos or initials
  share one circle in the list and the pins. Custom group photos still win.
  The fallback was unreachable at first — `imsg chats` reports the raw chat id
  as the name — and is fixed so it actually runs.
- **Contact review grows up** (#59, #60, #61, @jondkinney). Duplicate scans
  go past 200 contacts in bounded batches and page every finding. An exact
  source card opens in a full read-only view; right-click a field to copy it,
  or Ctrl+C a selection. Copy or save the card as a `.vcf`, named after the
  contact, into a folder you choose. Nothing is ever written to Contacts.
- **The app window comes back on its own workspace, without stealing focus**
  (#48, @jefehoser). After a shell restart an open window is recreated where
  it was, quietly; a closed window stays closed.
- **`blip-check` no longer fires a consent prompt you did not ask for** (#36, reported by @jacobaross).
  The optional read-push probe talks to System Events, which pops its own
  Automation prompt, and on macOS 26.6.2 that grant could not be switched back
  off. It now runs only with `--markread`. Re-run `blip-setup` so the Mac picks
  it up.
- **Every `Text` sink declares `textFormat: Text.PlainText`** (#72, @ianswope).
  Eleven labels in `BlipView.qml` fell back to Qt's `AutoText`, which renders
  anything that looks like markup as rich text. Nothing reached them with a
  `<` today; a UI test now fails on any `Text`/`TextEdit` without a format.

- Read-only contact review opens directly from conversations. Inspect matching
  source cards and open an exact card in Contacts on Mac. A bounded duplicate
  scan reuses results only while the handle set and Mac fingerprint match.
  Configuration remains in `bridge.conf`; no preferences system or saved
  display-name overrides are added.
- **`hide_spam` / `hide_unknown` in `bridge.conf`.** The iPhone Messages badge
  ignores conversations Apple filed under Spam (`chat.is_filtered = 2`) and
  Filter Unknown Senders (`= 1`). Blip read the same `chat.db` and counted
  them, so the bar could show 3 while the phone showed 0. Set `hide_spam=on`
  and/or `hide_unknown=on` to drop those chats at the Mac query — no sidebar
  row, no unread, no toast. Default is off (previous behaviour). The mute list
  is still the knob for a sender who is *not* in those folders. A capped
  catch-up no longer restores hidden chats onto the unread ledger (that
  would pin every later poll at 8192 rows and keep the old badge). Re-run
  `blip-setup` so the Mac `imsg` and the Linux shim pick up the flags.

- **`blip-setup` pins the dedicated key to this machine over Tailscale.** The
  key was confined to the bridge tools but accepted from any address, so a copy
  of the key file still reached your messages. Over Tailscale the enrolled line
  now carries `from=<this node's Tailscale addresses>` beside `restrict` and
  `command=`, and a leaked key file is refused from anywhere else. Over a LAN,
  where an address can change, the key stays unpinned (`docs/SECURITY.md` shows
  the manual pin). A re-run replaces the key's line, so a changed address is one
  re-run away.

- **The lists page from the keyboard.** `PgUp`/`PgDn` select the row at the
  edge of the view and then move a screen per press, `Home`/`End` take the
  first and last row — in the thread list, the search hits and the
  new-message picker, in the panel and the window. Omarchy's own lists bind
  the same four keys. In the panel, list-mode focus now sits inside the view
  so the keys the PanelKeyCatcher does not claim reach it.
- **The window's sidebar previews on the cursor.** Rest the arrow keys on a row
  for a beat and the right pane shows that thread, the way Messages' sidebar
  does. Focus stays in the list and the thread is *not* marked read; Enter, a
  click or typing commits it. `→` steps into the compose field, `←` from the
  start of the text steps back. Leaving the list for the search or new-message
  field ends the preview, and the sidebar holds still while the pane fills or
  empties. The bar panel is unchanged.
- **A reaction on a note to yourself shows.** The self-thread stores each
  message twice, and Messages attaches a tapback to whichever row the reacting
  device considers the message; folding the two rows into one dropped the
  other row's tapbacks. The kept row now carries both.
- **Reactions on pictures show.** A message that is only a picture (or a file)
  has no text bubble, and that is where the tapback pill lived, so a reaction
  on a picture was never seen. The pill now sits on the picture or chip itself.
- **`spell=` in `bridge.conf` picks the spelling dictionaries.** The checker
  from 2.4.x asked Hunspell for `en_US` only, so a draft in any other language
  was underlined word for word. `spell=en_US,nb_NO` checks against several at
  once, `spell=off` turns it off; the default is unchanged.
- **List rows follow the theme's hover colour.** The thread list, pins, search
  hits and new-message hits highlighted with a hard-coded 8 % foreground; they
  now take Omarchy's `hover-cursor-fill-alpha` / `hover-cursor-color`, like the
  conversation's bubble cursor already did. Default themes look the same.
- **Secondary text reads right on light themes.** Timestamps, previews and
  labels dimmed with `Qt.darker`, which on a light theme made them *heavier*
  than the messages (Catppuccin Latte: 10:1 against 7:1 for the text itself).
  They now dim by alpha, as Omarchy's own placeholder text does. Dark themes
  look the same.
- **Stickers show.** Messages files stickers (Memoji, Genmoji, sticker packs)
  under `StickerCache/`, not `Attachments/`, and the bridge's path guard knew
  only the latter — every sticker anyone sent came back as "attachment path
  escapes the Messages store". The guard now admits that directory too, with
  the same resolve-then-check, regular-file and size rules. Re-run
  `blip-setup` so the Mac `imsg` picks it up.

## 2.4.0 — 2026-09-08 — read it from the keyboard, send without the wait

- **Reading a conversation can now clear it on your phone.** `push_read` in
  `bridge.conf` gained a documented middle setting and a status surface. The
  default, `all`, pushes to the Mac *only* on the mark-all gesture — so reading
  one thread in Blip cleared its dot here and left the iPhone badge alone,
  which looked exactly like a broken push. `push_read=thread` also pushes each
  DM you open (groups have no `imessage://` form, so they still need mark-all).
  A per-thread push now fires only when that run actually turned unread into
  read: every poll while a thread is open carries its readChat, and pushing on
  each one meant five ssh round trips a minute, four of them "nothing unread",
  each pulling Messages to the front of the Mac. `status` reports the live
  policy as `read_push=`, and the field that used to read `push=` is now
  `watch=` — it was always the message watcher, never read-pushing, and the
  collision is what made this undiagnosable.

- **Pinned avatars no longer grow on the first cursor move.** The tiles were
  measured before the grid had its width, and the layout kept that small size
  until the next relayout; the size is now a layout hint, so they render at
  full size from the first frame.
- **Drafts survive a thread switch.** Text typed but not sent is now kept per
  conversation as you move between threads and restored when you return; the
  panel and the app window share the same drafts. In memory only, so no message
  text lands on disk. Sending, or clearing the field, drops that conversation's
  draft.
- **The keyboard cursor scrolls the list.** j/k and the arrow keys could walk
  the selection below the visible rows — thread list, search hits and the
  new-message picker alike — while the list stayed put. The cursor row now
  registers itself and every move keeps it inside the viewport, with the
  helper Omarchy's audio and Tailscale panels use (a multi-section Column has
  no `positionViewAtIndex`); rows answer "am I the cursor?" with one string
  compare instead of scanning every thread per row per keypress. The cursor
  stops at the first and last row instead of wrapping. Up from the first row
  scrolls to the top and focuses the search field; Down in an empty search or
  new-message field returns to the list at its first row; Esc out of a field
  or a conversation returns to the row you were on. `/` and `n` scroll to the
  top too — pressed deep in the list they used to focus a field that was out
  of view. The app window (SUPER+M) had no list navigation at all, so Up/Down
  and Enter walk the list there as well while no editor has focus.
- **Sending is instant.** Enter used to mean "sending…" under an unchanged
  compose field for about three seconds: the ssh hop, osascript, a fixed
  1.5 s wait for Messages to write the row, then a thread reload. Now the
  bubble is drawn as Enter is pressed, captioned "Sending…", the field clears
  at once, and a second message can follow without waiting (text sends
  queue). The in-flight sends ride every reload on stdin (`--pending-stdin`,
  never argv); `thread.ts` keeps each bubble until its row appears and
  resolves it by text and time, so an early reload cannot make it blink.
  A failed send takes its bubble down, puts the words back in the field and
  says why. Post-send reloads no longer flash "loading…".
- **One card saved twice is one person.** Two Contacts cards in the same
  source sharing a number are still two people when their names differ — but
  "Mom ❤️" and "Mom❤️" (a space, a capital, a compatibility form) are a
  duplicate, and the bridge read them as ambiguity: the most talked-to
  conversation in the list was a bare number with no photo. Names now compare
  spelling-insensitively within a source, and every duplicate is a photo
  candidate. A stranger's SMS that Messages filed under "Filter Unknown
  Senders" showed its chat id, `+1818…(filtered)`; the list shows the number.
  A photo Messages in iCloud has not brought to the Mac yet (`filename` NULL
  in chat.db) said "no such visible attachment"; the Mac now says it is not
  downloaded yet, and a clicked chip shows that reason.
- **Omarchy's panel hotkeys reach Blip.** `omarchy-shell shell toggle
  nixfred.blip` and `SUPER+CTRL+<n>` did nothing — the shell logged "summon:
  no live bar widget": the bar looks a panel up through `open()`, `close()`
  and an `opened` property, and the widget had no `opened`. One readonly
  property, the same line Omarchy's clock and weather widgets carry; the
  README shows the stock `o.bind` for it. The ⇱ tooltip and the security-code
  toast no longer name SUPER+M and Super+Shift+V: both are bindings the README
  asks you to add yourself, and Omarchy's own tooltips name no keys. Opening
  the app through IPC `app` (the SUPER+M bind) now closes the popout the way
  double-click and ⇱ always did; the two surfaces are the same view.
- **Read history from the keyboard.** In a conversation, `↑`/`↓` from an empty
  compose field — or from the first / last line of a draft — select a bubble:
  newest first, kept in view, drawn with the
  list rows' fill — and `↓` past the newest or `Esc` drops the selection and
  returns to the bottom; `PgUp`/`PgDn` select the topmost or bottommost visible
  bubble and then move a screen per press, with text in the compose field too
  (`Shift+PgUp`/`Shift+PgDn` for one bubble at a time);
  `Home`/`End` select the oldest and newest bubble (from a draft, once the
  caret sits at its line's edge). The mouse wheel and the
  keys share one helper, so the bottom-stick that gates the deferred push
  reload behaves the same either way. With text typed the arrows and Home/End
  keep moving the caret inside the draft. On the selected bubble, `Enter` opens its attachment
  or link, `Ctrl+C` copies its text — or the picture itself, with its own
  MIME type, when the bubble is only a picture — and `Ctrl+R` quotes it into
  the compose field as `> …`; iMessage's inline reply is not reachable
  through the bridge, so the quote is a plain one. The status line under the
  compose box keeps its height when empty, so "copied" and "sending…" no
  longer shove the conversation, and only failures are red. Enter on a link
  opens the share sheet, not the browser: the sheet names the host, and it
  takes the keyboard (1–3, arrows, Enter). A sheet that opened by itself waits
  a moment before Enter counts, so an Enter meant to send never opens the link
  that just landed. A message with several links offers them all, whether
  sent, received or opened with Enter, and ←/→ step through them.
- **Full audit (four Codex gpt-6-astra auditors, one per area), thirty-eight
  verified fixes.** Forty findings, each checked against the code before
  anything changed; two ruled out. The ones worth naming: an unmapped media
  MIME kept the *sender's* file extension, so "evil.desktop" with an image MIME
  reached `xdg-open` — the extension is ours now, `.bin` when unmapped; search
  text rode argv on both machines and now goes stdin end to end; a message
  dated tomorrow became the global read mark and suppressed every toast until
  then; `blip-setup` accepted a host beginning with `-` and ran ssh without
  `--`, so `host=-Fssh_config` reached ssh as an option; the demo harness would
  `rm -rf` whatever `BLIP_DEMO_HOME` pointed at, and now refuses anything
  without a marker file it wrote itself, `$HOME` and the repo outright; a
  crafted app-card archive cost about a billion decoder iterations; and the
  consent probes still cut macOS's Automation prompt short at 20 and 60
  seconds, which TCC records as a denial.

- **The panel and the app window agree about links, and Esc no longer eats a
  draft.** Esc over the share sheet used to clear the compose field underneath
  it, overlapping QR jobs published the wrong image, and a security code could
  outlive its five minutes in the toast path.

- **A long draft scrolls instead of typing off the bottom.** The compose box
  caps at five lines and clips, but a `TextArea` follows its caret only inside
  a `Flickable` — anchored to fill the clipped slot it kept laying text out
  below the visible area, so past the fifth line you were typing blind.

- **IPC `window` could never report a window it had just shown.** `ensureWindow()`
  defers the real `visible = true`, so the handler read a property that had not
  settled and answered "window hidden" on both paths. It reports what it did now.

- **`goto` refuses an id that is not one.** `goto ""` opened a nameless thread
  with no header that nothing could send to — a script with an unset variable
  is how you get there. The share sheet also outlived the conversation it
  belonged to: it opens by itself on an arriving link, and nothing dismissed it
  when you navigated, so it floated over the next conversation offering a QR
  for a link no longer on screen.

- **The demo harness renders on the overlay layer** and no longer shares the
  real runtime directory, so making the README screenshots cannot touch your
  contacts dump, drafts or QR files. `undefined/st.json`, a test artifact
  committed at 2.2.0, is gone from the repo.

- **Bug hunt (Codex, gpt-6-astra), fourteen fixes.** A 2FA code was written
  to Omarchy's on-disk notification history — the daemon persists every
  displayed toast regardless of the `transient` hint — so the toast now says a
  code arrived and the digits stay in memory; the message's own preview toast
  is dropped too; clicking an older code toast copies *that* code, not a
  newer one; "code for card 1234 is 987654" no longer picks 1234. A third
  Contacts card with the same number could resurrect a name two cards had
  already made ambiguous; a nearer source's suffix match could put its photo
  on a conversation named after another source's exact card. A re-keyed group
  showed only its newest row's history (9 rows from the Mac, 6 shown), and
  reading it left the alias rows' unread to reappear. One dropped orphan row
  in a full page stopped the unread catch-up early. Link-preview URLs rode
  argv and were stored in the cache; a server that sent headers then stalled
  the body parked the whole preview queue. The unsend flag never reached the
  collector's plain poll. A second monitor's right/middle click started a
  second collector. `install.sh` fired the Automation prompt before the
  wizard's "be at the Mac" pause; re-running setup wiped hand-set
  `bridge.conf` keys; setup said "bridge is up" after three failed grants.

- **Pinned groups and merged DMs follow Messages again.** A re-keyed group's
  pin stays on a retired chat row's `group_id`, so matching only the live row
  dropped it from Favorites. A merged 1:1 (phone SMS + email iMessage) split
  into two threads, with the pin stuck on the stale SMS handle. `chats` now
  matches pins against every id in the cluster, 1:1s that share a `group_id`
  fold like re-keyed groups, and the thread loader keeps alias rows.

## 2.3.3 — 2026-09-05 — blue bubbles, and reads that reach your phone

- **The Messages Automation prompt gets the time it needs.** `blip-check` gave
  Messages 25 seconds and moved on; macOS gives its Allow prompt about two
  minutes, and an unanswered prompt is recorded as a *denial* (`auth_reason 9`,
  Prompt Timeout) — which on macOS 26 the System Settings switch may then
  refuse to flip back on (#36). The probe now waits 150 s and says beforehand
  that the prompt will appear on the Mac's screen; `blip-setup` sends you to
  the Mac before firing it. Recovery for a Mac already in that state is in the
  README (`tccutil reset AppleEvents`, then re-run at the Mac's screen).
- **Security codes, the macOS way.** A text that carries a one-time code —
  "Your verification code is 483920", Google's "G-482913", the origin-bound
  `@example.com #493857` line — now toasts the code as it lands. Click the
  toast to copy it, or press a key (`typecode` over IPC; Super+Shift+V in the
  README's binding) and Blip types it into whatever has keyboard focus, the
  way macOS offers a code from Messages to Safari's login form. The detector
  wants a trigger word (code, passcode, PIN, OTP, verify, confirm, sign in…)
  and picks the 4–8 digit token nearest it; money, percentages, phone numbers
  and URLs never qualify, nor does anything from a group or the self-thread.
  The code is held in the widget's memory for five minutes and nowhere else —
  not state.json, not argv, not the notification daemon's on-disk history
  (the toast is transient). Typing goes through Hyprland's `send_key_state`,
  the same path as Omarchy's universal paste, because a virtual keyboard's
  digits merge with the modifiers still held from the hotkey and became
  Super+Shift+<digit>. Both verbs sit behind `automation=on`.
- **Blue bubbles.** Your messages are iMessage blue with white text on every
  theme. They followed the Omarchy accent, which is red on several themes —
  and red bubbles read as failed sends. The unread dot on the bar icon is the
  same blue. Foreground and background still come from the theme.
- **The icon's unread dot is iMessage blue, always.** It followed the Omarchy
  theme accent, which on several themes is red — a red dot on a messaging icon
  reads as an error, and red belongs to alerts. Blue bubbles, blue dot.
- **Contacts saved without a country code get their name and photo.** The
  bridge matched phone numbers on their last ten digits, which is a whole
  national number in North America and nothing anywhere else: a card saved
  as `123 45 678` never met the handle `+4712345678`, so that person — the
  owner's own card included — showed as a bare number with initials. When the
  exact key finds nothing, `imsg` now matches the way Contacts does: the Mac's
  region fills in the missing country code (`calling_codes.py`, generated from
  libphonenumber), and two numbers are the same when the calling codes agree
  and one national number ends with the other — a saved trunk zero
  (`07700 900123`) included. A North American card shorter than ten digits is
  missing its area code and is refused rather than guessed. The exact key
  still decides first, so nothing that resolved before changes. Mac side:
  re-run the install one-liner so `~/.blip/bin/imsg` picks it up.
- **iMessage-app cards read as text instead of a replacement character.**
  Ask to Buy requests, Fitness sharing, Find My and other app cards store
  U+FFFD as their message text and the real content in an MSMessage payload.
  Blip showed the � — or an empty bubble — in the conversation, the list
  preview and the toast; on one family database that was 254 messages. The
  bridge now returns the payload's `ldtext`, the sentence Messages itself
  shows when the app cannot render the card, falling back to the card's
  caption and then the app's name. Link cards are unchanged. Mac side:
  re-run the install one-liner so `~/.blip/bin/imsg` picks it up.
- **Unsent messages are tombstones again, not empty bubbles.** On macOS 26 an
  Undo Send no longer sets `date_retracted`; Apple records it as an edit —
  `date_edited` stamped, body cleared, the withdrawn parts listed as `rp` in
  `message_summary_info`. The bridge read only the date columns, so every
  unsend since January arrived as an empty bubble tagged "Edited". It now
  reads the summary blob too: `rp` means unsent (and not edited), `ec` means
  a real edit as before, and the old `date_retracted` path still works on
  older Macs. In the conversation with yourself, where every message lands
  twice, the withdrawn copy now wins over its echo instead of being folded
  away as transport noise. Mac side: re-run the install one-liner so
  `~/.blip/bin/imsg` picks it up.
- **No more nameless conversation at the top of the list.** Deleting a
  conversation removes its chat row, but Messages in iCloud keeps the message
  rows, and some arrive with no handle either. Grouped by their empty identity
  they became one thread with no name and no number that could not be opened.
  Rows with neither a chat nor a handle are now dropped where messages enter
  the collector; rows with a handle are untouched, since some SMS senders only
  ever exist that way.
- **A pinned conversation shows its unread dot.** Pinned threads render only
  in the favourites grid — the list below is the unpinned ones — and 2.3.1
  removed the count under each tile, which left a bold caption as a pinned
  conversation's only unread signal. One unread in a pinned group produced
  badge 1 and "nothing new in the app". The tile now carries the same blue dot
  the list rows do, at the top-left of the circle like Messages, with a ring so
  it reads on a photo.
- **Reads actually reach the Mac now.** `imsg-read` clicked Messages' *Mark
  All as Read* and trusted the menu item's enabled state: disabled meant
  "nothing unread", exit 0. But AppKit only validates an app's menus while it
  is the active app — with Messages in the background, *every* Conversation
  item reads disabled, even with the menu forced open. So every push since
  2.3.0 was a silent no-op unless you happened to be using Messages at the
  time: Blip cleared, the phone kept its badge, nothing said why. `imsg-read`
  now counts what Messages itself considers unread in `chat.db` (inbound rows
  newer than the chat's own read cursor, which is what the Dock badge follows)
  before and after the click; when the menu is dormant it activates Messages
  for 0.7 s, clicks, hands focus straight back to whatever was in front, and
  exits 75 with a reason if the count did not move. Verified end to end: 1 → 0
  on the Mac, Dock badge gone, previous app restored in under a second.
  `imsg-read --status` reports "ready but dormant" with the count when a push
  would currently do nothing.
- **A failed push leaves evidence.** The collector fires `imsg-read` detached
  and exits before it finishes, so a failure used to be indistinguishable from
  success. Each push now records its exit code and `imsg-read`'s status line
  in `~/.local/state/blip/push-read.log` (0600, last ~100 lines, never any
  message content).

- **Group photos show up as photos again.** Messages stores a group's picture
  on an announcement row (`item_type = 3`). The bridge hides those rows so
  they never become empty unread bubbles, and the photo lookup joined through
  that same filter, so every group with a real picture fell back to a letter.
  The lookup now reads the raw message table (and `groupPhotoGuid` when the
  attachment's filename is blank), and streams a 512px JPEG so a multi-megabyte
  PNG still fits the Linux cache. Groups that only have Messages' member
  collage still show initials — that collage is not a stored image.
- **A photo you just assigned is not stuck as a letter.** The first ask
  remembered "no photo" for a day, and the window remembered the letter for
  the rest of the session, so a group picture or Contacts card set a minute
  later never appeared. The UI now re-asks (skipping that marker), and
  reopening the panel retries any letter.
- **Blip text can be larger than the rest of the shell.** `ui_font_size=14`
  in `bridge.conf` is bubble text in pixels (9–24). Caption and labels keep
  the same proportions. Unset, Blip still follows Omarchy's type tokens.
  This does not change the bar, GTK apps, or terminals.

## 2.3.2 — 2026-09-04

- **A mute list, for the texts nobody opted into.** Political fundraising
  blasts — "the deadline is TONIGHT, rush $25, Reply STOP2END" — arrive from a
  short code that is different every cycle, so blocking the number is
  whack-a-mole. `~/.config/blip/mutelist.json` is the allowlist's mirror image
  in shape (`{ "mute": [...] }` or a bare array, re-read every poll, no
  restart) and its opposite in effect: a matched conversation is dropped
  before the unread ledger, the thread list and the toasts are built, so it
  cannot show, count, or interrupt. Entries match a handle or chat id exactly,
  or a phrase of two or more characters anywhere in an INBOUND message
  (`"ActBlue"`, `"WinRed"`, `"Stop2End"`) — the platform's name and the
  legally required opt-out footer both outlive the rotating number. One match
  mutes the whole conversation; quoting a muted phrase to a friend never mutes
  the friend. Nothing is deleted: the messages stay untouched on the Mac.

- **Your own address book decides who someone is.** Contact names were
  resolved by counting sources and taking the most common spelling, so a work
  Exchange account or a synced company directory holding thousands of rows
  could outvote the single card you typed yourself. Sources are now ranked
  rather than tallied — your local "On My Mac" store first, then your own
  iCloud, then anything synced — and the most common spelling only breaks ties
  within a rank. The same order now decides contact PHOTOS, which took
  whichever source came first alphabetically. Mac side: re-run the install
  one-liner.
- **The font is part of setup now, without shipping one.** Blip picks the first
  of SF Pro, Inter, then your theme font. `blip-setup` offers to install
  **Inter** (SIL OFL, in Arch's `extra`, drawn for exactly this job) and only
  points at Apple's own download page for SF Pro. **No font is carried in this
  repo:** SF Pro is Apple's and its licence forbids redistribution, which is
  also why the AUR package fetches it from Apple rather than mirroring it.

## 2.3.1 — 2026-09-03 — it looks like Messages now

- **Blip uses the font Messages uses.** Omarchy resolves its family to
  JetBrainsMono system-wide, so every label in the panel was monospace — the
  loudest remaining difference from Messages, more than any spacing. When this
  machine has **SF Pro Text** (the family Messages ships with, and one a Mac-
  themed Linux box usually already has), Blip now uses it for the sidebar,
  bubbles and compose box. `Qt.fontFamilies()` decides, so a missing family
  falls back to your theme font rather than to some arbitrary sans. Nothing
  changes for anyone without it. `ui_font=theme` in `bridge.conf` opts out.
- **The popout is 20% narrower** (440 → 352). Messages' sidebar is a narrow
  column.
- **Sidebar rows read like Messages**: previews wrap to two lines instead of
  eliding at one, the name is semibold always (unread is carried by the blue
  dot and blue timestamp), a slightly larger avatar, and row stamps follow
  Apple's rule — a clock today, "Yesterday", then the weekday for the past
  week, then a date. It was printing date-plus-clock for everything older than
  today, which is a mail-client habit.
- **No numbers under the pinned tiles**, and conversation rows are
  left-justified again: the 1–9 hint reserved a fixed-width column at the head
  of every row that stayed blank once nine pins owned the digits. `1`–`9` still
  jumps.

## 2.3.0 — 2026-09-03 — the contributors' release

- **Photos in a message stopped arriving once they were full-size.** Someone
  sending two pictures at once got two grey chips and no pictures. The cause
  was a cap measured against the wrong number: `sips` turns a 5.07 MB iPhone
  HEIC into a **7.80 MB** JPEG, so a photo could pass the 5 MB auto-fetch gate
  on its source size and then be rejected for exceeding the same 5 MB as a
  converted transfer — or fail the gate first and never be asked for at all.
  Both of a real two-photo message failed, one at each end.
  Now the Mac resamples an auto-fetch to 1600 px on the long edge (`imsg
  attachment --max-dim`), which is generous for a bubble that draws at 800,
  and those two photos arrive at 0.86 MB and 0.73 MB instead of 7.80 and 6.33.
  Previews live in their own cache slot (`<id>-prev-…`, always `.jpg` because
  they always are), so **clicking a photo still fetches the untouched
  original**. Applies to every image, not just HEIC: a 12 MP PNG was just as
  slow shipped raw. Mac side: re-run the install one-liner.

- **Your kids' contact lists no longer rename your contacts.** Family
  Sharing's "Manage Contacts" (Screen Time) mirrors each child's address book
  onto the parent's Mac as a separate Contacts store. Contacts.app keeps those
  out of All Contacts, but the bridge read every store on disk and let them
  vote on names — so with two sons, the number saved as "Monica Gamble" in
  your own contacts showed as "Mom" in every Blip thread, tile and group
  name, two votes to one. `imsg`, `contacts` and `blip-check` now skip stores
  whose account is flagged `isChildDelegate` in the Accounts database; a Mac
  where that database cannot be read behaves exactly as before. `blip-check`
  says how many child lists it ignored. Mac side: re-run the install
  one-liner. Names and photos that exist ONLY in a child's list fall back to
  the bare number, which is what Contacts.app shows you too.
- **Location-sharing notices no longer show up as empty unread messages.**
  Messages.app writes its own announcements — someone joined or left, a
  rename, location sharing started or stopped — into the message table with
  `item_type != 0`, and never marks them read. The bridge passed them through,
  so each one became an empty bubble that counted as unread forever and pulled
  its conversation to the top; an iCloud re-sync after a restart lands several
  at once. `imsg` now hides them at the source, next to Recently Deleted, so
  every query agrees. Group names are unaffected: rename rows are still read
  for that. Mac side: re-run the install one-liner so `~/.blip/bin/imsg` picks
  it up.
- **Clock and dates are yours to set.** Bubble times and read receipts were
  hardcoded 12-hour while the conversation list showed 24-hour — two clocks
  in one window, and no setting for either. Both now follow three Qt format
  strings on the widget's shell.json entry, the way Omarchy's clock takes its
  `format`: `timeFormat`, `dateFormat` (day dividers this year) and
  `dateFormatWithYear`. Unset, the time follows your locale and dates read as
  before, so nothing changes until you ask.
- **Jump to a conversation with 1–9.** Super+M then a digit opens that
  sidebar thread without Enter. The first nine rows (pins first) show the
  digit. A digit that cannot open a thread is typed, not eaten. Shifted
  number keys and a queued file with an empty caption stay in compose.
  (Johan Thorén)
- **Super+M keys, live search, and whole-word ranking.** The app window
  honors `n`, `/`, and Esc the way the popout does. New-message and `/`
  search as you type. Conversations match first, then messages. Whole-word
  hits (case-insensitive) rank above substrings, then by message time.
  `imsg search` also scans capitalized needles in `attributedBody`, because
  newer messages often have a null `text` column. (Johan Thorén)
- **Reads now reach the Mac, and your phone.** Blip's "mark all read" cleared
  the badge on Linux and nothing else; the iPhone kept its red dots. The old
  note called this impossible because `open imessage://<handle>` does not flip
  `is_read` — true, but Messages has a **Conversation ▸ Mark All as Read** menu
  item, and menu items are scriptable. `imsg-read` on the Mac clicks it, and
  the collector calls that after the local marks are committed. Verified by
  round trip on a real Mac: unread → Blip's mark-all-read → read, on both
  machines. Because it goes through Messages rather than writing `chat.db`, the
  change syncs to every device the way any read does.
  - Needs **Accessibility** for `/usr/libexec/sshd-keygen-wrapper` alongside the
    Full Disk Access it already had. `blip-check` reports it; without it
    everything else still works.
  - `push_read=` in `bridge.conf`: `all` (default — only the explicit
    mark-all-read gesture), `thread` (also every conversation you open), `off`.
    The default is `all` because `--all` provably does not disturb the Mac,
    while pushing one conversation has to open it, which pulls Messages to the
    front of whatever the Mac is doing.
  - **If you have read receipts turned on, senders will now see them.** That is
    what marking a message read means; it was previously impossible for Blip to
    do, and now it is not.

- **A re-keyed group is one conversation again.** Messages re-keys a group
  (a re-invite, an iCloud re-sync, a service move) by writing a NEW chat row
  with the same name and the same members — Messages.app shows one thread,
  Blip listed one per row ("2x Sportsball!", twice again as a pinned tile).
  The bridge now clusters group rows by (name, members), lists the row
  Messages is writing to now, sums the message count, names the older rows as
  `aliases`, and `thread --chat` loads every row so the history is whole. The
  collector folds threads, unread counts and oldest-unread stamps onto the
  live id, and caches the map in `state.json` so a shallow poll folds the same
  way. Apple agrees: the pinning plist's alias for one Sportsball! row points
  at the other row's original group id.
- **Group photos, and no more borrowed faces.** A group row bound its
  picture to whoever spoke last, so it showed that member's cached contact
  photo one minute and initials the next. Groups now bind to their own chat
  id and the bridge streams the group's own photo (`imsg avatar --chat <id>`,
  PNG/JPEG as-is, anything else through sips). Messages keeps that photo as
  an attachment whose name ends in `GroupPhotoImage`; the carrier message's
  `group_action_type` is 3 for photos set up to April 2025 and 1 after, so
  the lookup matches the FILENAME, not the action type, and searches every
  chat row of the conversation — a re-keyed group can keep its photo on the
  row Messages retired. Groups without one show initials.
- **"No photo" is remembered for a day, not a week.** A photo that appears
  later — a new group picture, a Contacts card, or a bridge fix that starts
  finding one — now shows up within a day instead of after the 7-day cache
  expired.
- **Every link gets its card, not just the ones Apple decorated.** Messages
  builds an `LPLinkMetadata` preview for some URLs and leaves most bare — on
  this Mac 7 of 27. For the bare ones Blip now fetches the page itself and
  builds the same card from its Open Graph tags: picture, title, description,
  host. The fetch happens on the Linux box, never the Mac; http(s) only, at
  most three redirects, and a host resolving into your LAN or to a cloud
  metadata address is refused, so a link from a stranger cannot make Blip
  probe your network. Cached for a week (a page with no card, for a day) under
  `~/.cache/blip/linkpreview`. `link_previews=off` in `bridge.conf` turns it
  off. A message that is only a URL shows just the card, like Messages.
- **The share sheet opens itself for a link, sent or received.** Send a
  message containing a URL and the sheet comes up on it; a link that ARRIVES
  does the same — but only onto a Blip surface that is already open, because
  Omarchy runs `focus_on_activate=false` and a bank alert must not throw a
  panel over full-screen work. One sheet, the newest link only, and each
  message fires exactly once through a persisted `link:` ring, so a catch-up
  after sleep cannot stack modals and yesterday's links never pop tomorrow.
  The self-thread never triggers it.
- **Open the app from the panel.** A ⇱ button beside ＋ in the panel header
  opens the full app window, the same thing SUPER+M does.
- **Share sheet for links.** Right-click a link in a bubble, or a link card,
  and Blip opens a sheet: open in browser, copy, a QR code your phone can
  scan, and "send to a device" through LocalSend — Omarchy's own share sheet,
  fed the way `omarchy-menu-share clipboard` feeds it. The URL travels on
  stdin to qrencode and to the temp file; left-click still opens the link.
- **Pinned conversations, mirrored from Messages.** The Mac's ordered pin
  list (`com.apple.messages.pinning.plist`, `pD.pP`) rides along on the
  `chats` call and Blip renders those conversations as avatar tiles above the
  list, in Messages' order. Read-only: Blip has no pin control and writes
  nothing back. (Erik Zachrisen, #11) Follow-ups on main: groups are pinned
  by their chat.db `group_id` / `original_group_id`, not the chat identifier,
  so pinned groups resolve too; the reader uses the ordered list (with the
  `pZ` alias map) instead of every string in the file, which had ranked a
  group ahead of every DM; and j/k highlight a pinned tile — the cursor walks
  pinned threads first and had no visible position on them.

## 2.2.3 — 2026-09-02

- **Received bubbles showed a lighter square in the tail corner.** The
  "tail" was a second translucent rectangle drawn over the corner, so the
  14 % fill composited twice. The corner is now squared with Qt 6.7
  per-corner radii and the extra rectangle is gone. (Adam Gamble, #10)
- **iPhone photos rendered on their side — inline AND in the viewer.** A
  camera photo stores its rotation as an EXIF orientation tag, and `sips`
  keeps that tag when the bridge converts HEIC to JPEG — so the pixels
  arrive landscape with a "rotate 90°" note that Qt only honours on request
  and imv (Omarchy's default viewer) never does. Two fixes: every `Image` in
  the conversation sets `autoTransform: true`, and `fetch.ts` now bakes the
  orientation into the cached JPEG losslessly with `jpegtran` (libjpeg-turbo,
  already on every Qt box) — colour profile kept, EXIF dropped so nothing
  double-rotates. Files cached before this release stay as they were; clear
  `~/.cache/blip/att` to re-fetch them upright. (Adam Gamble, #9)

## 2.2.2 — 2026-09-02

- **Group sends failed with -1728 on Macs that keep one chat row per
  service.** A group that moved between iMessage, SMS and RCS leaves several
  `chat` rows sharing one identifier; only one holds messages. `imsg groups`
  returned all of them, the empty shell sorted last and overwrote the live
  guid in Blip's group cache, and AppleScript could not resolve it. The bridge
  now keeps one row per identifier, newest first. Mac side: re-run the install
  one-liner so `~/.blip/bin/imsg` picks it up. (tolewis, #8)

## 2.2.1 — 2026-09-02

- **Short-code SMS threads opened empty.** Georgia Power (99123), 878478 and
  every other 5–8 digit sender showed in the list but loaded zero bubbles:
  the thread loader's CLI convenience turned any bare digits into an E.164
  number ("+99123"), and 2.2.0's exact chat-id query correctly found nothing.
  Only a full number (10+ digits) is "+"-prefixed now, in `thread.ts` and in
  the IPC `goto` alias. Short codes go through verbatim. Tests for both.
- **App window fills like other Omarchy windows.** The 0.70 backdrop alpha
  assumed Hyprland blur, which stock Omarchy 4.x ships off — the wallpaper
  showed through the Super+M window. Now `color: Color.background`, like the
  shell's dev gallery, with Hyprland's default-opacity rule doing the rest.
  (Johan Thorén, #7)

## 2.2.0 — 2026-09-02 — verified fixes

The war-room judge panel re-ran against 2.1.6 (three lenses per finding):
11 earlier fixes confirmed closed, 17 findings confirmed open. This release
fixes 13 of them; the rest stay listed in ROADMAP.md.

**Multi-monitor.** Omarchy builds one bar — and one Blip widget — per
screen. Only the widget on the first screen now polls, watches, toasts,
owns the app window and answers IPC; the others show the badge from
`state.json` and forward clicks to it. (Previously: N pollers, N ssh
watchers, duplicate toasts and windows.)

**Sends.** SMS/RCS conversations go out on their own service instead of
silently as iMessage (text and files). A refused send now shows the Mac's
reason ("message too long", "not authorized"…) instead of "exit 1".

**Reads.** The app window marks a conversation read only while it is the
focused window — visible on another workspace no longer clears dots.
Mark-all-read / middle-click / IPC refresh keep the full list when a
surface is open (a shallow run used to collapse it to the preview window).

**Correctness.** A DM loads by exact chat id (`thread --chat`) so a
contact's group posts no longer eat the history window. A DM is persisted
as a "self chat" only after two independent same-second twins, not one
coincidence. Failed-send toasts fired every poll for 15 minutes because the
dedupe ring dropped their `fail:` prefix on load.

**Robustness.** A `bun` that cannot start is reported as such (not "Mac
unreachable"); the offline poll backs off to 30 s; the push watcher's
liveness timer arms at start.

**Config.** `country_code=` in `bridge.conf` for numbers typed without a
country code outside North America.

**Docs.** README no longer promises a headless Mac without a logged-in
session; the last real-looking number left the code; a duplicated README
block removed.

## 2.1.6 — 2026-09-01

- **Duplicate toasts fixed.** The bridge now emits each message's ROWID and
  the toast key no longer includes the text: Messages can land a row before
  its decoded body, and a timestamp slightly ahead of the Linux clock kept
  the message above the watermark, so the same message toasted twice.

## 2.1.1 – 2.1.4 — 2026-09-01

- **Links open and come to the front.** Clicks were reaching `xdg-open`
  all along; Omarchy's `focus_on_activate=false` left the tab on the
  browser's workspace. Blip now focuses the browser after opening. (2.1.4)
- **Text selection + Ctrl+C in bubbles** — the conversation Flickable was
  grabbing every drag. (2.1.1)
- **Contact names regression** — one person across several Contacts
  sources ("Rob" / "Robert") is not a collision. (2.1.2)
- Repo scrubbed of maintainer machine names, a real group name, absolute
  paths. (2.1.3)
- README Install rewritten around `omarchy plugin add … --enable`, with
  notes for humans and for AI agents; `AGENTS.md` added. (2.1.4)

## 2.1.0 — 2026-09-01 — war room

Ten expert-lens reviewers swept the repo after the DHH retweet; 114
findings, the clear ones fixed here, the rest on the roadmap.

**Fixed — correctness**
- Attachment-cache eviction had silently never run since 1.9.4 (a missing
  `statSync` import threw inside the LRU). 500 MB cap is real again.
- A DM thread admitted that person's messages from *group* chats.
- Catch-up fetches could exceed Bun's default 1 MB `spawnSync` buffer and
  fail sticky; all bridge calls now allow 64 MB.
- A timed-out `imsg` (Mac asleep behind a live ssh mux) read as a bridge
  bug; it now reads as "Mac asleep" and greys the icon.
- Bridge errors show the *last* stderr line (Python puts the cause last),
  not "Traceback (most recent call last):".
- `state.json` is fsync'd before rename (a power cut no longer resets every
  read mark). Cache temp names carry entropy (no EEXIST after pid reuse).
- Link cards: `$null` titles, URLs with `(…)` (Wikipedia), and userinfo
  host-spoofing handled. Inline-reply snippets respect Recently Deleted.
- macOS 12 and earlier: `imsg` no longer dies on the missing
  Recently-Deleted table.
- Avatar initials for whitespace-only names; non-ASCII attachment names
  survive sanitizing; sent files keep their extension.
- `wait_for_copy` matches only attachment rows newer than the send
  (same-name re-sends no longer confuse it); a send whose copy was never
  observed is kept in `~/.blip/sent` instead of deleted an hour later.

**Fixed — security / privacy**
- File-send captions no longer appear in any process's argv
  (`--caption-stdin`). A cut ssh stream can no longer deliver a truncated
  file (`--file-bytes N` is enforced on the Mac).
- Cache file extensions follow the gated MIME type, not the sender's
  filename (`xdg-open` dispatches on extension).
- `tcc-check` removed from the confined key's allowlist.
- `blip-setup` no longer `source`s `bridge.conf`, no longer echoes a message
  body into the terminal, guards the `authorized_keys` append with a
  newline, keeps a hand-set `automation=` on re-run, drops the ssh master
  before re-checking grants, and names a missing Xcode CLT instead of
  misdiagnosing Full Disk Access. `install.sh` fails loudly on the CLT stub.
- Consent banner prints only on a TTY (recipients no longer reach journald).
- A real phone number and email were removed from a public test fixture.
- Transient bridge failures no longer write a 7-day "no photo" marker.

**Changed**
- Users' dashes are sent as typed (`--keep-dashes` everywhere).
- `xdg-open` and the window-state writer run detached (a blocking handler
  or a mid-write hide could swallow later clicks / the hidden state).
- IPC `compose` refuses when the popout is closed.
- The shim's offline message includes the ssh reason.
- `sync-bridge.sh` stages upstream copies beside locally-modified tools
  instead of overwriting them.
- Tests are isolated from the developer's real caches (`bunfig.toml`
  preload sets `XDG_CACHE_HOME`).

## 2.0.4 — 2026-09-01

**Fixed**
- `blip-check` probed a single, unordered Contacts source; a stale CardDAV
  `.abcddb` sorting first produced a false "contacts ❌ — grant Full Disk
  Access" during `blip-setup` even though contacts and avatars worked. It now
  probes every source like the `contacts` tool does and fails only when none
  opens. First outside contribution — **@jethrojones** (#2). Thank you.

**Repo**
- CI on every push and PR (bun test, Mac tools byte-compile, shellcheck),
  CONTRIBUTING, issue/PR templates, security policy, GitHub Releases.

## 2.0.0 — 2026-08-31

The "complete for Fred" release: everything on the roadmap that makes Blip
feel like Messages, plus the hardening a stranger needs.

**Added**
- Contact photos in the sidebar (`imsg avatar` streams the Contacts
  thumbnail; cached 7 days under `~/.cache/blip/avatars`, negative-cached).
- Rich-link cards: URL messages render title / summary / preview image /
  host, click opens the link; a message that is only the URL shows just the card.
- Unread count in the app window title (`Blip (3)`).
- App window: real gutters, no hero chip, looser sidebar (1.9.3, 1.10.1).
- Dedicated ssh key confined on the Mac to the five bridge tools
  (`blip-dispatch`), with its own ControlMaster socket (1.10.0).
- `automation=` switch in `bridge.conf` gating IPC send/read (1.10.0).
- `blip-check` on the Mac + honest failure states in the panel (1.9.0).
- Sent files are kept in `~/.blip/sent` so your own photos stay showable (1.11.0).

**Security / privacy** (Codex audit, `docs/SECURITY.md`)
- Message text never travels in argv on either machine (`--text-stdin`,
  `--text-stdin-bytes`, `osascript` script on stdin) (1.9.4, 1.11.0).
- `bridge.conf` is parsed, never sourced; host validated; `ssh --` (1.9.4).
- Only media/pdf/text attachments reach `xdg-open`; auto-fetch has a hard
  transfer cap; cache refuses symlinks; catch-up fetch bounded (1.9.4).
- Contact names keyed by the last ten digits never pick the wrong person (1.9.4).

**Fixed**
- SUPER+M dying after every plugin update: Omarchy hot-reload leaves the
  old widget answering `qs ipc` (reported upstream, omacom/omarchy#9533);
  the keybind now decides from Hyprland's client list (1.10.1).
- A hidden FloatingWindow is recreated, never re-shown (Quickshell never
  re-maps it) (1.8.3, 1.10.1).
- Four QML-invariant tests had silently failed since 1.8.0 (1.11.0).

## 1.0.0 → 1.8.x — 2026-08-31

Attachments in and out, tapbacks, read receipts, inline replies, edits,
search, new-conversation composer, reply-from-toast, real-time push, the
app window, one-source bridge (`bridge/`, `blip-setup`), failed-delivery
flags, scroll that works. See `git log` — every commit carries the story.
