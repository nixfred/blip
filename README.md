<p align="center">
  <img src="docs/blip-3.svg" alt="Blip 3.0. iMessage on Omarchy." width="100%">
</p>

<p align="center">
  <a href="#install"><strong>Install</strong></a> ·
  <a href="#update-blip"><strong>Update</strong></a> ·
  <a href="#whats-new-in-302">What's new</a> ·
  <a href="#keyboard">Keyboard</a> ·
  <a href="#privacy">Privacy</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

<p align="center">
  <a href="CHANGELOG.md"><img alt="Blip version 3.12.0" src="https://img.shields.io/badge/version-3.12.0-0a84ff?style=flat-square"></a>
  <a href="https://github.com/nixfred/blip/actions/workflows/ci.yml"><img alt="Continuous integration" src="https://github.com/nixfred/blip/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <img alt="MIT license" src="https://img.shields.io/badge/license-MIT-lightgrey?style=flat-square">
</p>

# Blip 3.12.0

Read and send iMessages from the **Omarchy bar** or a **two-pane window** on
Linux. Click the speech bubble for a quick reply. Double-click it to keep your
inbox beside your work.

**You need a Mac** signed in to Messages, awake and reachable over SSH.
Your Mac sends the messages. Blip runs on Linux. SIP stays on.

<img src="docs/img/blip-3-actions.png" width="100%" alt="Blip 3.0.1 in the app window. A captioned poster has a menu with tapbacks, Reply, Quote and reply, Copy image and Save image.">

