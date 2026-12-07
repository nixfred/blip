# Composer emoji picker

Choose the smiley beside Send, search by Unicode name or category, then click an emoji or use Down and Enter. Exact pasted emoji are available too. Insertion replaces the current selection and returns focus to the composer without sending. Escape closes the popup; drafts stay in memory.

The Unicode catalogue and licence are included. No Mac tool, permission or bridge setting is added. Run `bun test` and `python3 scripts/test-composer-emoji-ui.py`.

## Typing `:name:`

Emoji can be typed the way Slack takes them, without leaving the draft.

- **The closing colon converts.** `:smile:` becomes 😄, `:tada:` 🎉, `:+1:` 👍 as the second colon is typed. The names are Slack's own; an emoji Slack has no name for (newer Unicode, and every skin tone) answers to its Unicode name with underscores, such as `:thumbs_up_medium_skin_tone:`. An unknown name stays as typed. Undo puts the typed name back.
- **Two letters open the matches.** After `:sm` the same popup as the smiley opens above the draft, showing only what matches, closest first, with the selected emoji's name above the grid. The draft keeps the keyboard: keep typing to narrow it, move with the arrow keys, insert with Tab or Enter (Enter does not send while the matches are showing), or click one. Esc, or a click elsewhere, puts the matches away and leaves the text as typed.
- **A colon inside something else is not a name.** `10:30`, `https://`, `std::map` and `"key":true` are left alone: a name starts at the beginning of the draft, after a space or `(`, or right after an emoji. A name starting with a digit only matches from its first character, so `:30` offers nothing. `:D` and `:-)` are one letter or a dash, so they stay emoticons.
- **Only typing counts.** A pasted `:smile:`, a restored draft and a quoted reply are never converted, and a draft that ends in `:smi` offers nothing until a key is typed.

## The ones you use come first

The popup opens on the emoji you picked lately: the 21 most recent, three rows of the grid, with the most used of those first and the more recent ahead when two were used equally often. The rest of the catalogue follows without them. A search or a category keeps the ones it matches in front.

The matches for a typed `:name` follow the same order, with one exception: a name typed out exactly stays first, so `:smile` and Enter is still 😄 whatever else you have been using.

- **What counts as a use.** Picking from the popup, picking a match, and closing a `:name:`. An emoji you type with the keyboard, paste, or that comes back with a restored draft is not counted: nothing reads the draft.
- **Where it is kept.** `~/.local/state/blip/emoji-recents.json`, private to you: emoji and counts, at most 64, and nothing about the message or the conversation. It never leaves this machine. Delete the file to start over.
- **Not the reaction picker.** Tapbacks keep their own list.

`emoji-recents.ts` holds the order (`bun test emoji-recents.test.ts`), `emoji-recents-store.ts` the file, and `EmojiRecents.qml` the list between openings.

Both ways in share one spot: the popup opens just above the draft, flush with its left edge, whether the smiley opened it or a typed name did.

`emoji-shortcodes.ts` decides what is a name, what it matches and what the closing colon replaces (`bun test emoji-shortcodes.test.ts`); `ComposerInput.qml` applies the answer to the draft and `ComposerEmojiPicker.qml` shows it. The names come from iamcal/emoji-data (MIT, `docs/EMOJI-DATA-LICENSE.txt`) as the generated `emoji-shortcode-data.ts`. After changing either TypeScript file, rebuild the module QML loads: `bun build emoji-picker.ts --target browser --format esm --outfile EmojiPicker.mjs`.
