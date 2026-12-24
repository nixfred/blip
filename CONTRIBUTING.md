# Contributing to Blip

Thanks for looking. Blip is small enough to read in an evening; please do
before opening anything — `CLAUDE.md` lists the invariants that are easy to
break and expensive to rediscover.

## Ground rules

- **Pull requests are the front door.** Fork, branch, PR against `main`. CI
  runs Bun and Python tests, parses every shipped QML file, exercises the
  interface under QtTest and checks the shell scripts. It must be green.
- **Your first PR's checks wait for a maintainer.** This repo requires approval
  before workflows run on a fork PR from a first-time contributor, so your run
  sits at *action required* with zero jobs until someone clicks Approve. If
  nobody does, GitHub eventually marks it **failed** with "This workflow run
  required approval but was not approved before it expired" — that is the
  approval expiring, not your code. It has no job logs because no job ever ran.
  Ping the PR and it will be approved; re-running after approval gives a real
  result. Maintainers: approve the run *before* merging, so the PR carries a
  genuine green tick rather than an expiry (#44).
- **Logic lives in TypeScript, QML only renders.** If you are adding
  behavior, it goes in a `.ts` file with a test in the matching
  `*.test.ts`. QML gets a binding, not an algorithm.
- **Never test against real people.** Blip sends real iMessages. Use your
  own number (the self-thread) for anything that sends; never a contact,
  never a group. Tests must not shell out to `imsg-send` — inject a runner
  (see `send-file.ts` / `tier2.test.ts` for the pattern).
- **No message content on disk, ever.** `state.json` holds timestamps,
  counts, and opaque keys. If your change needs to persist text, it needs a
  different design — open an issue first.
- **No hostnames or personal paths in code.** The Mac host comes from
  `~/.config/blip/bridge.conf`; `$HOME` comes from the environment.
- **Message text stays off argv.** Text and native replies use
  `--text-stdin --text-stdin-bytes N`. The file helper accepts a caption
  only through `--caption-stdin`. Use UTF-8 byte counts on the wire.
  Notification arguments and saved history must contain no previews or codes.

## Testing without a Mac

Start with Bun, Python 3, jq and the media tools. Install `jpegtran` to run
the orientation check. The [CI workflow](.github/workflows/ci.yml) lists
the Qt 6 dependencies. Set `QMLTESTRUNNER` if the executable is outside PATH.

```bash
set -e
bun test
for suite in test_otp_desktop.py bridge/{mac,linux}/*test*.py; do
  python3 "$suite"
done
for suite in scripts/test-*-ui.py scripts/test-audio-loader.py; do
  if [[ "$suite" == scripts/test-city-ui.py ]]; then continue; fi
  python3 "$suite"
done
for file in *.qml; do qmlformat "$file" >/dev/null; done
```

For the city component, run `python3 scripts/test-city-ui.py` with Quickshell.
The full conversation test also needs the Omarchy shell modules. Run
`python3 scripts/test-city-view.py` with the installed modules, or set
`BLIP_TEST_SHELL` to the `shell` directory of a trusted local Omarchy
checkout. Both tests use a fake bridge. Use synthetic data for screenshots. With Quickshell installed,
also run `python3 scripts/test-sms-draft-socket.py` for the SMS link's
private socket (no Mac or real conversation).

## Updating a local installation

Re-run the setup wizard for bridge changes. A plugin copy alone leaves
the shims, persistent channel and Mac helpers at their previous versions.

```sh
cp -r *.qml *.ts *.mjs otp-desktop.py notify-preview.py manifest.json icons ~/.config/omarchy/plugins/nixfred.blip/
omarchy-restart-shell                      # QML changes need a restart, not a hot-reload (see CLAUDE.md)
qs -p /usr/share/omarchy/shell ipc call nixfred.blip status
```

UI changes: screenshot them (`grim`) and look. Every layout bug so far was
found with eyes, not by reading code.

## Commit messages

Subject under 72 characters, then a body that says WHAT changed and WHY —
the log is the project's memory. Reference the invariant you touched if
you touched one.

## Mac-side tools

`bridge/mac/*` is vendored from [claude-on-mac](https://github.com/nixfred/claude-on-mac)
(pinned in `bridge/BRIDGE-VERSION`). Fixes to `imsg`, `imsg-send`, or
`contacts` are welcome here; Blip-only tools (`blip-check`, `blip-dispatch`)
live only here.

## Security

See [docs/SECURITY.md](docs/SECURITY.md) for the threat model and the audit
history. To report a vulnerability privately, use GitHub's
"Report a vulnerability" on the Security tab rather than a public issue.