*The shipping app with fictional contacts and messages. The menu shows two
[optional Mac features](#mac-actions), tapbacks and native replies.*

## What's new in 3.2.0

- **Search** with `/` or use `Ctrl+F` in a conversation. Choose a message
  to see it highlighted with nearby messages, then use Previous, Next or Back.
  Back returns to the results. Close returns to your original place.
  Combine text with `from:me`, `from:"Test Person"`, `on:2026-12-01`,
  `after:2026-11-01`, `before:2026-12-31`, or `has:photo`, `has:file`,
  `has:attachment` and `has:link`. Dates follow your desktop calendar.
- Click the unread count beside **Blip** to filter the list. The grid button in a conversation opens
  **Photos**, **Files** and **Links**. Open an attachment or choose the row
  to see its context. Photos is a grid of pictures and
  videos, where the caption leads to the message, and all three go on as you scroll.
- **Save message**, **Remind in 1 hour** or **Remind in 24 hours** in a
  message's menu. Open them from the `⋯` menu on that desktop.
  Blip checks due reminders every 30 seconds while running and catches up
  on startup. A generic notification keeps the message off the lock screen.
- **Mac connection** in the `⋯` menu shows the last good sync, poll duration, recovery time,
  live updates, read issues and whether the Mac tools match this app. **Update**
  shows when they do not and runs `blip-setup` in a terminal. **Check** makes
  a read-only connection check. **Reconnect** refreshes the watch and list.
  **Copy report** puts only those status fields on your clipboard.
- A lost connection after sending can leave delivery uncertain. Blip
  checks for a matching message on reconnect or when you reopen the
  conversation. It never resends an uncertain message on its own.

[Update both sides](#update-blip) · [Release notes](CHANGELOG.md)

### Also in 3.0.2

**Right-click a group** to pin it, mark it unread or hide alerts. Blip
checks which conversation Messages selected on the Mac. If it can't confirm
the target, the action stops. Blocking stays limited to direct chats.

| Try it | What changed |
| --- | --- |
| Move through pinned chats with the [arrow keys](#keyboard) | Up and down remember your column, even across a short row. |
| Drag the bar icon and reopen Blip | The panel follows the icon. Unavailable menu actions look dim, and reactions sit clear of the words. |
| Turn the wheel on Qt 6.12 | A notch moves 120 pixels at default gain. [Acceleration and touchpad momentum](#scrolling) are optional. |
| Open a chat with [shared city](docs/SHARED-CITY.md) enabled | Blip handles local phone numbers, “Nearby”, spelled-out ages and a slow Find My launch. |

**Location detail is your choice.** City sharing stays off by default.
Adding `shared_place=on` alongside `shared_city=on` can show a venue,
personal label or street address to anyone looking at the window.

[Update both sides](#update-blip) · [3.0.2 release notes](https://github.com/nixfred/blip/releases/tag/v3.0.2)

## What's new in 3.0

**Right-click the thing you want to answer.** A friend sends a photo with a
caption, then the conversation moves on. Choose **Reply** on the photo and
Blip keeps a thumbnail above your draft so you can check what you're answering.

- **[Tapbacks](docs/reactions.md)** now work across delivered messages in direct
  and group chats, including photos, PDFs, voice messages, links and app cards.
  Pick a classic reaction, reuse a recent emoji or search for one with **+**.
- **[Native replies](docs/replies.md)** now include captioned attachments in
  one-to-one chats. **Quote in draft** and **Copy message** are also available
  when the attachment has text.
- **[Spelling suggestions](#spelling)** appear when you right-click an
  underlined word. Choose from up to five local Hunspell suggestions, or use
  Cut, Copy, Paste and Select all anywhere in the draft.
- **[FaceTime Web Links](#facetime-web-links)** wait for your Mac to join the
  call before Blip sends the invite or opens the Linux browser. If the Mac
  can't join, nobody gets a dead link.

### What 3.0.1 fixes

**Lost the connection after pressing Enter?** If Blip can't confirm delivery,
it shows **Delivery unconfirmed**. Check the conversation before trying again.
If you're already offline, Enter leaves your draft in place.

File batches track each confirmed upload separately. The Mac checks that the
attachment reached the intended conversation before sending its caption.
Read marks survive reconnects without clearing newer arrivals. Desktop
notifications show the sender and **New message**, keeping the preview in Blip
unless you set `notify_preview=on`.

[3.0.1 release notes](https://github.com/nixfred/blip/releases/tag/v3.0.1) ·
[Original 3.0 release](https://github.com/nixfred/blip/releases/tag/v3.0.0) ·
[All changes](CHANGELOG.md)

## Update Blip

**Update both sides together.** Search filters, message context and bridge
diagnostics need Mac tools from the same version. **Mac connection** says when they do not match and offers to update them.
For an existing Omarchy plugin installation, run these on Linux in order.

```sh
omarchy plugin update nixfred.blip
"$HOME/.config/omarchy/plugins/nixfred.blip/scripts/blip-setup"
omarchy-restart-shell
qs -p /usr/share/omarchy/shell ipc call nixfred.blip status
```

The plugin manager tracks `main`. The wizard reuses your saved Mac address and
updates the Linux shims and Mac tools. Restart the shell so keyboard shortcuts
reach the new plugin instance. For a first install, [start here](#install).

Using the CLI directly? Pass message bodies with `--text-stdin` and
`send-file.ts` captions with `--caption-stdin`. Positional text is no longer
accepted. See the [migration notes](CHANGELOG.md).

## What you get

<p align="center">
  <img src="docs/img/blip-3-panel.png" width="48%" alt="The compact bar panel with pinned conversations, three unread dots and search.">
  <img src="docs/img/blip-3-reply.png" width="48%" alt="A native reply in the panel with the original poster thumbnail and caption above the draft.">
</p>

**In the bar**, the badge counts unread messages. Middle-click to refresh or
right-click to mark everything read. **Settings ▸ Notifications** gives each of the two buttons something else to do:
mark all as read, refresh, open a menu with all of it, open the app window, or nothing (`bar_right_click=` and
`bar_middle_click=` with `read`, `refresh`, `menu`, `app` or `off`). Open the panel and your Mac's pinned
conversations appear in the same order, above the rest of the inbox.

Drag the line beside the window's sidebar to resize it; pulled all the way in, it becomes a column of avatars.
Double-click the line for the usual width.

Unsent text appears beside **Draft** in the conversation list. Pinned
conversations show a Draft label under the name. Choose [**⋯ → Drafts**](docs/img/drafts.png) to
see unfinished conversations in the current folder, then click **Drafts ×**
to return. Sending or clearing the last draft ends the filter. The panel and
window share drafts in memory until the shell restarts.

**In the window**, move through the sidebar with `j` and `k`. Previewing a
thread leaves its blue dot alone. Press `Enter` to open it, `u` in the list
to toggle read status, `/` to search or `n` to start a conversation. Blip
remembers the window size and whether it was open across shell restarts.

When you open an unread conversation, [**New Messages**](docs/img/first-unread.png) marks the first unread
message. If the new messages fit, the view stays at the bottom. Otherwise,
use the numbered down arrow to jump to the latest message. Messages arriving
while you read leave your place alone. Opening the conversation still marks
the loaded messages read, while previewing it leaves the unread dot alone.

### Catch up from 2.3

| Since | What you can do |
| --- | --- |
| **2.4** | Navigate messages from the [keyboard](#keyboard), send a message and keep typing while it travels to the Mac. |
| **2.5** | View photos inline, copy the image itself or save the original. A video shows its first frame and plays where it is. Paste an image, drop a file or type `/attach <path>` and add a caption. |
| **2.6** | [Save a sender](#save-a-new-contact) to Contacts, opt into [security-code autofill](#security-code-autofill) and tune wheel and touchpad scrolling separately. |
| **2.7** | React with any emoji, reply inline, see [stickers](docs/STICKERS.md) and seek through [voice messages](docs/AUDIO.md) on a waveform. |
| **2.8** | Match your [desktop type size](#fonts) or choose your own. Long-running SSH sessions now close when Blip stops. |
| **2.9** | Type `:tada:` for 🎉, search the [emoji picker](docs/emoji-picker.md), block a sender, or opt into incoming typing indicators, Undo Send and FaceTime links. |

**Links and files.** Right-click a link and choose **Share link…** for a QR code,
LocalSend, copy or open. An incoming link can open the sheet while Blip is
visible. Sending a link leaves the sheet closed.
[See the share sheet](docs/img/share-sheet.png).

**Street addresses.** An address in a message is underlined, as in Messages.
Click it and the map opens in a window of its own: no tabs, no address bar,
floating in the centre of the display at a quarter of its size, with Blip
left open beside it (when Blip's popout is where the centre is, the map
opens next to it instead of under it). Close the map and you are back in
Blip; click Blip and you are typing in it again, the map still there. The
map is the one your desktop uses for `geo:` links (`xdg-mime default
<handler>.desktop x-scheme-handler/geo` chooses one; with none set up it is
OpenStreetMap). The address goes to the web map only on click, via a
single-use local redirect. Native-only handlers and unknown templates
require **Copy address**. The setting `map_window=off` in
`~/.config/blip/bridge.conf` opens a web map as a tab in your browser
instead. Right-click for **Open in Maps** or **Copy address**. North
American addresses, for now.

**Tracking numbers.** A UPS, USPS, FedEx, DHL or Amazon tracking number is a
link to the carrier's own page, in the same small window as the map. With a
message selected, `p` opens it; when there are several, pick one by number.
FedEx's and DHL's plain numbers are recognised only when the message names the
carrier or says it is a tracking number. The number goes to the carrier only
when you open it. `track_window=off` opens these in a tab in your browser.

**Days and times.** "Wednesday 12/30", "tomorrow at 7" or "from 5-5:50" is
underlined too. Click it for a small card with the event filled in: a title
from the message, the place if it names one, the day and the hours. Change
what you like, and the event goes to the calendar app your desktop opens `.ics`
files with (`xdg-mime default <app>.desktop text/calendar` chooses one), which
asks which calendar to put it in. By key it is `e` on the selected message; when
a message names more than one day or time the card shows them all, and `Ctrl+1`
to `Ctrl+9` or a click changes which. `Shift+Tab` from the title goes to them:
the arrows (or `1` to `9`) pick, `Tab` only moves along. With no calendar app it is saved to
Downloads as a file any calendar can import. English, for now. With
`place_search=on` in `~/.config/blip/bridge.conf` the location is suggested as
you type; what you type there then goes to `photon.komoot.io`, a free search
over OpenStreetMap, so it is off by default.

**SMS and RCS.** Conversations your iPhone forwards to Messages can appear
alongside iMessage, including short codes. Blip shows [delivery and read
receipts](docs/delivery.md) when the service provides them.

**Notifications.** Choose which people can interrupt you. Click an alert
to open that conversation with the draft focused.
[Configure notifications and muting](#notifications).

**Shared city.** If someone already shares their location with you through
Find My, `shared_city=on` can show their city beneath their name. Older
observations include their age. `shared_place=on` also shows a named place, a
label or a street as Find My writes it.
[See the Mac requirements](docs/SHARED-CITY.md).

## How it works

<img src="docs/bridge-3.svg" width="100%" alt="Blip on Linux communicates with Messages on your Mac over SSH in both directions.">

1. **Linux draws the interface.** The Omarchy widget and app share one view of
   your inbox. Quickshell renders it and Bun runs the TypeScript helpers.
2. **SSH connects your machines.** Setup creates a dedicated key restricted
   to the bridge tools. A watcher signals changes and polling covers gaps.
3. **The Mac runs Messages.** The bridge reads `chat.db` in read-only mode
   and asks Messages to send. Message bodies travel over standard input.
   If the Mac sleeps, the widget dims until it can reconnect.

## Privacy

Blip requires no separate account and collects no telemetry. **Messages,
attachments and update signals travel over SSH** between Linux and your Mac.
Messages keeps the conversation history on the Mac. The Linux app shows
previews in memory. Its desktop notifications identify the sender and say
**New message** so the preview stays out of process arguments and notification
history.

Linux caches metadata, avatars, attachments and link previews. Fetching a
preview can contact the linked site; a post on X is read from X's own embed
service. Set `link_previews=off` to disable that
lookup. With `mac_link_cards=on` (off by default) the Mac makes the card for a
link you sent or a post on X, with the framework Messages uses for its own. See the [storage inventory](docs/PRIVACY.md) and
[security notes](docs/SECURITY.md).

## Install

The Mac tools ship with the plugin in [bridge/mac](bridge/mac). Allow about
ten minutes for setup and keep the Mac's screen within reach.

### Requirements

- **Mac** running macOS 13 Ventura or newer, signed in to Messages with
  Messages in iCloud enabled. Install Xcode Command Line Tools with
  `xcode-select --install`. Linux needs SSH key access to this Mac.
- **A logged-in Mac desktop** where Messages can run. Use the screen or
  Screen Sharing to approve the two prompts. After a reboot, sign back in
  before sending. See [Keeping the Mac awake](#keeping-the-mac-awake).
- **Linux** running [Omarchy](https://omarchy.org) with Hyprland and the
  Omarchy shell. The wizard checks for `bun`, `jq`, `openssh`, `libnotify`,
  `wl-clipboard` and `xdg-utils` and prints the install command for missing
  packages. The **Save vCard…** and **Save image…** pickers use `zenity`.

> **Use only your own number for a test message.** Setup checks the
> connection without sending a message.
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
`~/bin/imsg-reply`, `~/bin/imsg-unsend`, `~/bin/imsg-edit`, `~/bin/imsg-delete`, `~/bin/imsg-download`, `~/bin/imsg-typing`, `~/bin/imsg-facetime`,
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

**5. Optional shortcuts.** [Bind the app or the panel](#open-blip-with-a-shortcut)
if you want to launch Blip from the keyboard. See [Update Blip](#update-blip)
when a new release lands.

## Settings

The Linux bridge reads `~/.config/blip/bridge.conf`. Keep your existing
`host=` line and add only the settings you want.

[Fonts](#fonts) · [Scrolling](#scrolling) · [Notifications](#notifications) ·
[Mac actions](#mac-actions) · [Keeping the Mac awake](#keeping-the-mac-awake)

### Fonts

Blip uses the first available family in this list.

| Font | Appearance | Where to get it |
| --- | --- | --- |
| **SF Pro** | The Messages typeface | [Apple](https://developer.apple.com/fonts/) or [otf-san-francisco](https://aur.archlinux.org/packages/otf-san-francisco) on the AUR |
| **Inter** | Open source and designed for screens | [Inter](https://rsms.me/inter/) or `sudo pacman -S inter-font` on Arch |
| **Theme font** | Matches Omarchy | Already installed |

Blip ships no fonts. If neither SF Pro nor Inter is available, `blip-setup`
offers to install Inter. Set `ui_font=theme` to always use the Omarchy font.
Set `ui_font_size=14` to override the desktop text size. Values from 9 to 24
set bubble text in pixels. Set `avatar_size=56` (32 to 88, default 56) to
customize contact picture size, or adjust **Contact photo size** (`-` / `+`) directly
inside the `⋯` menu.

### Clock and dates

The default time follows your locale. Dates use `Aug 28` for this year and
`Aug 28, 2025` for another year. To customize the display, use Qt format
strings on the widget entry in `~/.config/omarchy/shell.json`.

```jsonc
{ "id": "nixfred.blip", "timeFormat": "HH:mm", "dateFormat": "dd.MM", "dateFormatWithYear": "dd.MM.yyyy" }
```

### Scrolling

Blip follows Hyprland's `input:scroll_factor` by default. If one click on a
high-resolution wheel skips several messages, adjust Blip independently.
The wheel and touchpad gains both default to 1 and accept 0.05 to 10.

```ini
scroll_gain=0.25
touchpad_scroll_gain=0.5
smooth_scroll=on
```

Blip reloads these settings on save. Smooth scrolling is optional and applies
only to the wheel. Each notch glides for 180 ms and fast turns add up.
Touchpad scrolling stays direct. The `status` command reports live values.

**A wheel that reads slowly and travels fast.** A gain small enough to read
by, a line or two a notch, makes a spin of the wheel go nowhere.
`scroll_accel` keeps the slow notch and lets a notch that comes at speed move
further. It accepts 1 to 10 and defaults to 1, which is no acceleration.

```ini
scroll_gain=0.25
scroll_accel=4
```

With these a slow notch moves 30 px, about two lines, and clicking through a
conversation a notch at a time is unchanged. From about ten notches a second
each notch moves further, and a freewheeling spin gets the whole multiple, so
forty notches flicked in half a second move about 4,150 px where the gain
alone moves 1,200. Each notch still lands at once: this is a distance that
depends on how fast the wheel is turning, not an animation. A touchpad is not
affected. `status` reports it as `scroll_accel=`.

**A touchpad that coasts (opt-in).** By default a list stops where the finger
leaves it.

```ini
touchpad_momentum=on
```

With this a list goes on when the finger lifts at speed, from the speed it
had, and slows to a stop over about a second. A slow finger, or one that
rests before it lifts, leaves the list where it is, and a finger back on the
touchpad ends the coast. The finger's own movement is still applied at once;
only what comes after the lift is animated. `status` reports it as
`touchpad_momentum=on`.

### Name a group

Right-click an iMessage group, or open its `⋯` menu, and choose **Rename group…**. Messages
on the Mac makes the change, so everyone in the group sees it, and it takes about ten
seconds. An empty name goes back to listing the members. Messages keeps no name for an
SMS or RCS group, and a person's name comes from Contacts.

### Settings

Open **Settings** from the **⋯** menu over the list, from the bar icon's menu (`bar_right_click=menu`), or with
`Ctrl+,`. A change takes effect at once; there is no Save button.

The sheet shows `~/.config/blip/bridge.conf` and has no settings of its own. One row is only half in that file:
**Unknown senders** also turns Messages' own switch on the Mac (see Spam and unknown senders). A change there rewrites
one line of that file and leaves your comments and every other line alone. An edit made in your editor
shows up in the open sheet. The lines that connect to the Mac (`host`, `key`, `python`, `remote_bin`,
`bin_dir`) are changed in the file or by `scripts/blip-setup`; **Open file** opens it. So is
`automation`, which lets any program you run read and send your messages.

### Recording a voice message

`voice_messages=on` puts a microphone beside the draft. Click it or press `Ctrl+M`, talk, and press it again:
the recording waits in the draft, where a click plays it, and the blue arrow or Enter sends it. It arrives as an audio file to tap
and play, not as Messages' own voice bubble; see [docs/AUDIO.md](docs/AUDIO.md#recording).

### Voice message transcripts

`transcripts=on` offers **Transcribe** under a voice message. [Voxtype](https://github.com/peteonrails/voxtype)
writes the words down on this computer, with no network, and only when you ask.
It has to be installed with a Whisper model; see [docs/AUDIO.md](docs/AUDIO.md#transcripts).

### Notifications

**Toasts** — desktop notifications fire only for allowed handles; everything
else still counts and still shows. To hear about everyone instead, put this in
`~/.config/blip/bridge.conf`:

```ini
notify=all
```

Then **Silence Blip notifications**, in a conversation's menu, quiets that one: a
person, a group or a business. It is kept under `deny` in the file below. A
person you quiet is still heard in a group. Conversations with **Hide Alerts**
on, blocked and muted ones, Spam, your own thread and reactions stay quiet.

A notification says **New message**, under the sender's name or the group's.
`notify_preview=on` shows what the message says instead. Such a notification
is not kept, so it will not be in the notification center afterwards.
`notify_preview=keep` leaves it there. Omarchy saves its notification center to
a file, so the text of those messages is then on disk for up to a day. The avatar is kept
for it as well, as an icon in `~/.local/share/icons/hicolor/192x192/apps/`.

`notify_stay=on` keeps a notification on screen until you click or dismiss it. Security codes still
go away by themselves.

Without `notify=all` you choose who is heard. Right-click a person's conversation row or
pinned avatar, or use the **⋯ (Conversation actions)** button in their thread, and choose
**Allow Blip notifications**. The same menu offers **Silence Blip notifications**
when that conversation's phone number or email is already allowed.
These are local desktop toasts, separate from Messages' **Hide Alerts** on the
Mac. Without `notify=all` the control is available for direct phone/email conversations,
not groups; it does not send messages, mark them read, or require `automation=on`.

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

**Spam and unknown senders** — Blip keeps the lists the Mac's Messages keeps.
Spam is always one of its own, in the `⋯` menu. Unknown Senders is one only
while **Screen unknown senders** is on in Messages ▸ Settings ▸ General on the
Mac: Blip then shows an *Unknown* button beside the unread count. While it is
off, which is how a Mac comes, unknown senders are in the main list like
everybody else. The bar badge counts the main list.

**Settings ▸ Senders ▸ Unknown senders** is that choice in one place:

- **Show** and **Separate** turn Messages' switch off and on, on
  the Mac. Blip opens Messages' Settings there, presses it and closes them again,
  which takes about a second, needs Accessibility and cannot be done while the
  Mac is locked. Turned on the Mac itself, it shows in Blip within about a minute.
- **Hidden** (`hide_unknown=on`) leaves them on the Mac and your phone. Blip
  does not fetch those chats: they are in no list and no search, and nothing
  notifies you. It rules whatever Messages is set to. Security codes are the one
  exception, because most come from a sender Messages has never seen: with
  `otp_autofill=on` Blip still looks at what such a sender sent in the last five
  minutes, offers a code it finds there and drops the rest.

Notifications follow what you chose above: with `notify=all` an unknown sender
is heard and Spam is not, and somebody you allowed is heard from any list. A
verification code still surfaces from any list. A
fundraising blast that Messages left in the inbox still needs the mute list.

**To move somebody out of Unknown Senders**, right-click the conversation and
choose **Mark as known**. Blip presses **Mark as Known** in Messages on the Mac, so
Messages comes to the front there for a few seconds. There is no way to put a
conversation back. Needs the current `imsg-read` on the Mac (`blip-setup`).

**To move a conversation out of Spam**, right-click it and choose **Not spam**.
Messages asks there whether to report it as well; Blip answers **Move to
Messages** and never sends anything to Apple. It opens the Spam list in Messages
to do this, so it takes 10 to 20 seconds.

**Keep spam out of Blip** beside it (`hide_spam=on`) leaves out what Messages has
put in its own Spam list, security codes included. Blip does not decide what is
spam. As lines of the file:

```
# ~/.config/blip/bridge.conf — the shim re-reads this every call
hide_spam=on
hide_unknown=on
```

The list follows as soon as the file is saved. Default is off, which fetches the
chats and shows them where Messages does. Needs a `blip-setup` re-run (or a copy
of `bridge/mac/imsg` to the Mac) so `--hide-spam` / `--hide-unknown` exist on the
far side.


**Outside North America:** set `country_code=44` (etc.) in
`~/.config/blip/bridge.conf` so a number typed without a country code in
"New message" resolves correctly. Contacts saved without a country code
(`123 45 678`, `07700 900123`) get their name and photo the way Contacts
resolves them: the Mac's own region fills in the code. Green-bubble (SMS/RCS)
conversations send on their own service automatically.

**iMessage or text, one to one.** Blip picks, the way Messages does, so there
is nothing to set:

- While the newest iMessage in a conversation got through, the next message is
  an iMessage, also after an SMS or RCS from them. That is mostly an iPhone
  that had no data for a moment.
- When Apple says the number is not on iMessage, the Mac sends the same
  message once more, as RCS or SMS, whichever they last used. It then says
  **Sent as Text Message**, and the conversation stays green until they write
  on iMessage or one gets through again.
- Somebody who has gone on writing by SMS or RCS for more than a month since
  the last iMessage gets a text at once.
- A message that has not arrived after three minutes says **Not Delivered
  Yet**. Mostly their phone is off or has no data, and it arrives when that is
  over. **Send as Text Message** beside it (**Send as SMS** for an RCS one)
  makes a text of it, pictures too, and the conversation stays green until an
  iMessage gets through again. You need not wait for those three minutes:
  `Shift` `T` on the selected message, or `T` in its menu, does it at once.
  If the first one arrives after all, they have it twice. After an hour a
  notification says it too. [How it works](docs/delivery.md).

Only a refusal is followed by a text by itself. After any other failure the
message may still have arrived, so it says **Not Delivered** and you decide.
An SMS is not end-to-end encrypted. The Mac can send texts only while the
iPhone has it under **Settings → Apps → Messages → Text Message Forwarding**;
without that the message stays **Not Delivered**. Groups are unchanged: they
send by chat id. A `prefer_imessage=` line from an earlier version is ignored.

## Mac actions

These features are experimental and **off by default**. Add individual lines
to `~/.config/blip/bridge.conf` after updating both sides. The Mac needs a
logged-in desktop session and the relevant Accessibility and Automation
permissions. Messages can briefly take focus on the Mac.

| Setting | What it enables |
| --- | --- |
| `tapbacks=on` | [Reactions](#tapbacks) to delivered messages in direct and group conversations |
| `replies=on` | [Native inline replies](#native-replies), in direct conversations and groups |
| `unsend=on` | [Undo Send](#undo-send) for your own plain text, within two minutes |
| `edit=on` | [Edit](#edit) your own plain text in an iMessage chat, within fifteen minutes |
| `delete=on` | [Delete](#delete) a message from all your own devices |
| `icloud_attachments=on` | [Files the Mac does not have](#files-the-mac-does-not-have) are fetched from iCloud. On the Mac, Messages switches to that conversation, in the background |
| `link_card_send=on` | Send a link through Messages' own window, so the other person gets its preview. Needs Accessibility; brings Messages forward for a few seconds |
| `typing=on` | [Incoming typing indicators](#incoming-typing-indicators) for conversations visible to Messages |
| `facetime=on` | [Creating FaceTime links](#facetime-web-links) in sendable direct and group chats |

### Tapbacks

Right-click a message, or go to it with `PgUp` and `j` / `k` and press `r`.
The classic reactions come first. Choose with keys `1` through `6` (`0` opens every emoji) or the
arrow keys and `Enter`. Pick your current reaction again to remove it.
Press `↓` for recent emoji or choose **+** to search the catalogue. `↑` from
the reactions goes round to the last row of the menu.

To see whose they are, rest the pointer on a message's tapbacks: a card names each person, with
their photo, in the order the emoji have on the bubble. Click the tapbacks to keep it open, or press `w` on
the selected message. `Esc` or a click elsewhere puts it away. This needs no setting.

The menu offers reactions on delivered messages with a message identifier,
including photos, attachments, voice messages, links and app cards. Pending,
failed, scheduled and withdrawn messages are excluded. The Mac helper checks
the target again before it acts.

Run the permission check over SSH with someone at the Mac to click Allow.
The helper expects English action names and can bring Messages to the front.

```sh
ssh you@your-mac 'python3 "$HOME/.blip/bin/blip-check" --markread'
```

On macOS 27, the **Tapback Details…** action opens the picker on the selected
bubble, including older messages. Blip dims the reaction until it sees the
matching database entry. If Messages can't identify the target, Blip reports
the failure and leaves the conversation alone. See [the reaction guide](docs/reactions.md)
for the CLI, custom emoji and verification details.

### Native replies

With `replies=on`, go to a message with `PgUp` and press `t` or choose **Reply**.
The conversation goes out of focus around the message you answer, as in
Messages. A reply can carry one file; `Esc` or a click on the conversation cancels it.
Blip supports direct messages with plain text, a single picture or an
attachment with a text caption. Links, app cards, voice messages and groups
are outside this feature. `t` falls back to quoting when a native reply
is unavailable. See [how the Mac verifies a reply](docs/replies.md).

### Undo Send

Right-click a message you sent in the last two minutes, or select it and
press `Ctrl+E`. Enable the action with `unsend=on`.

From a terminal:

```sh
imsg-unsend --guid <message GUID>          # dry run: says what it would do
imsg-unsend --guid <message GUID> --yes    # does it, then waits for chat.db
```

The tool refuses anything two minutes old or older before it touches Messages.
Success is the sent row withdrawn in `chat.db`. A press that does not move
that row fails and is not retried. It works on your own plain-text messages,
in direct chats and groups (no pictures, links or cards). On the conversation with
yourself, Undo Send withdraws the sent copy and the copy Messages keeps for
you can still show the text, so that test does not prove the other phone
shows a tombstone. Messages comes to the front while it runs, the same way a
tapback does. It needs the same grants as tapbacks and does not ask for a new
one. Each run's outcome (code and exit status, never text) is appended to
`~/.blip/unsend.log` on the Mac. Measured on macOS 27.0.1 (`Undo Send`); if
Messages names it something else on another locale or version, the tool reports
that and presses nothing.

### Edit

With `edit=on`, right-click a message you sent in the last fifteen minutes and choose
**Edit**. The bubble becomes the field, as in Messages: `Enter` or ✓ saves, `Shift+Enter`
starts a new line, `Esc` or ✕ gives it up. A refused edit keeps
your words for the next try, and the draft is not touched.

Apple allows five edits of one message. It works on what Undo Send works on: your own
plain text, in direct chats and groups, no links or attachments. Someone on an older system gets the
edit as a new message, as from any Mac.

```sh
printf 'new words' | imsg-edit --guid <message GUID> --text-stdin         # dry run
printf 'new words' | imsg-edit --guid <message GUID> --text-stdin --yes
```

It needs the grants replies need. Outcomes (never text) go to `~/.blip/edit.log` on the
Mac. Measured on macOS 27.3, in English: the bubble's action is `Edit`.

### Delete

With `delete=on`, **Delete…** in the message menu, or `d` on a selected message, deletes one
message from all your own devices, after asking. Others keep their copy, and Messages on the
Mac has yours under Recently Deleted for up to 30 days. It works on anybody's message in a
direct chat or a group: text, a link, or one file. Two that look the same within a minute of
each other are left alone.

```sh
imsg-delete --guid <message GUID>          # dry run
imsg-delete --guid <message GUID> --yes
```

It needs the same grants, and logs outcomes only to `~/.blip/delete.log`. Measured on macOS
27.3, in English.

### Files the Mac does not have

With Messages in iCloud, a Mac keeps only some attachments on its disk: macOS deletes others
again to save space, and never downloads some at all. In Blip such a photo is a ⚠ with its name.
With `icloud_attachments=on`, Blip has the Mac's Messages download it: a photo (or a video's first
frame) when it comes on screen, everything else when you click it. A ⏳ shows meanwhile. A file
usually takes two to three seconds, one after another. Blip keeps its own copy, so a picture seen
once stays in Blip's cache when macOS deletes it again.

```sh
imsg-download --id <attachment id>         # dry run
imsg-download --id <attachment id> --yes
```

It is off by default because Messages on the Mac shows the conversation while it does this. It
stays in the background, and the message stays unread. For a picture that was there before, its
window opens for about a second and is closed. While somebody is using Messages on the Mac, and
while you only glance at a conversation with something new in it, nothing is fetched. What iCloud
does not deliver keeps its ⚠, with the reason; a click tries again.

It needs Accessibility, as replies do, and logs outcomes only to `~/.blip/download.log`.
Measured on macOS 27.3, in English.

### Shown at once

Tapbacks, edits, Undo Send and Delete show in Blip as soon as you ask. The Mac does them one
after another behind that, in five to ten seconds each, and you need not wait. If one fails, the
message goes back to what it was, with the reason and **Try again** under it; with that
conversation out of sight, a notification says so too. What has not reached the Mac when the
Omarchy shell restarts is not done.

### Incoming typing indicators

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

### FaceTime Web Links

With `facetime=on`, click the video button in a sendable direct or group
conversation. The Mac creates an official FaceTime link through Accessibility
and joins the room with its camera off and microphone muted. **Only after the
Mac joins** does Blip send the link to the conversation and open a dedicated
Chromium or Brave window on Linux.

The Mac can then approve your Linux guest. Browser permissions persist in
`~/.cache/blip/facetime-browser`. Close the window or click **End** on the
active-call banner to leave the room on the Mac. The banner names the active
conversation if you switch chats. You can still open incoming FaceTime links
with `facetime=off`. FaceTime uses its own Mac lock so calls can run alongside
read updates and tapbacks.

### Blocking contacts

Blip automatically hides 1:1 conversations whose sender
is in Apple's iCloud-synced Blocked Contacts list (`com.apple.cmfsyncagent`) or
marked blackholed in `chat.db`, across chats, recent messages, read-state,
search, and threads (groups stay visible; pass `--include-blocked` or set
`IMSG_INCLUDE_BLOCKED=1` to override). Right-clicking any 1:1 conversation or
pinned tile, or opening the thread header `…` menu, also offers **Block
Person**: Blip records the handle in `~/.config/blip/blocklist.json` (`0600`)
so the conversation, unread dot, toasts, typing state, and search hits vanish
immediately even if the Mac is locked or offline, while `imsg-read --block`
syncs the block to Messages in the background. Locally blocked handles can be
reviewed and unblocked from **Blocked** in the list's `⋯` menu (or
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

**A Mac that has to lock,** because your employer manages it, say, can still be
the gateway with a macOS VM on it: the VM has a login session of its own, which
stays unlocked. See [A macOS VM as the gateway](docs/MACOS-VM.md).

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
  ~/bin/imsg-unsend ~/bin/imsg-edit ~/bin/imsg-delete ~/bin/imsg-download ~/bin/imsg-facetime ~/bin/imsg-typing ~/bin/contacts ~/bin/contact-save ~/bin/link-card \
  ~/bin/blip-bridged
ls ~/bin/*.pre-blip.* 2>/dev/null        # restore any of these you want back
```

**3. Config, state and caches.**

```bash
rm -rf ~/.config/blip       # bridge.conf, allowlist.json, mutelist.json, blocklist.json, emoji-recents.json
rm -rf ~/.local/state/blip  # state.json, window.json, push-read.log, audit-cache.json
rm -f ~/.local/share/icons/hicolor/192x192/apps/blip-*.png   # avatars kept for the notification center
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

## Open Blip with a shortcut

Add either binding to `~/.config/hypr/bindings.lua`. For the **bar panel**,
use Omarchy's panel toggle. On a multi-monitor bar, it opens on the first
screen's copy.

```lua
o.bind("SUPER + CTRL + M", "Blip", "omarchy-shell shell toggle nixfred.blip")
```

For the **app window**, this binding asks Hyprland which window is active.
It opens Blip, focuses an existing window or closes it if it's already in
front. Matching the Quickshell class and exact title protects other windows
with “Blip” in their titles.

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

## Keyboard

| where | key | does |
|---|---|---|
| panel or window | *(opening it)* | the cursor starts on the conversation with the newest message you received, so `Enter` opens it and the arrows go from there; in the window the right pane shows it without marking it read |
| panel | *(hiding it on a conversation: its hotkey, a click outside)* | the next open is that conversation again, with your place in it and your draft; `Esc` out to the list first for an open that starts at the list |
| list | `j` / `k` · `↑` / `↓` | move: the conversation below or above, and among the pinned conversations the one under or over this one. `↓` from the last row of pins is the first conversation under them, and `↑` from there is the pin you left; `↑` from the top row of pins is the search field |
| list (pinned) | `h` / `l` · `←` / `→` | the pinned conversation beside this one |
| list | `Enter` · `Space` · `1`–`9` | open the cursor row (in the window: put the keyboard in its draft) · open one of the first nine rows |
| list (window) | rest on a row | the right pane shows that thread, like Messages' sidebar — without marking it read; `Enter`, `→` or a click commits it. `Esc` from the draft hands the keyboard back to the list and leaves the conversation beside it, unread-safe again; `Esc` on the list closes the window |
| window | `→` · `←` | into the compose field (from a pinned conversation: once there is no other to its right) · back to the sidebar (from the start of the text, or an empty field) |
| list | `PgUp` / `PgDn` · `Home` / `End` | select the row at the edge of the view, then a screen further each press · first / last row — in the thread list, the search hits and the new-message picker alike |
| list | `r` | refresh |
| list | `Shift+U` or `a` · *Mark all read* link | clear every badge and dot — and tell the Mac, so your iPhone catches up too |
| list | `m` | open the `⋯` menu: saved messages, reminders, Mac connection. Arrows and `Enter` choose, `Esc` closes |
| list | `o` | open the app window, from the popout |
| list | `Tab` / `Shift+Tab` | walk the buttons on the title line and the search field; `Enter` or `Space` presses one, an arrow or `Esc` returns to the list. In the popout, `Tab` past the search field (or `Shift+Tab` from the list) goes to the bar's next panel, as in Omarchy's own |
| list | `u` | mark the cursor row as unread, or as read when it is unread: one key for both, as Messages' ⇧⌘U |
| list | `/` | search conversations by name as you type, then messages; `Enter` opens the highlight, `Tab` moves to the results (`j` / `k` and the arrows walk them, `/` returns to the field), `Esc` backs out |
| list | `n` · `+` button | Start a conversation by searching contacts or entering a number or email address. |
| list or messages | `?` | every shortcut, on a sheet. `Ctrl+/` opens it while you are writing too, and it is in the `⋯` menu |
| panel or window | `Ctrl+1` … `Ctrl+9` | open the corresponding pinned conversation, left to right then top to bottom; works while typing; unused numbers do nothing |
| thread | `Enter` | send (text, or the queued file with the text as caption) |
| thread | `:name:` | emoji as Slack types them: `:tada:` becomes 🎉 on the closing colon. The colon alone opens the emoji popup above the draft, the ones you use first, and each letter narrows it: arrows move, `Tab` or `Enter` inserts the selected one, `Esc` leaves the text as typed. The same emoji lead the tapback picker ([details](docs/emoji-picker.md)) |
| thread | `Ctrl+G` | open the searchable GIF picker (KLIPY, GIPHY BYOK, Recent, and local `~/Pictures/GIFs`) |
| thread | `Ctrl+V` | paste — an image on the clipboard becomes a queued file, text pastes normally |
| thread | `/attach <path>` + `Enter` | queue any file on this machine; drag-and-drop works too |
| thread | `↑` / `↓` | move through draft lines; on the first / last visual line, jump to the beginning / end of the draft |
| picture | `Esc`, `Space`, `q` or a click · `Enter` | put it away · open it in the desktop's own viewer |
| thread | `PgUp` (Fn+`↑` on a Mac keyboard) · `↑` at the very start of the draft | go to the messages, from any place in the draft: the topmost one on screen · the one just above the draft. The draft and its caret stay as they are |
| messages | `j` / `k` · `↑` / `↓` | one message down or up. `↓` from the newest goes back to the draft |
| messages | `PgUp` / `PgDn` · `Shift+PgUp` / `Shift+PgDn` · `Home` / `End` | a screen at a time · one message · the first or the last one loaded |
| messages | `Enter` · `Esc` · `Tab` | back to the draft, with the caret where you left it |
| messages | `Space` or `o` | open the attachment or link sheet |
| messages | `Ctrl+C` · `Ctrl+Q` · `Ctrl+S` | copy the text, or the picture itself for a picture-only message · quote it in a reply · save it, or unsave it |
| messages | `Ctrl+R` · `Ctrl+Shift+R` | remind in 1 hour, or cancel the reminder it has · in 24 hours |
| messages | `t` (or `Ctrl+Shift+Q`) | [reply inline](#native-replies) when enabled and available, otherwise quote it |
| messages | `Shift+T` | [send as a text](docs/delivery.md) a message that has not arrived |
| messages | `Ctrl+Shift+E` | [edit](#edit) your own message, with `edit=on` |
| messages | `d` or `Del` | [delete](#delete) it, with `delete=on`. Blip asks first |
| messages | `w` | [who reacted](#tapbacks), and with what. The same key or `Esc` puts it away |
| messages | `f` | forward it: pick a conversation, or type a name or number, and it is in that draft. Nothing is sent until you press `Enter` there |
| message menu | `c` · `q` · `s` · `r` · `R` · `t` · `E` · `d` | the same: save and remind, reply, edit, delete. Each row shows its letter. Lowercase `e` adds an event. |
| message menu | `f` · `u` · `T` · `o` · `l` · `L` · `S` · `w` | forward · Undo Send · send as a text · open its link, picture or file · copy the link · share it · save the picture or file · see who reacted |
| messages | `r` (or `Ctrl+E`) · `1`–`6` or `←`/`→` + `Enter` · `0` · `↓` | the message menu under the bubble · with `tapbacks=on`, the tapback with that number, or the one the arrows marked (the one you have takes it back) · every emoji, with a search field · the row of emoji you used lately, then the menu's rows · with `unsend=on`, Undo Send on a message you sent in the last two minutes |
| thread | `Home` / `End` · `Ctrl+Home` / `Ctrl+End` | start / end of the current line · start / end of the whole draft |
| thread | `Esc` | back to list (or clear a text selection first) |
| anywhere | `Esc` | close |

Drag the three lines in the menubar panel’s free corner to resize it: the bottom left when the icon is in
the right section of a top bar, where Omarchy holds the panel to the display’s right edge.
Its width and height are remembered across shell restarts in
`$HOME/.local/state/blip/panel.json`. The panel stays within the current display
and never exceeds 80% of that display’s logical height, including its border
and padding. Moving to a smaller display clamps the visible size without
replacing your saved preference. The separate app window keeps its own size.
The message composer exposes a named, editable multiline accessibility field for
apps such as hyprcorrect. Quickshell must include upstream accessibility fix
`916a0dd90c`; unpatched 0.3.1 hides its windows from accessibility clients.

### Spelling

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
like the message and conversation menus: Cut, Copy, Paste and Select all. On an
underlined word the menu leads with up to five Hunspell suggestions, and picking
one replaces the word. It opens beside the line, not over the word. That one word
travels to the local helper over stdin when you right-click it, and only the
suggestions come back.

### IPC for scripts and plugins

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

Turn on **Settings ▸ Places & links ▸ Open text-message links in Blip**, and
Blip becomes the desktop's handler for `sms:` and `smsto:` links. Clicking one in
a browser, a contact card or a QR-code reader, or running
`xdg-open sms:+15551234567`, opens the panel on that conversation, or on a new
one if you have never written to that number.

A link opens a conversation and nothing more by default. Nothing is sent, and the link's
`body` is dropped, so the field starts empty: message text stays off argv. The
link has to name one phone number or short code. A national number gets
`country_code=` the way a number typed into New Conversation does. A link to
several people is refused, as is one with an extension; a notification says why.

The switch writes `sms_links=on`, adds `~/.local/share/applications/blip-sms.desktop`
and makes it the default with `xdg-mime`; turned off, it takes the entry out again.
Should another app take these links over later, the setting says so and offers to
set it up again. If you write the key by hand, `blip-setup` does the same. The key also gates the IPC behind the handler, `smslink`, which needs no
`automation=on`: with the key on, any local process can make Blip show a
conversation, and showing one marks it read.

Optionally set `sms_link_bodies=on` alongside `sms_links=on` in
`bridge.conf` to prefill a single link body into an empty, editable draft.
The body travels over a private local Unix socket, never a second argv or a
file. Blip never sends it automatically, never replaces an existing draft,
and refuses bodies that would invoke the `/attach` command. If an otherwise
valid draft is refused by the composer, the current conversation and its read
state stay unchanged. If the socket is
unavailable before delivery, the ordinary number-only handler still works.
A missing confirmation is not retried.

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

The *Mark all read* link (and `Shift+U`, or `a`) is there while it has something to do: Blip
counts an unread, or the Mac still does. Each poll asks the Mac for its own
count, so with the default `push_read=all` the link stays after you read a
conversation here (the phone has not been told) and goes once the Mac is caught
up too. With `push_read=off` it follows Blip's count alone. When Blip cannot
ask (no snapshot, or `hide_spam` / `hide_unknown` keep senders out of it) the
link stays. It sits on the title line, so nothing moves when it goes, and moves
into the `⋯` menu when the sidebar is too narrow for it.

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

- **Send outgoing typing indicators.** Blip *displays* message
  edits and can show read-only incoming typing indicators (`typing=on`), plus
  opt-in tapbacks (direct and group messages, `tapbacks=on`), inline replies
  (`replies=on`), Undo Send (`unsend=on`), Edit (`edit=on`), Delete (`delete=on`), and FaceTime Web Links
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
scripts/demo/blip-shots                      # capture the standard demo scenes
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
throwaway Quickshell instance. The 3.0 screenshots use a custom scene in
that harness with the landscape from [the banner](docs/blip-3.svg) as a
fictional attachment. The standard demo command captures its own scenes.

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
