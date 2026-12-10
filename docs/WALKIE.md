# Walkie seats: addressing by identity, and video calling

*Contributed by SoMaCoSF, from the Rex Walkie (the `somacomarchy.rex`
Omarchy plugin), where this runs today: two seats call each other over a
post-quantum bound channel, and a seat escalates its video lane through
Blip's own FaceTime bridge. This document is the design; the code is
`walkie-address.ts`, `walkie-source.ts`, and `walkie-call.ts`, each with
its tests.*

*Status, stated plainly: the walkie side is exercised end to end — seat
calls in both directions with media hashes matching, and the FaceTime
escalation exercised against a protocol stand-in that implements the
bridge tools' documented shapes. No live FaceTime call has been placed
through it yet: the contributor's fleet has no Mac gateway, and that is
the one act between this design and a live bridged call. Nothing below
should be read as claiming otherwise.*

## A seat is addressed by its identity

Blip addresses people the way iMessage does: a phone number or an email
is the address, and Apple's directory resolves it. A walkie seat has no
directory. A seat **is** its identity record, and the record is the
address:

- At creation a seat generates its keypair and writes a **card**: a small
  public JSON document it hands to anyone it wants to hear from.
- The card's `address` is a UUID minted with the seat's identity. The
  conversation id for the seat, everywhere in Blip's routing, is
  `walkie:<address>`.
- The card's `endpoint` is merely where the identity currently answers.
  A seat that moves networks changes its endpoint and republishes its
  card; the address — and every enrollment against it — does not move.
- The card's `pin` is the SHA-384 of its public key, printed on the card
  itself. **Enrollment is pin-before-trust**: before a card enters a
  seat's registry, the pin is recomputed from the key on the card and
  must match, and the first contact compares the pin out of band. A card
  whose pin does not recompute is a claim, not a card, and is refused
  without saying which check failed.

| field | what it is |
|---|---|
| `address` | the seat's UUID — the address |
| `seat_id` | a human-chosen name, display only |
| `endpoint` | `host:port` the seat serves on — reachability, not identity |
| `hybrid_pub` | the seat's public key, hex |
| `pin` | SHA-384 of `hybrid_pub`, 96 hex chars |

Cards are public by design — they contain nothing secret, and the
seat's private seeds never leave the seat — so a card can be pasted
into a message, posted, or printed. (`walkie-address.ts` parses the
daemon's card shape field for field; the daemon's card also carries
ceremony fields this layer never reads, and the parser ignores them.)

## The source: present, proven, and deliberately off

`source-id.ts` exists so a second source can be added by adding an
entry to `EXTRA_SOURCES` (#70). `walkie-source.ts` is that entry: a
`Source` named `walkie` that owns exactly the `walkie:<uuid>` ids — a
shape the Mac never hands out — and routes their spawns to one adapter
program, `walkie`, in `bin_dir`, dispatched by bridge-tool name the way
`blip-shim` dispatches the same names to the Mac.

This contribution does **not** add it to `EXTRA_SOURCES`. Stock Blip
ships one source, every id resolves to the Mac byte-identically, and
that invariant is worth more than our convenience; the tests prove both
halves — stock resolution is untouched (walkie ids included), and with
`[WALKIE]` registered, walkie ids route to the seat while every Mac id
still resolves byte-identically. A seat enables it with one line when
it installs its daemon:

```ts
export const EXTRA_SOURCES: readonly Source[] = [WALKIE];
```

The daemon behind the adapter is external to Blip, exactly as the Mac
tools are: it is the seat's own call daemon (on the contributor's side,
`walkie-core` with its `rex-walkie` verb). This layer never carries
conversation content or call media; it decides where a spawn goes.

## Calls

A call between enrolled seats runs four phases (`walkie-call.ts`):

1. **attach** — the host offers a fresh nonce.
2. **bind** — both sides contribute nonces, and the socket switches to
   the bound channel only after the caller's pin checks against the
   enrolled card. An unenrolled caller and a pin-mismatched caller get
   the same single answer — `Refused` — with no distinguishing detail,
   so probing a seat enumerates nothing.
3. **ceremony** — the caller proves possession of its key, and the
   channel is established from that proof.
4. **open** — media flows, in the call's class: **voice** or **video**.

Receipts are metadata only — seats by address, the peer's pin, frame
counts, duration, a verify result — one JSON line per event
(`receiptLine()`). No call content, no URLs, no message text can ride a
receipt; the field set is closed by construction. That is the daemon's
discipline, kept here: on the contributor's side the receipts file is
what a third party audits to confirm a call happened and verified,
without learning anything said in it.

## Video: two roads, one decision

`escalationDecision()` answers whether an open voice call may become a
video call, and by which road. Escalation keeps the same call and
changes its class; it never starts a second call.

- **Native** — the peer seat advertises the video class (its presence
  does), so the bound channel itself changes class. This is the
  walkie's own road, and it wins whenever it is available: the channel
  is already bound and verified.
- **FaceTime** — the peer has no video class, but `facetime=on` is set
  in `bridge.conf`, so the conversation escalates through Blip's
  existing FaceTime Web Link coordinator (`facetime-launch.ts`): a room
  is created on the Mac gateway, its link delivered, the Mac anchoring
  the room. This is the interop road — it reaches people the walkie
  cannot carry.

One honesty note about the FaceTime road, learned on the contributor's
side and worth more than the feature: an escalation hands the
conversation a *room*, not the channel. The invitation crosses —
receipted, hash-checked — but the bound channel's media and binding do
not tunnel into FaceTime. The PQ call and the FaceTime room are two
rooms; what the escalation buys is that both parties land in the second
one together, from inside the first.

## What runs the channel (and what this PR is not)

The bound channel itself is the daemon's, and it is not reimplemented
here — no new handshake is proposed. On the contributor's side the
daemon establishes channels through **pqstream's
`CeremonyBook::establish`** (an ML-KEM / ML-DSA stream construction)
over **pqbind's public API** (hybrid Ed25519 + ML-DSA channel-bound
authentication, enroll-before-trust — the card and pin above are its
public shape). Both are named as external references for whoever
builds a daemon; pqbind is dual-licensed AGPL-3.0/commercial and is
used by the daemon as a black-box dependency — none of its code, and
none of the channel construction, is in this contribution. What is
here is the layer Blip can own: the addressing, the routing, the call
grammar, and the escalation decision.

## Testing

```sh
bun test walkie-address.test.ts walkie-source.test.ts walkie-call.test.ts
```

The estate-side exercise this design was proven in (protocol level,
labeled as such): the escalation ran against stand-in bridge tools
implementing the documented shapes — the full event ladder
(creating → sending → opening → hosting → joined → approved → leave →
ended), the join URL's SHA-256 identical across the send record, the
host request, and the receipt, the URL on no argv and in no receipt,
and the refusal exits each in their own discipline (no gateway: the
uniform refusal; gate off: exit 78 before any tool runs; bad target:
64; unusable link: 75; host refusal: 69). The seat-to-seat calls behind
the call grammar were exercised live between two seats in both
directions, with received media SHA-256-identical to sent and the
channel verify passing at teardown. The remaining unproven act is the
one named at the top: a live FaceTime room through a real Mac gateway.
