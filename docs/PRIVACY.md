# Privacy — what Blip touches, and where

Blip has no hosted service, telemetry or accounts. Everything runs between your
Linux machine and a Mac you own, over your own ssh. This is the complete
inventory of what lands on disk.

## On the Linux machine

**Saved messages and reminders** are local to this desktop. The private
`~/.local/state/blip/saved.json` file contains message IDs, saved flags,
due times and notification flags. Saved text and attachment previews are
loaded on demand from the Mac. A notification says only that a reminder
is due. Removal of the original message can make its saved reference
unavailable. Unconfirmed text sends stay in memory until reconciled or
the shell exits. Diagnostic reports contain status fields and software
versions. Copying one uses the system clipboard.

**Web maps** receive an address only after a click. A one-use loopback
URL expires after 12 seconds. A local process that obtains the launch
URL during that interval could redeem it first. The browser receives
a no-store redirect and may retain the destination in history. The
chosen map provider receives the query. Blip keeps no map history. A
tracking number opens the same way, on its carrier's own site.

**Shared city is optional and ephemeral.** With `shared_city=on`, the visible
direct conversation requests a city once a minute. The Mac reads Find My's
People accessibility labels and exact Contacts identities; only that handle,
city, and observation/expiry timestamps return over SSH. City data stays in
memory, each snapshot expires within five minutes, and is cleared on a failed refresh,
conversation change, or close. Blip records no location history or
screenshots, sends no coordinates to a geocoder, and never opens Messages
for this lookup. A stale numeric location age for the exact sharing contact can briefly
activate Find My and restore prior Mac focus, at most once per handle every
15 minutes (including failed attempts). Paused rows never activate Find My. An empty private
`$HOME/.blip/findmy-ui.lock` serializes that refresh; it contains no user data.
A private sibling `findmy-refresh.json` holds up to 256 SHA-256 handle hashes
and last-attempt timestamps. Hashes are identifiers, not anonymization; no
names, cities, or location history are stored. Expired entries are pruned on
the next allowed attempt.
Older observations are labeled with their age and hidden after 24 hours.
With `shared_place=on` as well (off by default), a place that is not a city is
shown as Find My writes it: a named place, a label such as Home, or a street
address. It is asked for only with that setting on, checked as plain text on
both machines, kept in memory like a city, and never stored.
See [shared city setup and limits](SHARED-CITY.md).

