# Security — threat model and the 2026-08-31 audit

Blip's trust boundary is simple and worth stating plainly: **the Mac is part
of the trusted computing base.** It holds your Messages history, your
Contacts, and the Automation grant that sends. A compromised Mac can read,
alter, fabricate, or redirect everything Blip shows or sends, and no
Linux-side code can change that. If the Mac is ever compromised: disconnect
it, rotate the ssh key, reinstall the bridge on a clean machine.

The threats Blip *does* defend against are: a hostile sender (attachments,
message bodies, names), a corrupted or stale local state file, a bad
`bridge.conf`, and mistakes in the client that would send to the wrong person.

**Renaming a group is seen by everyone in it.** It happens only from its own
card, for the group that card names, and never through IPC. The name crosses
on bounded stdin and is in no command line, log or error. On the Mac, Done is
pressed only while the field holds exactly that name and the group is still
the selected conversation; anything else cancels.

## Codex audit, 2026-08-31 (read-only, full repo, 178k tokens)

| # | Severity | Finding | Status |
|---|---|---|---|
| 1 | critical | A hostile Mac is unsatisfiable as a threat | **Documented** above — by design |
| 2 | critical | Any ssh login to the Mac account inherits Full Disk Access + Automation | **Fixed** 1.10.0 — `blip-setup` enrols `~/.ssh/blip_ed25519` on the Mac as `restrict,command="$HOME/.blip/bin/blip-dispatch"`; that key can run only the bridge tools (no shell, no forwarding, no pty), with its own ssh mux so it never rides the general key's master |
| 3 | critical | `qs ipc … compose --yes` / `goto` / `bubbles` let any local process send or read | **Mitigated** 1.10.0 — `goto`/`compose`/`bubbles`/`threads`/`find`/`newchat`/`windowgoto`/`read` require `automation=on` in `bridge.conf` (default off; live-reloaded). Honest scope: this closes the *shell-IPC* deputy only. Any process running as you can still call `~/bin/imsg-send` directly, exactly as it could run `ssh` — that boundary is your user account, not Blip. `status`/`open`/`close`/`toggle`/`window`/`app` expose nothing and stay open |
| 4 | high | Message bodies on process command lines, stderr and notification history | **Fixed** Blip sends bodies over stdin and checks declared UTF-8 lengths. The gateway strips quoted AppleScript output. Desktop notifications carry only sender metadata, fixed labels and numeric failure codes, unless `notify_preview=on` asks for the text: it then travels on stdin in a notification marked `transient`. `notify_preview=keep` leaves that mark out, by the owner's choice. A link you deliberately open passes its URL to the browser. |
| 5 | high | Stale contact/search result shown as clickable rows under a newer query | **Fixed** 1.9.4 — generation bumps when a query is queued, results cleared |
| 6 | high | Group GUIDs are trusted from state/bridge | Accepted — same trust as #1; the Mac resolves them anyway |
| 7 | high | `bridge.conf` was `source`d; a hostile `host=` runs shell | **Fixed** 1.9.4 — parsed key=value, three keys only, `[user@]host` validated, `ssh --` |
| 8 | high | Contact names keyed by last ten digits can show the wrong person | **Fixed** 1.9.4 — collisions resolve to *no* name (raw handle shown) |
| 9 | medium | Auto-download trusted claimed size, not actual bytes | **Fixed** 1.9.4 — auto jobs carry a hard 5 MB transfer cap |
| 10 | medium | Clicked attachments went straight to `xdg-open` regardless of type | **Fixed** 1.9.4 — only image/video/audio/pdf/text/vcard/ics open; others are saved and named |
| 11 | medium | Symlink in cache followed; `window.json.tmp` could be 0644 | **Fixed** 1.9.4 — `lstat`+regular-file check; `umask 077` |
| 12 | medium | Catch-up fetch doubled without bound | **Fixed** 1.9.4 — capped at 8192 rows |
| 13 | medium | A copy of `blip_ed25519` works from any machine — the confinement protects the Mac, not the messages | **Fixed** Unreleased — over Tailscale `blip-setup` pins the key with `from=<this node's addresses>` (both families); a leaked key file is refused from anywhere else. A LAN address is not an identity, so there the key is left unpinned (manual pin below). The Blip key cannot re-enrol itself: `blip-setup` needs the everyday key, which is a shell anyway |

Your everyday ssh key to the Mac still carries Full Disk Access (that grant is per
`sshd-keygen-wrapper`, not per key) — Blip just no longer *needs* it.

