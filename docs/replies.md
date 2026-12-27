# Native replies

Reply in the message menu, or `t` on a selected message, sends a real inline
reply: the same thing Messages sends, recorded in `chat.db` with
`thread_originator_guid`. It needs `replies=on` in `bridge.conf` and the Mac's
existing Accessibility and Automation grants. `Quote and reply` is still there, and
`t` falls back to it on anything a native reply refuses.

**A reply can carry one file**, with a caption or without. Attach it as for any
message while the reply is open; `imsg-reply --file-stdin` sends both with one Return.

**It looks as it does in Messages.** The conversation goes out of focus, the message
being answered stays sharp with its whole thread gathered around it, and the draft says
`Reply`. "2 Replies" under a message opens the same view. Esc, or a click on the conversation, gives the reply up, and the
messages are where they were. When that message is not among those loaded, a line over the draft names it instead.

Update the Mac bridge alongside the plugin. The reply process now sends
`--text-stdin-bytes N` with `--text-stdin` so a cut connection cannot turn
a partial reply into a complete one. An older helper can reject the new
flag before sending. Run `blip-setup` again to update it.

Blip 3.0 also accepts a text caption on an attachment in a direct conversation.
The Mac matches the caption to the target message. It refuses ambiguous
matches, a link in a caption, and app cards. The measurements below predate caption support.

The original tests used macOS 27.2 in a self-thread (2026-11-07). If you
are about to investigate replies, read this first: these paths have been walked.

## What works

| Target | Result |
|---|---|
| Plain text in a 1:1 | Sent and confirmed |
| One picture, no caption, in a 1:1 | Sent and confirmed |
| A message that is already a reply | Sent; names the start of the thread |
| Multi-line text with emoji | Sent intact |
| The same in a group (macOS 27.3) | The reply view named the right message for text, pictures and links, in named and unnamed groups; one was sent by hand |
| A link or its card | Sent and confirmed (macOS 27.3): matched by title and site, as for a tapback |

A run takes 11 to 13 seconds and brings Messages to the front on the Mac, then
restores whichever app was there.

## How the Mac tool works

`bridge/mac/imsg-reply --guid GUID --text-stdin --yes`, in this order:

1. `chat.db` decides the target and refuses anything unproven.
2. A draft in the composer stops the run, before anything is pressed.
3. The bubble search in `imsg-react` presses `Reply…` once.
4. The reply view must name the target. The field is filled through AX and read back.
5. Recipient, target, front app, reply-field identity and its exact text are rechecked, then Return is pressed.
6. `chat.db` must show your row with this text naming the target's thread.
7. The reply view is closed and the previous app comes back.

| Exit | Meaning | What Blip does |
|---|---|---|
| 0 | Sent and confirmed | Reloads to the real row |
| 75 | Nothing was sent, including a locked Mac or a draft | Failed bubble, words and target back in the composer |
| 76 | Return was pressed but not confirmed, or Messages reported an error | Says so; **never hands the words back**, because a resend could duplicate |
| 65, 77 | Refused or no permission | Same as 75 |
| 78 or helper never started | Refused locally before ssh | Words and target back in the composer |
| Crash/signal exit | Return may have reached the Mac | Check Messages; no automatic handback |
| 69, 70, 255 | Lost transport or unexpected error | Check Messages; no automatic handback |

Never retry after Return. The log, `~/.blip/reply.log`, holds the outcome code, exit
status and duration, never a GUID or text.

## What we found in Messages

**The reply view.** `Reply…` opens a view over the conversation:

- The focused field is an `AXTextField` with `AXIdentifier` `messageBodyField` and
  placeholder `Reply`. The main composer has the same identifier and a placeholder of
  `iMessage`, so the placeholder is how to tell them apart.
- A group described `Reply transcript` holds the thread, with bubble labels that name
  the target. That is the check before anything is typed.
- **It stays open after sending.** Escape closes it.
- **There is no send button and no confirm action on the field.** The only `send`
  match is `Send Later`. Return is the only way, and focus is rechecked immediately
  before it.
- **Keys go to Messages' own process** (`CGEventPostToPid`). System Events' `keyCode`
  did nothing on a macOS 27.3 VM (2026-12-23): no error, the words stayed in the field, and
  Escape did not close the view.

**Drafts.** A draft in the composer moves into the reply field when the view opens,
and Escape hands it back intact. Filling the field replaces the draft, and sending
destroys it. So the tool refuses when one exists. A draft could be saved and restored
around the send, but that wasn't worth the risk of losing someone's words.

**Never use the clipboard for the text.** Setting `AXValue` works, including line
breaks and emoji. Pasting would put the message on the Mac's clipboard, where any
clipboard sync can carry it to another machine, breaking the rule that message text
never reaches Linux disk or argv.

**A file is pasted, because nothing else attaches one** (27.3, 2026-12-23). Its address
goes on the clipboard, for this Mac only (`NSPasteboardContentsCurrentHostOnly`), Command-V
puts it in the field as one U+FFFC, and the clipboard gets back what it held. The caption is
set through AX first, then the caret goes to its start. Measured in a self-thread with a GIF:
one row holds the file and the caption and the bytes are the ones sent. **Messages names a
picture itself** (`IMG_1234.gif`) and writes a PNG again at another size, so for a picture any
picture of yours in that thread since Return confirms it; another file by its name or size.

