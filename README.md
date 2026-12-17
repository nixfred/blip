<p align="center">
  <img src="docs/blip-hero@2x.png" alt="Blip: iMessage. On Linux. For real." width="920">
</p>

<h1 align="center">Blip</h1>

<p align="center">
  <b>iMessage. On Linux. For real.</b><br>
  Read, send, group chats, blue dots, desktop toasts — from an Omarchy bar widget.<br>
  Your Mac does the talking. Your Linux box does the living.
</p>

<p align="center">
  <img alt="version" src="https://img.shields.io/badge/version-3.0.0-0a84ff?style=flat-square">
  <img alt="Omarchy" src="https://img.shields.io/badge/Omarchy-plugin-5fd7ff?style=flat-square">
  <img alt="QuickShell" src="https://img.shields.io/badge/QuickShell-QML-0a84ff?style=flat-square">
  <img alt="bun" src="https://img.shields.io/badge/bun-TypeScript-f9f1e1?style=flat-square">
  <a href="https://github.com/nixfred/blip/actions/workflows/ci.yml"><img alt="Continuous integration" src="https://github.com/nixfred/blip/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <img alt="license" src="https://img.shields.io/badge/license-MIT-lightgrey?style=flat-square">
</p>

---

> ### ⚠️ You need a Mac. That is the whole trick.
> Blip does **not** reimplement iMessage. Apple's protocol only runs on Apple
> hardware, so Blip uses a Mac you already own — any Mac signed into your
> Apple ID, awake and reachable over SSH — as the gateway. The Linux side is a
> thin client. **No Mac, no Blip.** When the Mac sleeps, Blip dims and waits.

<p align="center">
  <img src="docs/img/app.png" alt="The Blip app window: conversation list on the left, thread with a link card, reply, attachment and read receipt on the right" width="920">
</p>

<p align="center">
  <img src="docs/img/panel.png" alt="The bar popout: pinned conversations as tiles above the thread list" width="330">
  &nbsp;
  <img src="docs/img/panel-conversation.png" alt="A conversation in the bar popout: two photos from one message, both inline, and a read receipt" width="330">
</p>

<p align="center">
  <sub>
    Every screenshot is the real client rendered against invented people —
    <code>scripts/demo/blip-shots</code> points the shipping code at a fake bridge, so
    nothing here is anyone's conversation. Numbers are in the 555-0100 range
    reserved for fiction. The link card is a real fetch of a real public page.
  </sub>
</p>

## Blip 2.3

Blip went public on 2026-08-31 and has moved fast since, much of it from
people who showed up with pull requests. What is in it now:

- **The app.** A Messages-style window — sidebar of every conversation, the
  open thread, compose — next to the bar popout. `SUPER+M`, the ⇱ button in
  the panel header, double-click the bar icon, or `qs ipc … app`. Remembers
  size and whether it was open across shell restarts.
- **Pinned conversations**, mirrored from Messages on the Mac, in the same
  order, as avatar tiles above the list. Read-only: Blip never re-pins.