Privacy-inventory items from the same audit are folded into
[PRIVACY.md](PRIVACY.md).

## War room, 2026-09-01 (ten expert lenses, 114 findings, 2.1.0)

Fixed in 2.1.0: attachment-cache eviction had silently stopped (missing
import); a DM thread admitted that person's group messages; file-send
captions rode argv; a cut ssh stream could deliver a truncated file (now an
exact byte count is enforced on the Mac); the cache file extension now
follows the gated MIME type, not the sender's filename; link cards refuse
userinfo host-spoofing; `tcc-check` is no longer reachable through the
confined key; `blip-setup` no longer sources `bridge.conf`, no longer echoes
a message body, and diagnoses a missing Xcode CLT; transient bridge
failures no longer poison the avatar negative cache; the consent banner no
longer logs recipients into journald; a real phone number was removed from
a test fixture. Deferred items are listed in ROADMAP.md.

Still open and honest about it: drafts in `$XDG_RUNTIME_DIR/blip` are swept
lazily rather than deleted on cancel; cache file names include the Mac
attachment ROWID.

## Optional contact saving

The confined key can invoke `contact-save`, which creates a new contact through
the Mac's native address book API. UI confirmation is not a separate security
boundary against someone who already has the key. Requests use bounded stdin,
operations are serialized, duplicates are checked, and the saved card is read
back before success. The helper never writes Contacts databases directly and
does not edit, merge, or delete existing cards. Contacts write permission is
separate from Full Disk Access and may prompt on first save.

## Optional native replies

`imsg-reply` sends a message through the same Accessibility route as tapbacks, so it
can reach the same people `imsg-send` can. The shim refuses it unless `replies=on` is
in `bridge.conf`, which is an opt-in, not a boundary against someone who already holds
the key. It acts only with `--yes`. The text stays on stdin, is set directly on the
reply field and never touches the clipboard. Its log holds outcome codes only.

## Optional sms: links

`sms_links=on` registers Blip as the handler for `sms:` and `smsto:` links and
turns on one IPC call, `smslink`, that shows a conversation without
`automation=on`. It is off by default because of what that call is: a way for
any local process, and for a web page once the browser's "open this link?"
prompt is accepted, to make Blip open a conversation of its choosing. Opening
one marks it read, and with `push_read=thread` that reaches the Mac and the
phone.

By default, what it cannot do is bounded in three places. `sms-link.ts` reads one phone
number out of the link and drops everything else, the `body` included; several
recipients, an extension, an email address or a group id open nothing. The
number crosses to the bar as bare digits in its own argv element.
`openSmsLink()` in `BarWidget.qml` accepts 3 to 15 digits and only shows that
conversation: no text is placed in the field, nothing is sent, and the reply is
the same whether or not the conversation exists. Refusals are announced with a
fixed sentence, never the link, because the notification daemon stores toast
bodies on disk.

With the separate, default-off `sms_link_bodies=on` switch (also requiring
`sms_links=on`), a valid body may be supplied as a draft. It is decoded once,
bounded, and sent with the normalised digits as one JSON frame over the
per-display socket in the user's private runtime directory. No file contains
the body; only the unavoidable original desktop URI is on argv. The receiving
side validates the frame and both opt-ins and will not replace an existing
draft, reply, or attachments. A refusal must not switch conversations or mark
one read. Duplicate body fields are ambiguous; bidi overrides and isolate
controls are rejected along with command-like `/attach` text. It never
dispatches a send, and returns only a fixed result, never message content.
No retry after a potentially accepted delivery. Like number-only links, this
opt-in is not a security boundary against processes already running as the
user. Keep it off if unsolicited draft suggestions are undesirable.

## Optional tapbacks