**Bubble labels.** Times can be 12-hour, and the sender comes first:

- Text: `Your iMessage, hello, 11:30 AM`
- A reply: `Your iMessage, Reply…, hello, 11:43 AM`. `parseLabel` strips the
  `Reply…, ` so replies can be targeted.
- A picture: `Your iMessage, Includes picture, 11:52 AM`. That is all it says, so two
  pictures from one side in one minute can't be told apart, and the tool refuses.
- A picture's live bubble is an `AXButton` under its row, not a group, which is why
  the search takes a `picture` flag.
- In a self-thread each message draws two bubbles, `Maybe: <name>, …` and
  `Your iMessage, …`.

**`chat.db`.**

- `thread_originator_guid` is the message replied to, or **the start of the thread**
  when replying to a reply, so confirmation has to accept the target's own originator.
- `thread_originator_part` looks like `0:0:23` for text and `0:0:1` for a picture. The
  first number is the part. Blip assumes that in a message with several attachments it
  is the attachment's index, falling back to the first. **That is unverified.**
- **A reply can land under a different chat row for the same person.** In the
  self-thread they went to the phone-number chat while the message replied to was
  under the email chat. Confirm by thread and text, never by chat. Filtering by chat
  made working replies look lost during the investigation.

## Dead ends

- **AppleScript has no reply.** `send` takes no reply target.
- **Private APIs.** Replying through `IMCore`, as BlueBubbles' Private API does,
  requires SIP off as far as we know. Not considered for that reason.
- **`Edit ▸ Reply to Message…`.** Acts on the selected message, and selecting a bubble
  from outside is an unsolved problem. The bubble's action needs no selection.
- **Testing with the Mac locked.** Accessibility sees no windows, and screen capture
  fails too. Nothing can be probed until someone unlocks it.
- **Testing on another Mac over ssh.** Needs Full Disk Access and Accessibility for
  `/usr/libexec/sshd-keygen-wrapper`, which only a person can grant.

## Traps when probing

- JXA calls a top-level `function run` by itself. Calling `run()` as well makes it read
  stdin twice, and the second read fails with `JSON Parse error: Unexpected EOF`.
- Path filters on `ConversationList` no longer exclude the sidebar on macOS 27, so a
  loose label filter prints other people's conversation previews. Filter on bubbles
  offering `Reply…`, and keep to the self-thread.
- Never run `entireContents` while the emoji catalogue is open. See `reactions.md`.
- `imsg-send` takes attachments with `--file-stdin --file-bytes N --name X`.

## Not built, and what it would take

Keep `canReply` (`message-actions.ts`) and `imsg-reply` in sync. Use synthetic
fixtures for groups. Send only to your own self-thread in live tests.

| Feature | What to measure first |
|---|---|
| Several pictures without a caption | The label, whether each picture has its own `Reply…`, and how the part number maps |
| Uncaptioned videos and files, voice messages | Each label |
| App cards | The label is the app's own |
| Two pictures in one minute | Whether bubble order can be trusted, and how to check it in the reply view |
| Replying with several files | Whether one paste of several arrives as one row |
| Thread view like Apple's | Blip only; `thread_originator_guid` has what it needs |
| Replying while a draft exists | Save and restore around the send |
| Replies with the Mac locked | Not possible through Accessibility |

The reply context above a bubble works whether or not the Mac is locked, because it
only reads `chat.db`.

## Testing

`bridge/mac/test_reply.py` runs on a synthetic `chat.db` with a scripted Messages.
`message-actions.test.ts`, `thread.test.ts` and `tapbacks.test.ts` cover the Linux side. `reply-ax.test.ts` executes the shipped JXA against a synthetic AX tree and checks that draft, recipient and target refusals happen before any field write. `reply-session.test.ts` executes the QML completion handler, including preserving a newer draft and ignoring another conversation. Removing any of those four guards fails the tests.
For a live run, target only your own self-thread:

    printf 'test' | ~/.blip/bin/imsg-reply --guid GUID --text-stdin        # dry run
    printf 'test' | ~/.blip/bin/imsg-reply --guid GUID --text-stdin --yes

This split uses the native AX helpers and bounded stale-picker preflight already on main from the reactions feature. Its only changes to `imsg-react` add picture-bubble discovery and carry that flag into the native action request.

Recipient verification fails closed: immediately before Return the Messages window must have no sheet and its title must exactly match the target address or contact name, in addition to the target label and time in the reply transcript. This title shape needs gateway validation; unsupported titles refuse the send. Return followed by slow field clearing, a confirm database error, or lost ssh is unconfirmed: check Messages before sending again. Reply jobs and their result bubbles are owned by BarWidget and survive view closure.

Identical text or picture labels with a later twin at the same HH:MM are refused before opening Messages, even across different days. Reply targeting does not rely on an ordinal count to distinguish these twins.
