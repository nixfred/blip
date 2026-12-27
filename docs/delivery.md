# Delivery receipts

The newest sent message shows **Delivered** after the recipient device acknowledges an iMessage or RCS, then **Read** with the existing timestamp format when a read receipt arrives. Carrier SMS has no delivery receipt. Older gateways that omit `delivered` keep working and show only read receipts.

The receipt is drawn on the line that is already under that message, after its time: `9:42 AM · Delivered`, then `9:42 AM · Read 9:43 AM`. It is never a line of its own, so a receipt arriving changes the words on a line and moves nothing. A message you have just sent is the newest sent message from the moment its bubble is drawn: its line says `Sending…`, and the message above it shows no receipt from then on. A send that failed is not a sent message, and the receipt above it stands.

## A message that has not arrived

An iMessage or RCS message to one person that has no receipt after three minutes says `Not Delivered Yet` on that line, with **Send as Text Message** beside it (**Send as SMS** for RCS) when it went to a phone number. The message’s menu has that from the start. In the middle of a run of messages, where there is no time, those words are a line of their own for as long as it lasts.

A missing receipt is not always a message that is missing. When they have written by the same service since, it arrived and Blip says nothing. Some phones give no receipts for RCS at all, so an RCS message counts as waiting only when one of the five before it had a receipt.

Pressing it runs Messages’ own action of that name on the Mac. It is still one message, on every device, with its pictures: it moves to the end of the conversation with the time it went as a text, and says `Sent as Text Message`. Messages comes to the front on the Mac for some seconds. When it cannot be pressed there, because the screen is locked or that macOS has no such action, Blip sends the words as a new text and shows the two as one message; a message with a picture stays as it is and says why. If the first one arrives after all, they have it twice.

It is pressed once. When the Mac does not show what became of it, the message says `Delivery unconfirmed`, and Blip does not offer it again until you put that away.

After an hour without a receipt a notification says **Not delivered yet to** and the name. It is one for all the messages that wait in a conversation, it holds none of their words, and a click opens the conversation, where the button is. An hour, because nearly every message has arrived by then, also when a phone was off or without data for a while: 153 of 154 on one Mac. There is none for a message that is more than a day old. There is also none in the first five minutes after the Mac was away, asleep or signed out, because it then still gets the receipts it missed. Blip never makes a text of a message by itself at that point: most of those messages do arrive, and they would have it twice.

The Mac’s tools have to be as new as the app for this: older ones do not say which messages are still waiting.

## What is left out

Failed, retracted and scheduled messages do not show Delivered. Self-thread echo folding preserves the sent row’s receipt metadata. There is no setting for any of this, and no message content is stored.

Run `bun test`, `python3 bridge/mac/test_read_sync.py`, `python3 bridge/mac/test_as_text.py` and `python3 scripts/test-receipt-line-ui.py`, which takes the shipping line through a send and checks that the conversation moves once, when the bubble is drawn. All fixtures are synthetic; no live send is needed.