The confined key can invoke `imsg-react`, the first bridge tool that *acts*
through Accessibility rather than reading: it performs one of Messages' own
tapback actions on one bubble. It rides the Accessibility and Automation →
System Events grants read push already needs, and changes nothing without
`--yes`. It never asks for them itself: over ssh it reads the user `TCC.db`
first and refuses (exit 77) unless Automation → System Events is already
allowed for `sshd-keygen-wrapper`, because a prompt that pops at an empty Mac
is recorded as a denial (#36). `blip-check --markread`, run over ssh while
someone sits at the Mac, is where that prompt belongs. If a tapback of yours
changes on some other message instead, the tool says so and names it
("stray"); it never undoes it or retries on its own.
The Linux shim refuses it unless `tapbacks=on` is in `bridge.conf`; that is an
opt-in, not a boundary against someone who already holds the key. Message text
reaches `osascript` on stdin, never argv. The target is named by GUID and
resolved from `chat.db`; groups, attachments, links and cards are refused
before Messages is touched, and success is read back from `chat.db`.

## Optional undo send

The confined key can invoke `imsg-unsend`. That widens `blip-dispatch`'s TOOLS
set: one more tool the key can run. The Linux shim refuses it unless
`unsend=on` is in `bridge.conf`. That is an opt-in, not a boundary against
someone who already holds the key. It acts only with `--yes`, and only on a
message you sent, inside two minutes, before Messages is touched. It reuses
the Accessibility and Automation → System Events grants read push already
needs and refuses (exit 77) unless that grant already exists. It does not
raise a new consent prompt and it never writes `chat.db`. Success is the sent
row gaining the withdrawn-parts marker. A row that does not move is a failure
and is not retried. Attachments, pictures, links and cards are refused
before Messages is touched. The log holds outcome codes only.

`imsg-edit` is the same kind of tool under `edit=on`: with `--yes`, one message you sent,
inside fifteen minutes. It types only into the field Messages opened for that message,
after reading that message's own words there, and never into the draft.

`imsg-delete`, under `delete=on`, deletes one message, anybody's, from the owner's own devices, with
`--yes`. It refuses a message with a lookalike beside it, answers only Messages' own question about
that message, cancels it if another conversation is selected by then, and never deletes a conversation.

`imsg-download`, under `icloud_attachments=on`, has Messages download one attachment again, by its id, with
`--yes`. It sends nothing and changes no message: it opens the message by its own link, presses only a button
that stands for a file of that message's minute while Messages says that conversation is the selected one, and
closes only Quick Look windows. It refuses conversations in Spam and what is too large for Blip, does nothing
while somebody is using Messages on the Mac, and needs the same Accessibility grant (exit 77 without it).

## Optional link cards made by the Mac

The confined key can invoke `link-card`. That widens `blip-dispatch`'s TOOLS set with the one tool that makes the Mac
open a web page: it asks Apple's LinkPresentation framework for a link's title, words and picture. The Linux shim
refuses it (exit 78) unless `mac_link_cards=on` is in `bridge.conf`, and with `link_previews=off`. That is an opt-in,
not a boundary against someone who already holds the key, so the tool keeps its own rules on the Mac:

- Only http(s) on its usual port, without credentials. `localhost`, names without a dot, `.local`, `.internal`, `.lan`,
  `.ts.net` and the like are refused.
- Every address the name resolves to must be public. Loopback, private, link-local (cloud metadata), CGNAT and tailnet
  addresses are refused, also written inside an IPv6 one.
- Redirects are followed by the tool first, at most five, each held to the same rules and connected to at the address
  that was checked. Only the address at the end is given to the framework, and
  only when it answered with a page.
- The card is dropped when the page the framework ended on is not public, or does not say.

What is left: the framework makes its own request, and may run the page's scripts. A hostile public page could answer
it differently than it answered the check, and so make the Mac send a request into its own network. Nothing from a
private page the framework ended on comes back. Blip itself asks only for links its owner sent and for posts on X. The
tool needs no permission, opens no window, and never touches Messages or `chat.db`.

## Optional link cards on send (`link_card_send=on`)

With `link_card_send=on` (off by default), `imsg-send --link-card` types an iMessage that contains a link into
Messages' own composer (`link_send.py`) so Messages attaches a rich link card instead of sending bare text via
AppleScript. It requires explicit `--yes` consent (same as AppleScript sends), checks System Events Automation
consent before touching Messages, holds `messages-ui.lock`, and verifies single-window, zero-sheet, empty-draft,
`iMessage`-only placeholder, and double conversation-selection identity before posting Return via `CGEventPostToPid`.
Message text travels only on stdin and never touches the clipboard or argv. If any pre-send guard fails, nothing has
been sent and `imsg-send` falls back cleanly to AppleScript; once Return is posted, `link_send.py` never retries or
falls back (unconfirmed deliveries return `"uncertain"`).

## A message that goes as a text (`imsg-send --as-text`)

It takes the GUID of one message and `--yes`, and only for the owner's own message to one phone number that has no
receipt; anything else is refused or left alone. The words stay on the Mac. It presses Messages' own action on that
bubble (`as_text.py`) with the guards of a tapback: System Events consent first, `messages-ui.lock`, the conversation
confirmed as the selected one, the bubble known by its words and minute. `chat.db` says what came of it, and a press it
does not show is reported as unconfirmed and followed by nothing. Only when nothing was pressed does AppleScript send
the words, by SMS or RCS and never by iMessage.

## Optional incoming typing indicators

The confined key can invoke `imsg-typing`. That adds one read-only tool to
`blip-dispatch`'s TOOLS set. The Linux shim refuses it unless `typing=on` is
set in `bridge.conf` (exit 78) and runs the streaming mode with
`ControlMaster=no` / `ControlPath=none` + `exec ssh` so stopping Blip ends the
Mac watcher and its child `/usr/bin/log stream` cleanly. `imsg-typing` never
activates Messages, never touches `messages-ui.lock`, never uses `System Events`,
never writes `chat.db`, and emits only canonical chat identifiers (never names
or previews). `~/.blip/typing.log` stores non-PII diagnostic codes only.

## Hardening by hand

- **Pin the Blip key on a LAN.** `blip-setup` pins the key (`from=`) only when
  the Mac is reached over Tailscale, where the address is a stable per-node
  identity (finding 13). On a LAN, give the Linux box a reserved address and
  prepend `from="192.168.1.0/24",` (or the one address) to the key's line in
  `~/.ssh/authorized_keys` on the Mac; a re-run of `blip-setup` rewrites that
  line, so re-add it afterwards.
- **Or close port 22 one layer down.** On a tailnet, an ACL that lets only the
  Blip node reach the Mac's port 22 protects every key on that Mac, not just
  Blip's, and needs no `from=` at all.

## Read-only contact review

`contact-review.ts` bounds request stdin and helper output to 48 KiB, validates
Mac responses, and supplies plain display rows to QML. The Mac response cap is
also 48 KiB; lookups/open time out after 15 seconds and scans after 35 seconds.
Candidates are capped at eight names and 64 source cards; scans at 200 distinct
handles. Control and bidirectional characters are removed before display.

The bridge accepts only candidates, fingerprint, audit, and exact-card open.
Handles and opaque tokens travel through stdin. Opening a card revalidates it
and calls `/usr/bin/open` with a fixed argument array; private database IDs stay
on the Mac. No contact mutation or compiled Swift helper is introduced.

The optional scan cache is bounded to 512 KiB and accessed through no-follow,
nonblocking descriptors with owner/type checks. Writes use a private staging
file and descriptor-relative atomic rename. It holds contact summaries, never
messages, and requires matching handle-set and live store fingerprints before
reuse. It is a cache, not user configuration.

## Security-code autofill

`otp-policy.ts` owns the five-minute lifetime, field classification and one-use
click tokens. `otp-autofill.ts` supervises `otp-desktop.py` over inherited pipes,
bounded to 4096 bytes per frame. Only the leader widget starts it, and closing
the owning pipe stops the child. No new Mac operation or public socket is added.

On a click, the adapter rechecks the active window, accessibility application
PID, field and session lock. Hyprland receives validated key names over its
owner-checked socket; codes never enter argv or a shell. Separate digit boxes
are captured before typing; each character requires focus on the expected box.
An origin-bound code requires the exact HTTPS document hostname. Missing origin
metadata refuses that code rather than falling back to an unverified origin.

Field labels are hints supplied by applications, not an authentication boundary.
Manual browser fallback cannot distinguish a code field from another editor:
the user's click authorizes insertion into the field they selected. A website
may submit its own form when the last digit arrives; Blip sends no Enter key.

## Searchable GIF picker

`gif-search.ts` runs entirely on the Linux machine with no new Mac bridge tool.
Search queries, media URLs, and API keys travel only over stdin JSON (never
argv), and keys are stored atomically `0600` in `~/.config/blip/gif.conf` and
never echoed to stdout or error strings. Online searches are disabled until the
user supplies a KLIPY or GIPHY key (or uses **Local** `~/Pictures/GIFs`). Every
online API and download hop enforces HTTPS, a strict provider host allowlist
(`*.klipy.com` / `*.giphy.com`), public-IP DNS pinning via `resolveSafeUrl()`,
a 3-redirect cap, a 15 MB download ceiling (falling back to a smaller variant),
and `GIF87a`/`GIF89a` magic-byte verification before staging `0600` into
`$XDG_RUNTIME_DIR/blip/draft-*.gif`. Local GIF scans require regular files
contained inside configured GIF folders with valid GIF headers, refusing
symlinks and arbitrary paths. Picking a GIF stages it in the compose draft and
never sends automatically.