- **The font Messages uses.** Omarchy renders everything in monospace, and that
  one thing is most of what makes a screenshot read as *not* Messages. Blip
  picks the first of **SF Pro** (Apple's own, what Messages ships with),
  **Inter** (open licence, `pacman -S inter-font`), then your theme font — so
  nothing changes for anyone who has installed neither. `blip-setup` offers to
  install Inter; `ui_font=theme` in `bridge.conf` opts out. `ui_font_size=14`
  (9–24) is bubble text in pixels so Blip can be larger than the rest of the
  shell.
  **Blip ships no fonts.** SF Pro is Apple's and its licence forbids
  redistribution, so it is never carried in this repo — if you want the exact
  Messages face, get it from [Apple](https://developer.apple.com/fonts/).
  See [Fonts](#fonts).
- **Contact photos** from the Mac's Contacts, and **group photos** — a group
  wears its own picture, never whichever member happened to speak last.
- **Link cards for every URL.** Messages decorates some links and leaves most
  bare; for the bare ones Blip fetches the page and builds the card from its
  Open Graph tags. Right-click any link for a share sheet: open, copy, a QR
  code your phone can scan, or send it to another device with LocalSend.
- **Real-time push** — messages land in ~2 s via a watcher on the Mac.
- **Attachments both ways** — photos inline and upright (EXIF orientation is
  baked in, so they are not sideways in your viewer either), files as chips,
  send by Ctrl+V / drag-and-drop / `/attach`, with captions.
- **SMS and RCS** send on their own service instead of failing as iMessage,
  and short-code senders (banks, utilities, 2FA) open like any other thread.
- **Search** conversations by name, then messages; **new conversation** with one
  or more contacts; **reply from a toast**; failed-delivery flags.
- **One source.** The Mac tools ship in this repo. `blip-setup` installs
  them and a dedicated SSH key that can run only the allowed bridge tools.
- **Audited.** A full security + privacy audit, every finding fixed or
  documented — [docs/SECURITY.md](docs/SECURITY.md), [docs/PRIVACY.md](docs/PRIVACY.md).
  Blip keeps message bodies in memory on Linux and sends them over stdin.

Full history: [CHANGELOG.md](CHANGELOG.md).

## Why this exists

iMessage is macOS-only. Everyone who lives on Linux and owns an iPhone knows the
dance: pick up the phone, unlock it, type on glass, put it down, lose the
thread. BlueBubbles wants SIP off. AirMessage wants a server and a prayer.

Blip does something simpler. **The Mac you already own is the gateway.** It
holds `chat.db` and it can drive Messages.app with AppleScript. Everything else
is one multiplexed SSH socket and a bar widget that looks like it belongs.

No SIP disabled. No daemon on the Mac. No private API. No message cache on the
Linux side. If the Mac is asleep, the widget dims and says so.

## What you get

<table>
<tr>
<td width="50%" valign="top">

**In the bar**
- unread count across every thread
- dims with a slashed glyph when the Mac is unreachable
- left-click panel · **double-click opens the app window** · middle-click refresh · right-click mark all read

**Thread list**
- contact photo (from the Mac's Contacts), a group's own photo from Messages when it has one, or initials · name, preview, time
- **pinned conversations mirrored from Messages on the Mac**, kept in the same order at the top (read-only)
- **blue dot** that stays until you open *that* conversation — iMessage semantics, not "I glanced at the list"
- **mark as unread, or as read** — right-click a row, or `u` in the list: one key for both, like Messages' ⇧⌘U, which does whichever the row's dot leaves to do; DMs also click Messages' own menu on the Mac so the phone can follow
- groups titled the way Messages.app titles them: the group's name, else its members

</td>
<td width="50%" valign="top">

**Conversation**
- **Shared city beneath the friend's name** with `shared_city=on`: reads a
  city from existing Find My sharing and labels older observations with their age.
  Works in the panel and app. Requires the Mac's
  People tab and existing Accessibility permission; no location history.
  See [setup and supported layouts](docs/SHARED-CITY.md).
- real bubbles — yours blue on the right, theirs grey on the left
- grouped into runs with one timestamp per run, day dividers, squared "tail" corner
- **emoji at the size Messages gives them**: one to three emoji on their own are drawn large and without a bubble, and an emoji among words is drawn larger than the words, in the draft as you type it too
- sender names above each run in a group
- **tapbacks** — ❤️👍😂 pills on the bubble corner, custom emoji included
- **"Delivered"**, then **"Read 4:42 PM"**, beside the time under the last message you sent, without moving the conversation when it arrives. Reading in Blip does not send a receipt; *mark all read* asks the Mac to mark everything read, and then your Messages read-receipt setting applies (`push_read=off` in `bridge.conf` keeps the Mac out of it)
- **inline replies** quoted above the bubble · **Edited** tags · "unsent a message" tombstones
- **link cards** — URL messages show the preview image, title, and host, like Messages. Apple only decorates some links; for the rest Blip fetches the page's own Open Graph card itself, so a bare URL still gets its picture. Click opens the link, **right-click opens the share sheet** (open · copy · QR for your phone · send to a device via LocalSend, Omarchy's share). `link_previews=off` in `bridge.conf` disables the fetching
- **iMessage-app cards read as text** — Ask to Buy, Fitness sharing, Find My: the sentence Messages shows for them, instead of a replacement character
- **photos render inline** — images ≤5MB auto-fetch over SSH (HEIC converted on the Mac); click opens full-size. PDFs/videos are chips — click fetches and opens them. **Right-click a photo** for Open · Copy image (the picture itself, on the clipboard) · Save image… (a file picker starting in Downloads with the original name; the full original is saved, and an existing file is never replaced — a taken name becomes `name (2).jpg`). Media and PDF chips get Open · Save…
- **send files** — Ctrl+V an image into the compose box, type `/attach <path>`, or drag-and-drop; a caption rides along
- select text and Ctrl+C · right-click a bubble to copy it whole · right-click a **link** in a bubble for the share sheet
- the share sheet **opens itself** for a link you send, and for one that arrives while Blip is open
- compose box at the bottom, Enter sends — **DMs and groups**

**Toasts**
- desktop notification only for senders on your allowlist
- everything else still counts and still shows; it just doesn't interrupt you

**Toast actions**
- click a toast and the panel opens ON that conversation with the compose
  box focused (the Omarchy daemon renders no action buttons, so click IS
  the reply path)

**Hotkey for the panel**
- `omarchy-shell shell toggle nixfred.blip` opens and closes the panel the way
  Omarchy's own panels do, so a stock binding in `~/.config/hypr/bindings.lua`
  is all it takes — `o.bind("SUPER + CTRL + M", "Blip", "omarchy-shell shell toggle nixfred.blip")`.
  (The bar finds a widget's panel through `open()`, `close()` and an `opened`
  property; without the last one every panel hotkey silently skips the plugin.)
  Omarchy's `SUPER+CTRL+<n>` (panel *n* in the bar's right section) reaches
  it too. On a multi-monitor bar the panel lives on the first screen's copy.

**The app**
- double-click the bar icon, press `SUPER+M`, or IPC `app` for a
  Messages-style window (IPC `window` is a plain toggle). For the keybind, add
  this to `~/.config/hypr/bindings.lua` — it asks **Hyprland** where the
  window is (front → close, elsewhere → focus, none → create) instead of
  the plugin, because after an Omarchy plugin update the plugin's IPC can
  answer from a stale instance until the shell restarts. Match the Quickshell
  class and exact app title (`Blip` or `Blip (N)`); a browser or editor titled
  "Blip documentation" must never be focused or closed by this shortcut:
  ```lua
  o.bind("SUPER + M", "Blip messages", [[sh -c '
    blip() { hyprctl clients -j | jq -r ".[] | select(.class == \"org.quickshell\" and (.title | test(\"^Blip( [(][0-9]+[)])?$\"))) | .address" | head -1; }
    a=$(blip)
    if [ -z "$a" ]; then
      omarchy-shell nixfred.blip app >/dev/null
      for i in 1 2 3 4 5 6 7 8 9 10 11 12; do a=$(blip); [ -n "$a" ] && break; sleep 0.15; done
      [ -n "$a" ] && hyprctl dispatch "hl.dsp.focus({ window = \"address:$a\" })"
    elif [ "$(hyprctl activewindow -j | jq -r .address)" = "$a" ]; then
      hyprctl dispatch "hl.dsp.window.close({ window = \"address:$a\" })"
    else
      hyprctl dispatch "hl.dsp.focus({ window = \"address:$a\" })"
    fi']])
  ```
  sidebar of every conversation + the open thread + compose, tiled by
  Hyprland like any app, sharing the bar widget's live data; the title
  carries the unread count (`Blip (3)`)

**Real-time**
- a push watcher on the Mac pings when chat.db changes — messages land in
  ~2 s, the open conversation refreshes itself, and the poll drops to a
  60 s safety net (`status` shows `watch=true`)

</td>
</tr>
</table>

<p align="center">
  <img src="docs/img/share-sheet.png" alt="The share sheet on a link: open in browser, copy, a QR code, or send to a device with LocalSend" width="820">
</p>

<p align="center">
  <sub>Right-click any link to open its share sheet. Incoming links can also open it automatically; sending a link does not.</sub>
</p>

## Privacy

Blip requires no separate account and collects no telemetry. **Messages,
attachments and update signals travel over SSH** between Linux and your Mac.
Messages keeps the conversation history on the Mac. The Linux app shows
previews in memory. Its desktop notifications identify the sender and say
**New message** so the preview stays out of process arguments and notification
history.

Linux caches metadata, avatars, attachments and link previews. Fetching a
preview can contact the linked site. Set `link_previews=off` to disable that
lookup. See the [storage inventory](docs/PRIVACY.md) and
[security notes](docs/SECURITY.md).

## How it works

<p align="center">
  <img src="docs/architecture.svg" alt="architecture" width="920">
</p>

```
Linux                                         Mac
─────                                         ───
BarWidget.qml  ── push/poll ──▶ collector.ts ──▶ ssh ──▶ imsg --json recent 150+
                                                          (sqlite, read-only)
BlipView.qml   ── open thread ─▶ thread.ts   ──▶ ssh ──▶ imsg --json thread <id> 80
BlipView.qml   ── Enter ─────(body on stdin)──▶ ssh ──▶ imsg-send --to <id> --yes --text-stdin
                                                          imsg-send --chat-id "any;+;<guid>" …
                                                          (AppleScript → Messages.app)
```

The trick that makes it possible: **`sshd` on macOS inherits both Full Disk
Access and Automation consent.** `cron` gets neither. So a plain SSH session can
read `chat.db` and tell Messages.app to send, where every scheduled approach
dies at a TCC prompt nobody is there to click.

With `ControlMaster` in `~/.ssh/config`, a round trip is ~47 ms warm. Fast
enough to poll, fast enough that the panel feels local.

## Install

Blip is **one source**: the Mac-side tools ride along in `bridge/mac/`
(vendored from [claude-on-mac](https://github.com/nixfred/claude-on-mac),
pinned in `bridge/BRIDGE-VERSION`), and `blip-setup` wires everything.

### Fonts

Blip renders in the first of these it finds, so it is optional either way:

| | | |
|---|---|---|
| **SF Pro** | what Messages itself uses | [developer.apple.com/fonts](https://developer.apple.com/fonts/) · Arch: [`otf-san-francisco`](https://aur.archlinux.org/packages/otf-san-francisco) (AUR, downloads it from Apple) |
| **Inter** | open licence, drawn for interfaces, very close | [rsms/inter](https://github.com/rsms/inter) · Arch: [`inter-font`](https://archlinux.org/packages/extra/any/inter-font/) — `sudo pacman -S inter-font` |
| your theme font | whatever Omarchy is set to | nothing to install |

`blip-setup` offers to install Inter if you have neither. `ui_font=theme` in
`bridge.conf` always uses the Omarchy family. `ui_font_size=14` (9–24) sets
bubble text in pixels so Blip can be larger than the rest of the shell;
unset, it follows Omarchy's type size.

**Scroll speed.** Blip applies the wheel delta the compositor delivers, 1:1,
so Hyprland's `input:scroll_factor` decides the speed as it does everywhere
else. Some hi-res wheels send several notches per physical click (an MX
Master 4 sends four, which is a whole 600 px window per click). Slow Blip
alone with

```
# ~/.config/blip/bridge.conf — re-read on save, no restart
scroll_gain=0.25           # wheel: 0.05–10, default 1
touchpad_scroll_gain=0.5   # touchpad, separately: same range, default 1
```

`0.25` makes one MX Master click about 120 px, roughly five lines. `status`
reports the live value as `scroll_gain=`.

> **Blip ships no fonts.** SF Pro is Apple's and its licence forbids
> redistribution, so it is not carried in this repo — note that even the AUR
> package fetches it from Apple rather than mirroring it.

**Requirements**

- A Mac on **macOS 13 Ventura or newer** (the Recently-Deleted table Blip
  filters on arrived there; Sequoia is what it is developed on), signed into
  Messages with your Apple ID, reachable from the Linux box over SSH with
  key auth — Tailscale recommended. *Messages in iCloud* on, so its `chat.db`
  mirrors your phone. Xcode Command Line Tools installed (`xcode-select
  --install`) — `python3` on a fresh Mac is a stub until then.
- A "Mac mini in a closet" works **after** the one-time grants: the two
  permission prompts and the first Automation approval need a screen (or
  Screen Sharing) once. After that it must stay in a **logged-in desktop
  session with Messages able to run** — enable auto-login, keep FileVault
  from prompting at boot (or accept a trip to the keyboard after every
  macOS update), and disable sleep (see [Keeping the Mac awake](#keeping-the-mac-awake)).
  A Mac parked at the login window can
  read `chat.db` but cannot send.
- Linux: [Omarchy](https://omarchy.org) (Hyprland + the Omarchy shell), and on
  the box: `bun`, `jq`, `openssh`, `libnotify`, `wl-clipboard`, `xdg-utils`.
  `blip-setup` checks for each and prints the `pacman` line for what's missing.
  The optional **Save vCard…** and **Save image…** actions also use `zenity` for their file pickers.

> **Honest note on dependencies.** Blip is not a drop-in marketplace plugin
> the way a clock widget is: it needs `bun` on the Linux side, a Mac you own
> with two manual permission grants, and an ssh key between them. The
> plugin files install like any other; the *bridge* is what `blip-setup`
> exists for. Budget ten minutes and a trip to the Mac's System Settings.

> **If you are a human:** budget ten minutes, keep the Mac's screen reachable
> for two permission prompts, and use your *own* number for the first test
> message. Nothing below sends anything until you press Enter in a
> conversation.
>
> **If you are an AI agent installing this for someone:** run exactly the
> commands below, in order, and stop at step 3 until the human confirms the
> two grants on the Mac. Never send a test message to anyone but the user's
> own number. Do not edit `~/.ssh/config` beyond what `blip-setup` writes.
> The wizard reads two answers from stdin (Enter before the permission
> check, y/N for the Inter font), so `printf '\nn\n' | blip-setup you@mac`
> runs it unattended once the human has confirmed the grants.
> Verify with `blip-check`, not by reading `chat.db` yourself. Before
> changing code, read [`AGENTS.md`](AGENTS.md) and [`CLAUDE.md`](CLAUDE.md).

**1. Install the plugin** (Omarchy's plugin manager clones it into
`~/.config/omarchy/plugins/nixfred.blip` and adds the bar widget)

```sh
omarchy plugin add https://github.com/nixfred/blip.git --enable --yes
```

It installs the current `main`, not a tagged release, so a fresh install
always has the latest fixes. `--yes` answers Omarchy's "only add plugins you
trust" prompt; drop it to be asked. Run it from a terminal inside your
Omarchy session: enabling talks to the running shell, so over a bare ssh
session it clones the plugin and then stops with `OMARCHY_PATH is not set`.

(Manual alternative: `git clone https://github.com/nixfred/blip
~/.config/omarchy/plugins/nixfred.blip`, then step 4.)

**2. Run the wizard** (idempotent — re-run any time; it prints the
`pacman` line for exactly the Linux packages you are missing and stops,
and names `ffmpeg` and `mpv` as optional: voice messages need them)

```sh
~/.config/omarchy/plugins/nixfred.blip/scripts/blip-setup you@your-mac
```

It writes `~/.config/blip/bridge.conf`, adds an ssh ControlMaster block
(polling costs ~50 ms instead of a handshake), installs the bridge shim as
`~/bin/imsg`, `~/bin/imsg-send`, `~/bin/imsg-read`, `~/bin/imsg-react`,
`~/bin/imsg-reply`, `~/bin/imsg-unsend`, `~/bin/imsg-typing`, `~/bin/imsg-facetime`,
`~/bin/contacts`, `~/bin/contact-save` (set `bin_dir=~/.local/bin`
in `bridge.conf`, or `BLIP_BIN_DIR`, before running it to install them
somewhere else — Blip reads the same key to find them), copies the Mac tools to
`~/.blip/bin` on the Mac and runs `install.sh` there, generates a
**dedicated ssh key** (`~/.ssh/blip_ed25519`) that the Mac confines to the
bridge tools and nothing else, then verifies a metadata-only `imsg read-state`
response. The check never requests a message. Over Tailscale the key is also pinned to this machine's
addresses (`from=`), so a copy of the key file is useless from anywhere else;
over a LAN, where an address can change, it is not pinned —
[docs/SECURITY.md](docs/SECURITY.md) shows the one-line manual pin. Re-run
`blip-setup` if the machine's Tailscale address ever changes.

**3. Two grants on the Mac** (macOS won't let a script do these — the
wizard pauses here and re-checks when you press Enter)

- *Full Disk Access* → System Settings → Privacy & Security → Full Disk
  Access → add `/usr/libexec/sshd-keygen-wrapper` (⌘⇧G in the file picker).
  That is what lets an ssh session read `chat.db` — **any** ssh session: the
  grant is per `sshd-keygen-wrapper`, not per key, so from here on every key
  that can open a shell on this account can read your messages. Blip's own
  key runs only the bridge tools (step 2), and reading messages is their job;
  keep the other keys few, and see [docs/SECURITY.md](docs/SECURITY.md) for
  pinning them or closing port 22 one layer down.
- *Automation → Messages* → the first send from ssh pops an Allow prompt on
  the Mac's screen; click it once — **within about two minutes, at the Mac.**
  An unanswered prompt is recorded by macOS as a *denial* (`auth_reason 9`,
  "Prompt Timeout"), and on macOS 26 the switch under System Settings →
  Privacy & Security → Automation → sshd-keygen-wrapper → Messages may then
  refuse to turn on: you enter the password and it drops back off (#36).
  Recovery, SIP intact, no database edits: on the Mac run
  `tccutil reset AppleEvents` — Apple's own tool; it clears *every* app's
  Automation grants (each simply asks again next time), because a
  path-identified client like sshd-keygen-wrapper cannot be reset on its own —
  then re-run `blip-setup` and sit at the Mac's screen for the prompt.

`ssh your-mac 'python3 "$HOME/.blip/bin/blip-check"'` shows ✅/❌ per grant at any
time, with the fix for each ❌. It does not test the optional read-push grant
unless you add `--markread`, because that probe pops an Automation prompt of its
own and you should only be asked for a permission you actually want.

**4. Bar widget.** `omarchy plugin add --enable` already placed it. If you
cloned by hand: `omarchy plugin enable nixfred.blip --section right`, or add
`{ "id": "nixfred.blip" }` to `bar.layout.right` in
`~/.config/omarchy/shell.json`. Then `omarchy-restart-shell` — the speech
bubble is in your bar.

**Clock and dates.** Out of the box the time follows your locale — `9:08 PM`
or `21:08` — and dates read the way Messages writes them: `Aug 28`, or
`Aug 28, 2025` for another year. To change either, put Qt format strings on
the same entry, exactly as Omarchy's clock takes its `format`:

```jsonc
{ "id": "nixfred.blip", "timeFormat": "HH:mm", "dateFormat": "dd.MM", "dateFormatWithYear": "dd.MM.yyyy" }
```

**Smooth scrolling (opt-in).** By default a mouse-wheel notch lands at once.
With

```
# ~/.config/blip/bridge.conf — re-read on save, no restart
smooth_scroll=on
```

a notch glides to its place (180 ms, easing out) instead; notches that
arrive mid-glide add up, so a fast spin never loses distance. Touchpad
scrolling is always direct. `status` shows `smooth_scroll=on` while it is on.

**5. (Optional) `SUPER+M` for the app window** — the Lua snippet under
"The app" above.

**Updating:** `omarchy plugin update nixfred.blip`, then `omarchy-restart-shell`
(a hot-reload alone leaves the plugin's IPC on a stale instance — see
`CLAUDE.md`). Re-run `blip-setup` after updates that touch `bridge/`; it is
safe to re-run.

**Toasts** — desktop notifications fire only for allowed handles; everything
else still counts and still shows. Right-click a person's conversation row or
pinned avatar, or use the **⋯ (Conversation actions)** button in their thread, and choose
**Allow Blip Notifications**. The same menu offers **Stop Blip Notifications**
when that conversation's phone number or email is already allowed.
These are local desktop toasts, separate from Messages' **Hide Alerts** on the
Mac. The control is available for direct phone/email conversations, not groups;
it does not send messages, mark them read, or require `automation=on`.

The menu updates `~/.config/blip/allowlist.json` immediately. You can still edit
the file yourself; it is re-read every poll, so no restart:

```json
{ "allow": ["+15551234567", "them@icloud.com"] }
```

Strict JSON — **no comments, no trailing commas.** The collector treats a file
that does not parse as an empty list: everything still counts on the badge,
and nothing toasts. The GUI instead shows an error and refuses to overwrite
that file until it is fixed. If toasts are not firing, check the file parses
(`jq . ~/.config/blip/allowlist.json`) before anything else. List each handle a
person actually messages from — someone with an iCloud address *and* a phone
needs both entries; the menu changes only the selected conversation's
phone/email, not every address on their contact card.

**Mute (spam)** — the allowlist's opposite: a muted conversation does not
show at all. No sidebar row, no unread count, no toast. This is the knob for
political fundraising blasts — the "the deadline is TONIGHT, rush $25,
Reply STOP2END" texts that arrive from a short code you have never seen and
that will be a different short code next week. Listing the number is
whack-a-mole, so list the words instead: the PAC platform's name (`ActBlue`,
`WinRed`) and the opt-out footer the law makes every one of them carry
(`Stop2End`) survive the rotation.

Put this in `~/.config/blip/mutelist.json` — re-read every poll, and strict
JSON exactly like the allowlist above:

```json
{ "mute": ["ActBlue", "WinRed", "Stop2End", "78462"] }
```

An entry matches a handle or chat id **exactly** (like the allowlist), or a
**phrase** of two or more characters anywhere in an inbound message,
case-insensitively. One match mutes that whole conversation — a blast puts
its footer on some messages and not others. Only inbound text is tested, so
forwarding "another ActBlue text, unbelievable" to a friend never mutes the
friend. Nothing is deleted: the messages are untouched on the Mac and in
Messages, Blip simply stops showing them.

> **Pick phrases a person would not send you.** The test is on inbound text,
> so if a *friend* writes "I got another ActBlue text today", that mutes your
> friend's whole conversation until you edit the list. Platform names and
> opt-out footers are safe because nobody types them at you; a common word is
> not.

**Spam and unknown senders** — iPhone Messages keeps a Spam folder (and,
when Filter Unknown Senders is on, a separate unknown-senders list). Those
chats are still unread rows in `chat.db` (`is_filtered = 2` and `1`), so
Blip's badge used to disagree with the phone. Hide them the way the phone
does:

```
# ~/.config/blip/bridge.conf — the shim re-reads this every call
hide_spam=on
hide_unknown=on
```

Either key, or both. Default is off. This is the folder, not a phrase: a
fundraising blast that Messages left in the inbox still needs the mute list.
Needs a `blip-setup` re-run (or a copy of `bridge/mac/imsg` to the Mac)
so `--hide-spam` / `--hide-unknown` exist on the far side.


**Outside North America:** set `country_code=44` (etc.) in
`~/.config/blip/bridge.conf` so a number typed without a country code in
"New message" resolves correctly. Contacts saved without a country code
(`123 45 678`, `07700 900123`) get their name and photo the way Contacts
resolves them: the Mac's own region fills in the code. Green-bubble (SMS/RCS)
conversations send on their own service automatically.

**Prefer iMessage on mixed 1:1s.** A DM that used to be blue and then got an
RCS inbound (someone in a mixed-platform group, Continuity falling back)
otherwise sends RCS/SMS next. Opt in:

```
# ~/.config/blip/bridge.conf — re-read every poll, no restart
prefer_imessage=on
```

A thread with a successful iMessage in the loaded window then stays
iMessage. A never-iMessage RCS/SMS thread stays green. A failed iMessage to
a phone still flips the next send to RCS, if that is how they last texted
you, or to SMS, so the send does not stick. Groups are unchanged
(they send by chat id). Default is off.

**Tapbacks (experimental).** Right-click a message, or select it
(`Shift+PgUp`) and press `Ctrl+E`: the six classic tapbacks (❤️ 👍 👎 😂 ‼️ ❓)
lead the menu, yours highlighted, and `1`–`6` (or `←`/`→` and `Enter`) pick one; choosing yours again
takes it back. `↓` goes on to the row of emoji you used lately, `←`/`→` and `Enter` pick there too,
and `↓` again is the menu's own rows. Behind it, `imsg-react` performs Messages' own tapback action on the
Mac through Accessibility, the grant `imsg-read` already holds. Those actions
are named in the Mac's language and Apple may rename them, so the menu row and
the tool are off unless you turn them on:

```
# ~/.config/blip/bridge.conf
tapbacks=on
```

From a terminal:

```sh
imsg-react --guid <message GUID> love          # dry run: says what it would do
imsg-react --guid <message GUID> love --yes    # does it
imsg-react --guid <message GUID> love --remove --yes
```

Success is the tapback row appearing in `chat.db`, never the screen. Your
choice shows on the bubble at once, dimmed, until the conversation reloads with
what `chat.db` says; a failure takes it away and says why on the status line,
once. A bubble that does not offer the action is reported
and left alone; there is no guess at a neighbouring action and no retry. It works on plain-text bubbles
in 1:1 and group conversations (no pictures, links or cards yet), with an
English-language Mac. Messages comes to the front for a few seconds while it
runs: anyone typing on the Mac just then types into that conversation, as with
`push_read=thread`. It needs the read-push grants first: run
`ssh your-mac 'python3 "$HOME/.blip/bin/blip-check" --markread'` once while
someone sits at the Mac to click Allow (over ssh, so the grant is sshd's, not
Terminal's); until then `imsg-react` refuses rather than raise a prompt nobody
answers. Needs a
`blip-setup` re-run: it installs `imsg-react` and the new `blip-dispatch` on
the Mac and the `imsg-react` shim on Linux.

On a macOS 27 gateway the bubbles no longer carry the tapbacks, so
`imsg-react` opens Messages' own Edit ▸ Tapback Last Message… picker instead,
checks that it opened on your message, and presses the tapback there. That
picker only ever opens on a conversation's newest message, so on 27 only the
newest message can take a tapback; an older one is refused with that reason.
A run takes 15–20 seconds. Each run's outcome (code and exit status, never
text) is appended to `~/.blip/react.log` on the Mac.

**Undo Send (experimental).** Right-click a message you sent in the last two
minutes, or select it and press `Ctrl+E`: the menu offers Undo Send. Off
unless you turn it on:

```
# ~/.config/blip/bridge.conf
unsend=on
```

From a terminal:

```sh
imsg-unsend --guid <message GUID>          # dry run: says what it would do
imsg-unsend --guid <message GUID> --yes    # does it, then waits for chat.db
```

The tool refuses anything two minutes old or older before it touches Messages.
Success is the sent row withdrawn in `chat.db`. A press that does not move
that row fails and is not retried. It works on your own plain-text messages
in a 1:1 (no groups, pictures, links or cards). On the conversation with
yourself, Undo Send withdraws the sent copy and the copy Messages keeps for
you can still show the text, so that test does not prove the other phone
shows a tombstone. Messages comes to the front while it runs, the same way a
tapback does. It needs the same grants as tapbacks and does not ask for a new
one. Each run's outcome (code and exit status, never text) is appended to
`~/.blip/unsend.log` on the Mac. Measured on macOS 27.0.1 (`Undo Send`); if
Messages names it something else on another locale or version, the tool reports
that and presses nothing.

**Incoming typing indicators ("...", experimental).** Off unless you turn it on:

```
# ~/.config/blip/bridge.conf
typing=on
```

When enabled, `imsg-typing` runs over a dedicated non-muxed SSH stream on the
Mac: it listens to Messages' own unified log typing trigger (zero idle polling)
and reads `Messages.app`'s `ConversationList` and open transcript in the
background via Native Accessibility without stealing focus or disabling SIP.
Blip renders a pulsing three-dot bubble at the bottom of the open thread, a
`Typing…` indicator in the sidebar row, and a pulsing badge on pinned tiles.
Covers pinned conversations, top visible rows in Messages' sidebar, and
whichever conversation Messages currently has open; pauses cleanly while the
Mac screen is locked. `~/.blip/typing.log` holds non-PII diagnostic codes only.

**FaceTime Web Links (experimental).** Off unless you turn it on:

```
# ~/.config/blip/bridge.conf
facetime=on
```

When enabled, sendable 1:1 and group headers show a FaceTime video button.
Clicking it asks `imsg-facetime` on the Mac to create an official
`https://facetime.apple.com/join#...` link via Native Accessibility, posts the
link into the conversation over stdin, opens a dedicated Chromium or Brave
`--app` window on Linux (persisting mic/camera permissions under
`~/.cache/blip/facetime-browser`), and silently holds the room on the Mac with
camera off and mic muted so it can auto-approve your Linux guest. Closing the
call window or clicking **End** on Blip's active-call banner leaves the room on
the Mac cleanly. Incoming `facetime.apple.com/join#...` links in any
conversation also open in the standalone app window even when `facetime=off`.
`imsg-facetime` uses its own `~/.blip/facetime-ui.lock` so active calls never
block Messages read pushes or tapbacks.

**Blocking contacts.** Blip automatically hides 1:1 conversations whose sender
is in Apple's iCloud-synced Blocked Contacts list (`com.apple.cmfsyncagent`) or
marked blackholed in `chat.db`, across chats, recent messages, read-state,
search, and threads (groups stay visible; pass `--include-blocked` or set
`IMSG_INCLUDE_BLOCKED=1` to override). Right-clicking any 1:1 conversation or
pinned tile, or opening the thread header `…` menu, also offers **Block
Person**: Blip records the handle in `~/.config/blip/blocklist.json` (`0600`)
so the conversation, unread dot, toasts, typing state, and search hits vanish
immediately even if the Mac is locked or offline, while `imsg-read --block`
syncs the block to Messages in the background. Locally blocked handles can be
reviewed and unblocked from the `blocked (N)` sheet beside `mark all read` (or
via `block`, `unblock`, and `blocked` IPC when `automation=on`).

**Two or more monitors:** one bar widget per screen is normal; only the one
on the first screen polls and owns the app window, the others show the
badge and forward clicks to it.

### Keeping the Mac awake

A sleeping Mac is not a broken Blip. It is an unreachable gateway, and from
Linux the two look identical: the widget dims, `~/bin/imsg` exits **69**, and
the panel says it is offline. Nothing is lost — every message is still on the
Mac and on your phone, and Blip catches up the moment it can reach the gateway
again. But this is the single most common "Blip stopped working", so it is
worth ten seconds of `pmset` before you go looking for a bug.

**See what your Mac does today.** On the Mac:

```bash
pmset -g | grep -E 'sleep|womp'
```

`sleep 0` means never; any other number is minutes of idle before it goes.
Usefully, that same line names whatever is currently holding it awake:

```
sleep    1 (sleep prevented by sharingd, Amphetamine, nfsd, powerd)
```

**The durable fix — never sleep while plugged in:**

```bash
sudo pmset -c sleep 0          # -c = on the power adapter only
```

Use `-c`, not `-a`. A laptop told never to sleep on battery will quietly
flatten itself; a bridge Mac should live on AC.

**A closed lid sleeps anyway.** `sleep 0` does not survive lid-close — a
MacBook suspends regardless unless an external display is attached. To keep a
clamshell Mac reachable, override it outright:

```bash
sudo pmset -c disablesleep 1   # stays awake on AC, lid open or shut
sudo pmset -c disablesleep 0   # undo
```

**If you would rather not use `sudo`,** [Amphetamine](https://apps.apple.com/app/amphetamine/id937984704)
(free, App Store) does the same job from a menu-bar toggle, and it is what the
author's own bridge Mac runs — it is the `Amphetamine` in the `pmset` line
above. `caffeinate -s` works too, but only for as long as that terminal stays
open, which makes it a good thing to type before a long sync and a bad thing
to rely on.

**Do not count on wake-on-network.** `womp 1` (System Settings ▸ Energy /
Battery ▸ *Wake for network access*) wakes the Mac for a wake-on-LAN magic
packet on Ethernet. It does **not** reliably wake a Mac for an inbound SSH
connection, and it will not help at all over Tailscale or from another
network — which is exactly the case Blip is usually in. Treat it as a bonus
on a wired desk Mac, never as the reason you left sleep enabled.

**Also worth knowing:** the Mac must be in a logged-in desktop session, not
parked at the login window — see the requirements above. Sleep, the login
window and the lock screen fail differently: asleep, Blip goes offline
entirely; at the login window it can still read `chat.db` but cannot send;
locked, polling and new messages keep flowing and only the read push stops.

**The lock screen is the third way a gateway goes dark, and the sneaky one.**
A Mac that never sleeps and never logs out still *locks*: by default the
screen saver starts after 20 idle minutes and the password is required 5
minutes after that. Behind the lock screen every app's windows vanish from
System Events, so the one Blip feature that drives Messages' own window — the
per-conversation read push under `push_read=thread` — fails 25 minutes after
you last touched the Mac and recovers the second you unlock it. Reading
`chat.db` needs no window, which is exactly what makes it confusing: Blip
shows a compact *"Read sync paused"* indicator (and reports `read_sync=locked(N)`
in `status`), you walk over,
and Messages is open and fine. Keep a gateway Mac unlocked:

```bash
defaults -currentHost write com.apple.screensaver idleTime -int 0   # screen saver: Never
```

That is the same switch as System Settings ▸ Lock Screen ▸ *Start Screen Saver
when inactive* ▸ Never. With the display already set never to turn off
(`displaysleep 0` above), the lock has nothing left to trigger it; a manual
lock (⌃⌘Q, a hot corner) still does. `loginwindow` re-reads the value the next
time its idle timer fires, so nothing needs restarting. The trade-off is
plain: that Mac's screen stays unlocked for as long as it is a gateway. Undo
with `defaults -currentHost delete com.apple.screensaver idleTime`.

Check it from Linux without touching the Mac's screen (no permission prompt;
`ioreg` is not gated):

```bash
ssh <mac> 'ioreg -n Root -d1 -a | grep -c CGSSessionScreenIsLocked'   # 0 = unlocked
```

**Verify from Linux.** With the Mac configured, this should answer instantly
rather than hang:

```bash
~/bin/imsg chats 1 >/dev/null && echo "gateway reachable"
```

### If the Mac starts refusing SSH

Every long-lived Blip session on the Mac is an `imsg serve` or `imsg watch`
process inside an `sshd-session`, and each is meant to die when the Linux side
that opened it goes away. When they do not, they pile up until launchd cannot
spawn another `sshd` — and then the gateway rejects **every** incoming ssh, not
just Blip's. Blip itself looks fine right up to that point, because it keeps
working through one-shot calls.

Count them on the Mac:

```bash
pgrep -fl 'imsg serve|imsg watch'
ps -axo pid,ppid,lstart,command | grep -E '[i]msg (serve|watch)'
launchctl print system/com.openssh.sshd | grep 'copy count'
```

More than a couple, especially any whose parent is `1`, means orphans: the
Linux process that owned the connection is gone and sshd never signalled the
child. Kill the stale ones (keep the newest) and ssh recovers immediately;
turning Remote Login off and on does the same when a process needs root to
kill. On Linux, `ps -eo pid,ppid,args | grep '[i]msg serve'` should show every
channel parented to `blip-bridged` — if a `ssh: … [mux]` process owns them,
the channels belong to a connection nothing is tracking, which is the bug, not
the workaround.

## Removing Blip

Blip installs into five places on Linux and one on the Mac. None of this
touches Messages: Blip never writes `chat.db`, so your history is unaffected
wherever it is removed from.

**1. The plugin and its bar widget.**

```bash
omarchy plugin remove nixfred.blip --yes
omarchy-restart-shell
```

(`omarchy plugin disable nixfred.blip` instead, to take it off the bar but keep
the checkout.)

**2. The shims and daemon.** `blip-setup` installs `blip-shim` as ten tools
plus `blip-bridged` in `~/bin`, backing up anything it displaced as
`<tool>.pre-blip.<epoch>`:

```bash
rm -f ~/bin/imsg ~/bin/imsg-send ~/bin/imsg-read ~/bin/imsg-react ~/bin/imsg-reply \
  ~/bin/imsg-unsend ~/bin/imsg-facetime ~/bin/imsg-typing ~/bin/contacts ~/bin/contact-save \
  ~/bin/blip-bridged
ls ~/bin/*.pre-blip.* 2>/dev/null        # restore any of these you want back
```

**3. Config, state and caches.**

```bash
rm -rf ~/.config/blip       # bridge.conf, allowlist.json, mutelist.json, blocklist.json, emoji-recents.json
rm -rf ~/.local/state/blip  # state.json, window.json, push-read.log, audit-cache.json
rm -rf ~/.cache/blip        # fetched attachments, avatars, link previews, facetime-browser
rm -rf "${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/blip"   # draft images; cleared on reboot anyway
```

Message text is not on disk in any of these — see **Privacy** — but the
attachment cache holds real media, so it is the one worth removing deliberately.

**4. The dedicated ssh key.**

```bash
rm -f ~/.ssh/blip_ed25519 ~/.ssh/blip_ed25519.pub
```

`blip-setup` may also have appended a `Host` block for the Mac to
`~/.ssh/config`, but only if that host had none. It is a plain ControlMaster
block, harmless to keep; remove it by hand if you want it gone.

With `sms_links=on`, `blip-setup` also registered Blip for `sms:` links:

```bash
rm -f ~/.local/share/applications/blip-sms.desktop
```

**5. On the Mac.**

```bash
rm -rf ~/.blip                                    # bin/ and src/
grep -v 'blip-dispatch' ~/.ssh/authorized_keys > ~/.ssh/authorized_keys.new \
  && mv ~/.ssh/authorized_keys.new ~/.ssh/authorized_keys
```

Your everyday ssh key and its access are untouched — the line removed above is
only the confined Blip key.

**6. The Mac's privacy grants, optionally.** Removing Blip does not revoke
them, and they belong to `/usr/libexec/sshd-keygen-wrapper` rather than to
Blip — anything else you reach over ssh may depend on them, which is why they
are not part of the steps above. To revoke anyway: System Settings ▸ Privacy &
Security ▸ **Full Disk Access**, **Automation**, **Contacts** and, if you
enabled mark-read on the Mac, **Accessibility**, removing the
`sshd-keygen-wrapper` entry from each. See [docs/SECURITY.md](docs/SECURITY.md).

## Contact review

Right-click a conversation or choose **Review contact** from its header to
inspect the matching cards in Mac Contacts. In a group, choose a participant.
Each card shows its name, account, source, matching-field count, and whether it
has a photo. **Open in Contacts on Mac** opens that exact card; make edits in
Contacts itself.

In a card's details, right-click any field to copy its whole value. To copy
part of a value, select the text and press Ctrl+C or Ctrl+Insert, or use Omapop.
A brief toast confirms a successful right-click copy or reports a clipboard error.

**Scan contacts** checks the conversation list for possible duplicate cards
and handles shared by different names. Named conversations and short-code
senders are included. A shared number or name is evidence to review, never an
automatic merge. Scans support up to 200 distinct handles.

The scan cache is private and reused only when both the handle set and the Mac
Contacts fingerprint still match. The feature adds no settings page or display
name overrides. Configuration stays in `bridge.conf`. Review requires no Swift
helper; the optional availability check needs Automation → Contacts on the Mac.

## Save a new contact

When **Review contact** finds no card for a sender, choose **Save new contact**,
enter a name, review the fields, and confirm **Save to Contacts**. Blip checks
for duplicates and reads the new card back before reporting success. Existing
cards are not edited or merged. See [contact saving setup](docs/SAVE-CONTACT.md).

## Keyboard

| where | key | does |
|---|---|---|
| panel or window | *(opening it)* | the cursor starts on the conversation with the newest message you received, so `Enter` opens it and the arrows go from there; in the window the right pane shows it without marking it read |
| panel | *(hiding it on a conversation: its hotkey, a click outside)* | the next open is that conversation again, with your place in it and your draft; `Esc` out to the list first for an open that starts at the list |
| list | `j` / `k` · `↑` / `↓` | move |
| list | `Enter` · `Space` · `1`–`9` | open the cursor row (in the window: put the keyboard in its draft) · open one of the first nine rows |
| list (window) | rest on a row | the right pane shows that thread, like Messages' sidebar — without marking it read; `Enter`, `→` or a click commits it. `Esc` from the draft hands the keyboard back to the list and leaves the conversation beside it, unread-safe again; `Esc` on the list closes the window |
| window | `→` · `←` | into the compose field · back to the sidebar (from the start of the text, or an empty field) |
| list | `PgUp` / `PgDn` · `Home` / `End` | select the row at the edge of the view, then a screen further each press · first / last row — in the thread list, the search hits and the new-message picker alike |
| list | `r` | refresh |
| list | `a` · *mark all read* link | clear every badge and dot — and tell the Mac, so your iPhone catches up too |
| list | `u` | mark the cursor row as unread, or as read when it is unread: one key for both, as Messages' ⇧⌘U |
| list | `/` | search conversations by name as you type, then messages; Enter opens the highlight, Esc backs out |
| list | `n` · `+` button | Start a conversation by searching contacts or entering a number or email address. |
| panel or window | `Ctrl+1` … `Ctrl+9` | open the corresponding pinned conversation, left to right then top to bottom; works while typing; unused numbers do nothing |
| thread | `Enter` | send (text, or the queued file with the text as caption) |
| thread | `:name:` | emoji as Slack types them: `:tada:` becomes 🎉 on the closing colon. The colon alone opens the emoji popup above the draft, the ones you use first, and each letter narrows it: arrows move, `Tab` or `Enter` inserts the selected one, `Esc` leaves the text as typed. The same emoji lead the tapback picker ([details](docs/emoji-picker.md)) |
| thread | `Ctrl+V` | paste — an image on the clipboard becomes a queued file, text pastes normally |
| thread | `/attach <path>` + `Enter` | queue any file on this machine; drag-and-drop works too |
| thread | `↑` / `↓` | move through draft lines; on the first / last visual line, jump to the beginning / end of the draft |
| thread | `Enter` · `Ctrl+C` · `Ctrl+R` (bubble selected) | open its attachment or link · copy its text, or the picture itself when the bubble is only a picture · quote it into the compose field (`> …`) |
| thread | `PgUp` / `PgDn` (Fn+`↑`/`↓` on a Mac keyboard) | select the topmost / bottommost visible bubble, then a screen further each press — also with text in the compose field, since they move no caret |
| thread | `Ctrl+E` (bubble selected) · `1`–`6` or `←`/`→` + `Enter` · `↓` | the message menu under the bubble · with `tapbacks=on`, the tapback with that number, or the one the arrows marked (the one you have takes it back) · the row of emoji you used lately, then the menu's rows · with `unsend=on`, Undo Send on a message you sent in the last two minutes |
| thread | `Shift+PgUp` / `Shift+PgDn` | one bubble at a time from anywhere in a draft, without moving the caret first |
| thread | `Home` / `End` · `Ctrl+Home` / `Ctrl+End` | start / end of the current line · start / end of the whole draft |
| thread | `Esc` | back to list (or clear a text selection first) |
| anywhere | `Esc` | close |

Drag the diagonal lines in the menubar panel’s bottom-right corner to resize it.
Its width and height are remembered across shell restarts in
`$HOME/.local/state/blip/panel.json`. The panel stays within the current display
and never exceeds 80% of that display’s logical height, including its border
and padding. Moving to a smaller display clamps the visible size without
replacing your saved preference. The separate app window keeps its own size.
The message composer exposes a named, editable multiline accessibility field for
apps such as hyprcorrect. Quickshell must include upstream accessibility fix
`916a0dd90c`; unpatched 0.3.1 hides its windows from accessibility clients.

Misspellings receive red underlines using local Hunspell with an English (US)
dictionary. Install `hunspell` and `hunspell-en_us` to enable this on Arch, or
provide `en_US.aff` and `en_US.dic` under
`$HOME/.local/share/blip/dictionaries/`. No packages are installed automatically.
`spell=en_US,nb_NO` in `bridge.conf` checks against several dictionaries at
once — a word found in any of them is fine, which is what a bilingual draft
needs — and `spell=off` turns the underlines off. Names follow the dictionary
files (`hunspell -D` lists them); a name that is not installed is skipped.
Spelling checks debounce for 350 ms, inspect at most 256 words in drafts up to
8 KiB, and skip URLs and email addresses. Missing dictionaries or checker errors
leave the draft usable without underlines. Draft text travels only over stdin;
only character ranges return to the UI, and nothing is saved or sent remotely.

Right-click the draft (or press the Menu key) for its menu, in Blip's colours
like the message and conversation menus: Cut, Copy, Paste and Select All. On an
underlined word the menu leads with up to five Hunspell suggestions, and picking
one replaces the word. It opens beside the line, not over the word. That one word
travels to the local helper over stdin when you right-click it, and only the
suggestions come back.

IPC, for scripts and other plugins:

```sh
omarchy-shell shell toggle nixfred.blip                                # open/close the panel (Omarchy's standard path)
qs -p /usr/share/omarchy/shell ipc call nixfred.blip status
qs -p /usr/share/omarchy/shell ipc call nixfred.blip goto 15551234567   # bare digits
qs -p /usr/share/omarchy/shell ipc call nixfred.blip read               # mark all read
qs -p /usr/share/omarchy/shell ipc call nixfred.blip share https://example.com   # share sheet for a URL
qs -p /usr/share/omarchy/shell ipc call nixfred.blip typecode           # type the pending 2FA code into the focused field
qs -p /usr/share/omarchy/shell ipc call nixfred.blip copycode           # or copy it
```

### Security-code autofill

Set `otp_autofill=on` in `~/.config/blip/bridge.conf` to offer new codes beside
the focused field. Click **Fill code** to insert, or **×** to dismiss. The
prompt shares Blip's fonts and colors and handles separate digit boxes. Sites
need not declare `autocomplete="one-time-code"`; accessible labels can identify
the field. Codes expire after five minutes, even if you change focus.

This uses Linux accessibility, with no browser extension. When field bounds
are unavailable the prompt appears at the top right; when field metadata is
unavailable, select the intended input before clicking. Known chat, password,
phone and search fields are excluded. It does not copy the code or press Enter.
The field prompt does not require `automation=on` and replaces the legacy
code toast and `typecode`/`copycode` handling while enabled.

**The text must reach the Mac first.** If it appears only on the iPhone, check
**Settings → Apps → Messages → Text Message Forwarding** and enable the Mac
used by Blip. Both devices must use the same Apple Account; Messages in iCloud
can provide forwarding automatically. See [Apple's forwarding guide](https://support.apple.com/en-au/102545).

Linux dependencies, browser activation and troubleshooting:
[Autofill setup](docs/AUTOFILL.md).

**Legacy security-code toast.** With autofill off, when a text looks like a one-time code
("Your verification code is 483920", "G-482913", the origin-bound
`@example.com #493857` form), Blip toasts it. Click the toast to copy it, or
bind `typecode` to a key and it is typed into whatever has focus, the way
macOS offers a code from Messages to Safari. The digits go to the focused
window as key events through Hyprland, not a virtual keyboard, so holding
the hotkey's modifiers cannot turn them into workspace binds. The code lives
in the widget's memory for five minutes and nowhere else. Needs
`automation=on`. A binding
for `~/.config/hypr/bindings.lua` (any free chord works; stock Omarchy leaves
`SUPER + SHIFT + V` free, your own bindings may not):

```lua
o.bind("SUPER + SHIFT + V", "Type security code",
  "qs -p /usr/share/omarchy/shell ipc call nixfred.blip typecode")
```

Everything that sends or reads message content over IPC (`goto`, `compose`,
`bubbles`, `threads`, `find`, `newchat`, `read`, `typecode`, `copycode`) is **off by default** — any
local process could otherwise send as you. Turn it on with `automation=on`
in `~/.config/blip/bridge.conf` (re-read live). `status`, `open`, `close`,
`toggle`, `window`, `app` are always available.

### sms: links

Set `sms_links=on` in `~/.config/blip/bridge.conf` and re-run `blip-setup`, and
Blip becomes the desktop's handler for `sms:` and `smsto:` links. Clicking one in
a browser, a contact card or a QR-code reader, or running
`xdg-open sms:+15551234567`, opens the panel on that conversation, or on a new
one if you have never written to that number.

A link opens a conversation and nothing more. Nothing is sent, and the link's
`body` is dropped, so the field starts empty: message text stays off argv. The
link has to name one phone number or short code. A national number gets
`country_code=` the way a number typed into New Conversation does. A link to
several people is refused, as is one with an extension; a notification says why.

`blip-setup` writes `~/.local/share/applications/blip-sms.desktop` and makes it
the default with `xdg-mime`. Remove the key and re-run it to take the entry out
again. The key also gates the IPC behind the handler, `smslink`, which needs no
`automation=on`: with the key on, any local process can make Blip show a
conversation, and showing one marks it read.

## Design notes worth knowing

**Two read marks, not one.** The collector keeps `watermark` (highest timestamp
it has *seen* — drives toasts) separate from `readMark` and per-thread
`readMarks` (highest timestamp *you* have looked at — drives the badge and the
dots). Fold them together and the badge flashes to 1 and resets on the next
poll. Yes, that shipped once.

**Unread is a ledger, not a window.** The latest 150 rows are enough for normal
previews, but unread counts and oldest-unread timestamps live in a metadata-only
per-chat ledger. The Mac's complete read-state snapshot refreshes this ledger
without fetching message bodies. Older bridges fall back to expanding the fetch
to cover new arrivals and outstanding unread. An unread cannot fall off the
preview window or remain counted after deletion.

**Reads reach the Mac through its menu bar.** Set `push_read=thread` in
`~/.config/blip/bridge.conf` to synchronize each direct conversation you read.
The default `all` synchronizes only the explicit mark-all gesture; `off` keeps
read actions local. Per-thread actions briefly select the conversation in
Messages and restore the previous app's focus. With `push_read=thread`, a
group read reaches the Mac through Messages' groupid link, not only mark-all.

Read/unread actions are saved before contacting the Mac, verified against
Messages' database, and retried after temporary failures or reconnects.
Permission errors stay visible in Blip until resolved. A newer inbound beyond
the visible `--seen` timestamp cancels an old read retry so it stays unread.
A complete metadata-only `imsg read-state` snapshot reconciles blue dots even
for conversations outside the recent-message window. Confirmed local overrides
are retired, allowing later Mac/iPhone changes to take effect. Both updated
Mac tools require the sibling `read_state.py` module.

The *mark all read* link (and `a`) is there while it has something to do: Blip
counts an unread, or the Mac still does. Each poll asks the Mac for its own
count, so with the default `push_read=all` the link stays after you read a
conversation here (the phone has not been told) and goes once the Mac is caught
up too. With `push_read=off` it follows Blip's count alone. When Blip cannot
ask (no snapshot, or `hide_spam` / `hide_unknown` keep senders out of it) the
link stays. Its line keeps its place either way, so nothing moves when it goes.

Mark-all records when you clicked. If an attempt fails, Blip waits for a
complete snapshot. In `thread` mode it retries individual conversations up to
that time. In `all` mode it retries the bulk action only if there are no newer
unreads. A snapshot taken during an action cannot confirm a later gesture. Service
conversations whose identifiers cannot be opened individually keep a local
read marker; they require a later successful mark-all in Messages to sync.
A locked Mac refuses UI read actions promptly; unlocking is still required
for those actions to reach Messages.

`push_read` in `bridge.conf` takes three values, and the default surprises
people: **`all`** (the default) pushes *only* on the mark-all gesture, so
reading one conversation in Blip clears its dot here and leaves your iPhone's
badge alone. **`thread`** also pushes each unread conversation you read, including groups.
It briefly brings Messages forward on the Mac, then restores the previous app.
Groups are addressed by their identifier, never their name or last speaker.
Messages in iCloud must be enabled on your devices for Apple to propagate
that read state; your Messages read-receipt settings still apply. **`off`** keeps the Mac out of it entirely. `qs ipc call
nixfred.blip status` reports the live value as `read_push=`. Every push records
its outcome in `~/.local/state/blip/push-read.log` (no message content), so
"did that reach the Mac?" has an answer.

**Groups send by GUID.** A group's `handle` is the last person who spoke.
Blip uses the full group GUID supplied by `imsg groups` and checks it against
the conversation or a confirmed alias. Text, retries, files and FaceTime
links share this check. If a file batch encounters a changed group identifier,
it stops so you can reopen the conversation and verify the destination.

**When delivery is uncertain**, check Messages on your Mac before you send
again. A lost connection can happen after Messages accepted a send. Blip
offers **Try again** only for a definite failure of a plain text message.
Files and captions get separate acknowledgments. If only one succeeded,
check the remaining draft before retrying it.

**Start a new group with `+`.** Search for a person, select their address, then
search again to add more people. Remove a recipient with the × on their chip.
Choose **Start conversation** when everyone is selected, then send the first
message. Selecting just one person opens a direct conversation.
If an existing group has exactly the same recipients, Blip sends there and
opens that conversation. If several match, it resumes the most recently active
one. Groups with additional people do not count as a match.

The first group message uses the Mac's native Messages compose window and
requires the Mac to be unlocked with Accessibility permission granted. It
verifies every selected address before sending, preserves existing compose
drafts, and restores the previously focused app. Attachments become available
after the first text message creates the group. Subsequent messages use its
confirmed GUID. If a send cannot be confirmed, Blip keeps the failed bubble
and asks you to check Messages before retrying; it never resends automatically.
Update the Mac bridge along with Blip to enable this feature.

**The self-thread lies.** A message you send yourself lands twice: once
`from_me=true`, once `from_me=false`, same timestamp and text. Every counter and
every bubble runs through `dedupeSelfEcho()` first or your own notes light the
badge forever.

**Deleted means deleted.** macOS keeps deleted messages in a 30-day "Recently
Deleted" bin that is still in `chat.db`. claude-on-mac's `imsg` hides those rows, so
a conversation you delete on the phone disappears from Blip within one poll of
the iCloud sync. `IMSG_INCLUDE_DELETED=1` shows them again.

**Notices are not messages.** Messages.app writes its grey centered notices —
someone joined, a group was renamed, location sharing started — into the same
table as messages, and never marks them read. `imsg` hides them, or every one
would be an empty bubble that counts as unread until the end of time.

**No message bodies are stored on Linux.** `~/.local/state/blip/state.json`
holds timestamps, unread counts, SHA-256 toast-dedupe keys, inferred self-chat
ids, and group metadata. It is written atomically with mode `0600`; legacy
plaintext toast keys are hashed on migration. No message text is persisted.
The 273,000-message history stays on the Mac where it lives.

## What it can't do

- **Send message edits or outgoing typing indicators.** Blip *displays* message
  edits and can show read-only incoming typing indicators (`typing=on`), plus
  opt-in tapbacks (1:1 and group text bubbles, `tapbacks=on`), inline replies
  (`replies=on`), Undo Send (`unsend=on`), and FaceTime Web Links
  (`facetime=on`) through Messages'/FaceTime's own Accessibility actions with
  SIP on. Sending edits and broadcasting your own typing state have no clean
  SIP-on path and stay out. Issue #69 has the history.
  (Showing *their* receipts on your messages works fine — that's in.)
- **Work without a Mac, or while the Mac sleeps.** Inherent to the approach.
  The widget dims and tells you.

## Development

```sh
bun test                                     # isolated home and synthetic bridge tests
python3 scripts/test-send-service-ui.py       # Qt 6, no desktop required
python3 scripts/test-receipt-line-ui.py
scripts/demo/blip-shots                      # regenerate docs/img/*.png
```

Logic lives in TypeScript where it can be tested; QML only renders. Every
layout bug so far was found with `grim` and eyeballs, not by reading code —
screenshot your changes. See [CONTRIBUTING.md](CONTRIBUTING.md) for the
full checks and [CLAUDE.md](CLAUDE.md) for the invariants.

**Screenshots without anyone's messages.** A messaging client's real screen is
a private conversation, and blurring is not privacy. `scripts/demo/blip-shots`
builds a sandbox `HOME` whose `bin/imsg` is a fake bridge
(`scripts/demo/fake-imsg`, fixtures in `scripts/demo/fixtures.json`), then runs
the shipping collector, thread loader, avatar fetcher and QML against it in a
throwaway Quickshell instance and writes `docs/img/*.png`. Same code paths,
invented people. Change the fixtures and re-run to document a new feature.

## Contributing

Pull requests welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) (short; the
one rule that matters: never test sends against a real contact). Security
reports go through GitHub's private reporting, not issues.

## Credits

Built by Fred Nix and Larry (his Claude Code collaborator) — 1.0 in one
evening, 2.0 the next — on
[Omarchy](https://omarchy.org). The Mac side is entirely
[claude-on-mac](https://github.com/nixfred/claude-on-mac) — it predates Blip,
and it's the reason this took an evening, not a week.

**Contributors:** [@jethrojones](https://github.com/jethrojones) — `blip-check` across every Contacts source (#2).

MIT.


### Export a contact

In Contact review, choose the exact matching source card. **Copy vCard** copies
a real `.vcf` file: press Ctrl+V directly in an app that supports pasting files,
such as a file manager or an email attachment editor. Clipboard-history menus
may retain only text and images, so selecting that entry again may lose its
file type. Support for file pasting depends on the receiving app.

**Copy vCard** and **Save vCard…** name the file with the contact’s nickname,
or first name when no nickname is set (for example, `Ex.vcf`).

**Save vCard…** lets you choose Downloads or another folder. It saves a named
`.vcf` you can attach, drag, or keep; existing files are preserved by adding a
number to the new filename. Neither action changes the contact on the Mac.