| Path | Contains | Never contains |
|---|---|---|
| `~/.config/blip/bridge.conf` (0600) | Mac ssh target, remote tool dir, path of Blip's key, `automation=` switch | credentials |
| `~/.ssh/blip_ed25519` | Blip's dedicated ssh key — confined on the Mac to the bridge tools | — |
| `~/.config/blip/allowlist.json` (GUI writes: 0600, atomic) | handles allowed to raise desktop toasts, and conversations told not to (`deny`) | message text |
| `~/.config/blip/blocklist.json` (GUI writes: 0600, atomic) | 1:1 handles blocked in Blip (hidden everywhere locally; also synced to Apple Messages via `imsg-read --block`) | message text |
| `~/.config/blip/mutelist.json` | handles and phrases you typed, whose conversations Blip hides entirely | message text Blip received |
| `~/.local/state/blip/state.json` (0600, atomic) | poll watermark and the newest row number seen, read marks, per-chat unread counts and oldest-unread timestamps, pending read actions and retry status, self-chat ids, group names/members and which of them wrote last (handles in order, for the group's avatar), opaque SHA-256 toast keys | **message bodies — ever** |
| `~/.local/state/blip/audit-cache.json` (0600, parent 0700) | bounded contact-scan summaries: handles, candidate names, source labels, counts, opaque card tokens, and freshness fingerprints | message bodies, photos, full contact cards |
| `~/.local/state/blip/window.json` | whether the app window was open, its size and sidebar width | anything else |
| `~/.local/state/blip/emoji-recents.json` (0600, atomic) | the emoji you used lately (picked, typed by name, or given as a tapback) and how often each, in order of use, at most 64. It starts from your own sent messages and tapbacks on the Mac, counted in memory once the bridge answers and once a day | the text around them, which conversation, when, and anything somebody else sent. Deleting the file forgets what was used only on this machine; the rest is counted from the Mac again |
| `~/.config/blip/gif.conf` (0600, atomic, optional) | your optional KLIPY or GIPHY API key, provider preference, content rating, and extra local GIF folder | message text, search queries, contacts |
| `~/.local/state/blip/gif-recents.json` (0600, atomic, max 24) | the last 24 GIFs you staged (title, dimensions, provider media URLs or local path under your GIF folders) | message text, which conversation, contacts |
| `~/.cache/blip/att/` (0700, files 0600, 500 MB LRU, no expiry) | attachments you viewed, plus images ≤ 5 MB and link-preview thumbnails in any conversation you *open* (they render inline, so they are fetched when the thread is). HEIC arrives converted to JPEG. File names carry the Mac's attachment row id and a sanitized name whose extension follows the MIME type | attachments in conversations you never opened |
| `~/.cache/blip/linkpreview/` (0700, files 0600, 7-day TTL) | title, description and picture of pages linked in your messages, for links Messages did not decorate | anything from a page nobody linked you to |
| `~/.cache/blip/avatars/` (0700, files 0600, 7-day TTL) | contact photos for people in your thread list, named by a hash of the handle; the avatar a notification last showed (`toast-….png`), named the same way; an empty `.none` marker for contacts without one | names, numbers |
| `~/.local/share/icons/hicolor/192x192/apps/blip-<hash>.png` (0600, 25-hour TTL, only with `notify_preview=keep`) | content-hashed avatar copy so kept notifications keep their contact photo in Omarchy's notification center | names, numbers, message bodies |
| `$XDG_RUNTIME_DIR/blip/` (tmpfs, 0700) | images pasted into the compose box; a 60s AddressBook dump (`contacts-dump.json`, names, phones, emails) for live new-message search; short-lived `events/event-<uuid>.ics` files (0600, swept after 24h) created only when you click Add on a calendar event card; swept after an hour (events after 24h) and gone at logout | message bodies |
| `~/Downloads/<title>.ics` (0600, only when no calendar app handles `text/calendar` and you click **Save event**) | the single calendar event you explicitly saved | anything else |
| `~/bin/imsg`, `~/bin/imsg-send`, `~/bin/imsg-read`, `~/bin/imsg-react`, `~/bin/contacts`, `~/bin/contact-save` (or `bin_dir=` in `bridge.conf`) | the bridge shim (a bash script) | — |

**Desktop-toast controls are local.** A conversation's **Allow Blip
Notifications / Silence Blip Notifications** menu changes only the existing
allowlist. It writes no message bodies, calls no Mac tool, and changes neither
read state nor Messages' Hide Alerts setting. Other entries and object metadata
are preserved; malformed configuration is reported and left untouched.

**Marking a conversation read is visible to the sender.** Blip can now tell
Messages on the Mac that you have read something (`push_read=` in
`bridge.conf`, default `all` — the explicit mark-all-read gesture only). It does
that by clicking Messages' own menu item, so it behaves exactly like reading on
the Mac: if you have read receipts enabled, the sender sees one. Set
`push_read=off` to keep Blip's read state entirely local, which is what it did
before.

**Link previews reach out to the web.** Messages decorates some URLs with a
preview card and leaves most bare. For a bare one Blip fetches the page itself
— from THIS machine, never the Mac — and reads its Open Graph tags. That
contacts the site, so the site (and anyone who sent you a link) can tell the
page was loaded, exactly as Messages.app's own preview does on the Mac. No
cookies are sent, no JavaScript runs, only http(s) is followed, at most three
redirects, and a host that resolves into your LAN or to a cloud metadata
address is refused. For a post on X, whose page says nothing without JavaScript, X's own embed service
(`publish.x.com`) is asked instead, by the post's author and number only. Turn it off with `link_previews=off` in
`~/.config/blip/bridge.conf`.

With `mac_link_cards=on` (default off) the Mac makes two kinds of card itself, with the framework Messages uses: for a
link you sent, and for a post on X, asked for by its author and number only. The site then sees the Mac, and the page's
scripts may run there. Nobody else's link is opened on the Mac. The address crosses on stdin and is in no log.

Message previews, pending sends and drafts live in memory on Linux. A
desktop notification shows the sender, or the group and the sender, and **New message**.
Your notification daemon can retain that label, the sender and the
conversation identifier used to reopen Blip. Failure notices can include
a numeric Messages error. Code notifications say **Click to copy**. Blip
keeps previews, verification digits and extracted domains out of notification
arguments and history. With `notify_preview=on` (off by default) a notification
says what the message says, up to 300 characters. The text goes to a helper on
stdin, and the notification is marked `transient`: Omarchy keeps no record of
it. Another notification daemon may treat that mark differently. With
`notify_preview=keep` the mark is left out, so Omarchy writes the text to its
private history file, where it stays for up to 24 hours, and Blip saves the
avatar as `~/.local/share/icons/hicolor/192x192/apps/blip-<hash>.png` (0600),
removed by the next kept notification after 25 hours. Updating Blip leaves older notification history intact.

The read-action log at `~/.local/state/blip/push-read.log` contains timestamps,
the action and target, exit codes and status. Setup verifies the bridge using
read-state metadata only. The snapshot contains identifiers, counts,
timestamps and aliases. Text, captions and replies use stdin. The sender
reports lengths during a dry run and strips AppleScript output that could
quote the message.

Threat model and the audit findings behind these notes: [SECURITY.md](SECURITY.md).

### Recording a voice message

With `voice_messages=on`, the microphone opens when you press its button or `Ctrl+M` and closes when you stop,
cancel, leave the conversation or close Blip. A kept recording is a `0600` draft in `$XDG_RUNTIME_DIR/blip`
(memory, not disk), swept like a pasted picture. A cancelled one was never a file. Nothing is sent until Enter.

### Voice message transcripts

With `transcripts=on`, a voice message you ask about is transcribed on this
computer by Voxtype, run without a network whatever its own config says. The
sound crosses a pipe and the words stay in the shell's memory; neither is
written to disk. `$XDG_RUNTIME_DIR/blip/voxtype.toml` holds a model's name and a language.

### Security-code autofill

With `otp_autofill=on`, one pending code lives in Blip's private helper for at
most five minutes. Filling, dismissing, replacing it, disabling autofill or
exiting clears that reference. Focus changes preserve the original deadline.
No code is added to a file, process arguments, environment, clipboard or
notification history. The prompt shows that a code is available, not its digits.
The original message remains in Messages and Blip's conversation model.

The helper reads native accessibility labels, field types, character counts,
field bounds and the document origin. It checks nearby inputs to recognize a
row of digit boxes. It does not read input values or log this metadata. Codes
and metadata cross bounded inherited pipes; no public autofill IPC is added.
Enabling autofill enables the session accessibility bus without turning on a
screen reader. That shared bus remains enabled when Blip stops.

## On the Mac

| Path | Contains |
|---|---|
| `~/.blip/bin/` | the bridge tools (`imsg`, `imsg-send`, `imsg-read`, `imsg-react`, `contacts`, `contact-save`, `tcc-check`, `blip-check`, `blip-dispatch`) |
| `~/.blip/findmy-ui.lock` | empty shared-city foreground refresh lock |
| `~/.blip/findmy-refresh.json` (0600) | bounded handle hashes and foreground attempt timestamps; no cities |
| `~/.blip/contact-save.lock` | empty serialization lock; no message or contact data |
| `~/.blip/src/` | the installer's copy of the same files |
| `~/Pictures/.blip-outbox/<id>/` | a file you are sending, for the seconds until Messages copies it into its own store; then moved to `~/.blip/sent` (leftovers older than an hour are swept) |
| `~/.blip/sent/<id>/` (200 MB LRU) | files Blip sent — kept because Messages often leaves the attachment record pointing at the staging path instead of copying it, and Blip would otherwise never be able to show your own photo again |

The tools read `~/Library/Messages/chat.db`, the AddressBook database, and
Messages' pinning preferences read-only, and drive Messages.app through
AppleScript. Contact creation writes a new card through the native address
book API. Contact drafts stay in memory and cross bounded stdin, never argv
or persistent Linux storage. Messages.app itself keeps your
conversation history exactly as it always has. Read, pin, and alert
actions use `~/.blip/messages-ui.lock` to serialize access to Messages'
selected conversation; the lock contains no message data.

Contact review reads bounded names, account labels, matching-field counts,
and opaque card tokens from Mac Contacts. Raw database identifiers stay on the
Mac. **Open in Contacts on Mac** opens an exact revalidated card without
editing it. The feature saves no display-name choices or appearance settings.

## Permissions the Mac asks for

- **Full Disk Access** for `/usr/libexec/sshd-keygen-wrapper` — so an ssh
  session can read `chat.db`.
- **Automation → Messages** for the same — so an ssh session can send.
- Optional **Automation → Contacts** for the same — to verify that review cards
  still exist in Contacts.

Both are one-time grants in System Settings; `blip-check` reports which are
missing. Blip never asks for Contacts, Camera, Microphone, or Location.

## What crosses the network

Ssh between the two machines, plus — when `link_previews` is on — an HTTPS fetch of a linked page and its preview image, made from the Linux box to that site (see above), or from the Mac with `mac_link_cards=on` (default off), when `place_search=on` (default off) — manually typed location text plus whole-degree timezone city coordinates sent to `photon.komoot.io` while editing a calendar event's location field, and — only when you configure a KLIPY or GIPHY key and open the GIF picker's Online tab — your GIF search query and GIF media fetches over HTTPS to `*.klipy.com` or `*.giphy.com` (never any message text or contact info): message queries and previews, ordered
conversation-pin metadata, bounded contact-review summaries, attachment bytes you request, and files you send.
Push notifications use a
content-free "something changed" ping — a watcher on the Mac emits a
timestamp when `chat.db` changes; the client then fetches privately.

## What Blip cannot do

Send outbound typing indicators.
That needs Apple private APIs that Blip deliberately does not use. Editing a sent iMessage (`edit=on`, default off) is supported through Messages' Accessibility UI within Apple's 15-minute window and verified against `chat.db`.
Incoming typing indicators are opt-in (`typing=on`, default off): `imsg-typing`
watches Messages' own unified log trigger and reads Messages' sidebar and open
transcript in the background via Accessibility without stealing focus. Only the
active typing chat identifier list crosses SSH (never names or message text);
the Mac's `~/.blip/typing.log` holds non-PII diagnostic codes and counts only.
Undo Send is opt-in (`unsend=on`, default off). It performs Messages' own
action on a message you sent, and only inside two minutes. The Mac's
`~/.blip/unsend.log` holds outcome codes only.
Native replies are opt-in too (`replies=on`): the Mac's `~/.blip/reply.log` holds outcome codes and durations only.

Sending a link with its preview is opt-in (`link_card_send=on`, default off). The message is typed into
Messages on the Mac, never through the clipboard, and Messages itself fetches the page for its card.

Edit is opt-in (`edit=on`, default off). The new words go to the Mac on stdin and into
Messages' own field; they are in no command line, log or file. `~/.blip/edit.log` holds
outcome codes only.

Delete is opt-in (`delete=on`, default off). Only the message's id goes to the Mac;
`~/.blip/delete.log` holds outcome codes only.

Getting missing files from iCloud is opt-in (`icloud_attachments=on`, default off). Only the
attachment's id goes to the Mac, where Messages downloads the file from Apple as it does when you
click it there. `~/.blip/download.log` holds outcome codes and durations only.

Tapbacks are the opt-in exception (`tapbacks=on`): they are Messages' own
actions, performed through Accessibility, not a private API.

The menubar panel saves only its preferred width and height in
`$HOME/.local/state/blip/panel.json` (0600). No draft or conversation content
is included. The dimensions are clamped to the current display on use.
Contact scans include conversation handles and group participants, with up to
10,000 distinct handles from the bounded conversation list. Mac requests stay
under 200 handles and 48 KiB; oversized responses are split into smaller
requests. A scan has a three-minute deadline and rejects changing Contacts
fingerprints instead of caching a partial result. The owner-only scan cache
holds at most 16 MiB of contact summaries; QML receives 40 findings per page,
under its existing 48 KiB response limit. Scan input is metadata only, bounded
to 4 MiB on stdin. No message bodies enter the scan.
The read-only detail viewer resolves an explicit source-card token again before
reading that card. Names, phone/email/website labels, addresses, dates, related
people, social profiles, and notes stay in process memory on Linux. Details
are never written to the audit cache. Requests and responses use the existing
48 KiB bridge contract, with at most 160 fields, 32 values per collection,
80-character labels, and 4,096-character values; oversized cards report an
error instead of silently dropping fields. The reader uses the existing
AddressBook object layer and enables no Contacts mutation operations.
Copy vCard exports only the explicitly selected source card, revalidating its
opaque token on the Mac. Apple's AddressBook vCard representation supplies the
file; Blip does not merge or save cards in Contacts. The export is limited to
2 MiB (3 MiB for the base64 JSON response). Contact bytes travel on bounded
stdin/stdout, never argv, and never pass through the QML model.

An explicit copy creates a private `.vcf` file under
`$XDG_RUNTIME_DIR/blip/vcards` (directories 0700, files 0600) and places a file
reference on the clipboard as `text/uri-list` for native file pasting. Each
copy gets a separate random subdirectory, so its basename can remain the
contact’s short name without replacing a previous export. Short names come
from the selected vCard’s nickname or given-name fields; card bytes remain
unchanged. Runtime directories are pinned and reject links
or incorrect ownership/permissions. On each copy, Blip removes its files older
than 24 hours and retains at most 32 files including the new one. Runtime
files disappear when the login runtime directory is cleared. This is contact
export data, not message content; no message text is persisted.

Save vCard opens a folder picker (zenity), starting in the configured Downloads
folder. The export is saved only after a folder is chosen. The destination
is pinned, the file is created privately (0600), and publication never replaces
an existing file or symbolic link; duplicate names receive a numbered suffix.
Saved files are permanent user exports, outside runtime cleanup. Cancelling
creates no file and leaves the clipboard unchanged. The folder-picker result
is capped at 4,097 bytes with a five-minute deadline.
