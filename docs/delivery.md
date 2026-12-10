# Delivery receipts

The newest sent message shows **Delivered** after the recipient device acknowledges an iMessage or RCS, then **Read** with the existing timestamp format when a read receipt arrives. Carrier SMS has no delivery receipt. Older gateways that omit `delivered` keep working and show only read receipts.

The receipt is drawn on the line that is already under that message, after its time: `9:42 AM · Delivered`, then `9:42 AM · Read 9:43 AM`. It is never a line of its own, so a receipt arriving changes the words on a line and moves nothing. A message you have just sent is the newest sent message from the moment its bubble is drawn: its line says `Sending…`, and the message above it shows no receipt from then on. A send that failed is not a sent message, and the receipt above it stands.

Failed, retracted and scheduled messages do not show Delivered. Self-thread echo folding preserves the sent row’s receipt metadata. No new setting, message content storage, or send path is introduced.

Run `bun test`, `python3 bridge/mac/test_read_sync.py` and `python3 scripts/test-receipt-line-ui.py`, which takes the shipping line through a send and checks that the conversation moves once, when the bubble is drawn. All fixtures are synthetic; no live send is needed.
