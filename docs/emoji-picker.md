# Composer emoji picker

Choose the smiley beside Send, search by Unicode name or category, then click an emoji or use Down and Enter. In the grid the four arrows move every way, Up from its top row goes back to the search field, and Down over a short last row lands on its last emoji. Exact pasted emoji are available too. Insertion replaces the current selection and returns focus to the composer without sending. Escape closes the popup; drafts stay in memory.

The Unicode catalogue and licence are included. No Mac tool, permission or bridge setting is added. Run `bun test` and `python3 scripts/test-composer-emoji-ui.py`.

## Typing `:name:`

Emoji can be typed the way Slack takes them, without leaving the draft.

- **The closing colon converts.** `:smile:` becomes 😄, `:tada:` 🎉, `:+1:` 👍 as the second colon is typed. The names are Slack's own; an emoji Slack has no name for (newer Unicode, and every skin tone) answers to its Unicode name with underscores, such as `:thumbs_up_medium_skin_tone:`. An unknown name stays as typed. Undo puts the typed name back.
- **The colon opens the list.** Type `:` and the same popup as the smiley opens above the draft with every emoji, the ones you use first and the first one selected, its name above the grid. The draft keeps the keyboard: move with the arrow keys, insert the selected one with Tab or Enter (Enter does not send while the list is showing), or click one. Each letter you type narrows it to what matches, closest first. Esc, or a click elsewhere, puts the list away and leaves the text as typed.
- **A colon inside something else is not a name.** `10:30`, `https://`, `std::map` and `"key":true` are left alone: a name starts at the beginning of the draft, after a space or `(`, or right after an emoji. A name starting with a digit only matches from its first character, so `:30` offers nothing.
- **Emoticons.** `:)` and `:-)` close the list by themselves, because `)` is not part of a name. `:D` and `:P` are one letter, which is a name being typed: Esc keeps the emoticon and Enter then sends it, and so does a space after it. Enter straight after `:D` inserts the first match instead.
- **Only typing counts.** A pasted `:smile:`, a restored draft and a quoted reply are never converted, and a draft that ends in `:smi` offers nothing until a key is typed. A colon the caret only passes, or `:)` deleted back to its colon, opens nothing either.

## The ones you use come first

The popup opens on the emoji you used lately: the 21 most recent, three rows of the grid, with the most used of those first and the more recent ahead when two were used equally often. The rest of the catalogue follows without them. A search or a category keeps the ones it matches in front.

It is one list, and it leads three places: the popup behind the smiley, the list a typed `:` opens, and the tapback picker. The matches for a typed `:name` follow the same order, with one exception: a name typed out exactly stays first, so `:smile` and Enter is still 😄 whatever else you have been using.

- **What counts as a use.** Picking from the popup, picking from the list or the matches, closing a `:name:`, and giving a tapback (taking one back does not count). An emoji you type with the keyboard, paste, or that comes back with a restored draft is not counted: nothing reads the draft.
- **It starts from your Mac.** Once the bridge answers, and once a day after that, Blip reads your newest 3000 messages (about six weeks of a busy account) through the same read-only call the conversation list uses and counts the emoji in what you sent and the tapbacks you gave. Those go in front of what this machine remembers, so a machine you have never typed on shows the emoji you use on your phone. What other people wrote is never counted. The messages are counted in memory and dropped; only emoji and numbers are kept.
- **In the tapback picker.** A row of them sits under the six classic tapbacks, one click each, and they lead the grid behind the +. The six classics are left out of both: they are in the strip above, and the same glyph picked as a custom emoji is a different reaction on the Mac. Custom emoji reactions still need macOS 27.2 on the gateway.
- **Where it is kept.** `~/.local/state/blip/emoji-recents.json`, private to you: emoji and counts, at most 64, and nothing about the message or the conversation. Deleting the file forgets what was used only on this machine; the rest comes back from the Mac at the next start.

`emoji-recents.ts` holds the order (`bun test emoji-recents.test.ts`), `emoji-recents-store.ts` the file and the count of the Mac's history, and `EmojiRecents.qml` the list between openings. `python3 scripts/test-reaction-ui.py` covers the tapback picker and that a tapback counts.

Both ways in share one spot: the popup opens just above the draft, flush with its left edge, whether the smiley opened it or a typed name did.

`emoji-shortcodes.ts` decides what is a name, what it matches and what the closing colon replaces (`bun test emoji-shortcodes.test.ts`); `ComposerInput.qml` applies the answer to the draft and `ComposerEmojiPicker.qml` shows it. The names come from iamcal/emoji-data (MIT, `docs/EMOJI-DATA-LICENSE.txt`) as the generated `emoji-shortcode-data.ts`. After changing either TypeScript file, rebuild the module QML loads: `bun build emoji-picker.ts --target browser --format esm --outfile EmojiPicker.mjs`.
