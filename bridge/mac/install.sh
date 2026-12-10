#!/usr/bin/env bash
# Blip — Mac-side install. Run this ON THE MAC (paste one line from
# blip-setup, or run it from a checkout). Idempotent.
#
# What it does:
#   1. copies the bridge tools into ~/.blip/bin — read-only sqlite over chat.db, AppleScript
#      send, Contacts — plus blip-dispatch, the forced-command gate that
#      confines Blip's dedicated ssh key to exactly those tools;
#   2. makes sure Remote Login (sshd) is on, since Blip talks over ssh;
#   3. explains the two TCC grants that cannot be scripted:
#        • Full Disk Access  → /usr/libexec/sshd-keygen-wrapper (reads chat.db)
#        • Automation        → allow "sshd-keygen-wrapper" to control Messages
#      and runs tcc-check so you can see which are still missing.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
dest="$HOME/.blip/bin"
# --no-check: blip-setup passes this and runs blip-check itself, AFTER telling
# the user to be at the Mac's screen. The check here fires the Automation
# prompt; fired before that warning it expired unanswered and macOS recorded a
# denial (#36, Astra #11).
check=1; for a in "$@"; do [[ $a == --no-check ]] && check=0; done
(umask 077 && mkdir -p "$HOME/.blip" "$dest")
chmod 0700 "$HOME/.blip"
for t in imsg imsg-send imsg-read imsg-react imsg-reply imsg-unsend imsg-facetime imsg-typing contacts contact-repair.js contact-save contact-save.js tcc-check blip-check blip-dispatch calling_codes.py read_state.py findmy_city.py group_compose.py; do
  if [[ -f "$here/$t" ]]; then
    install -m 0755 "$here/$t" "$dest/$t"
  else
    echo "install.sh: missing $here/$t" >&2; exit 1
  fi
done
echo "✓ bridge tools installed to $dest"

# /usr/bin/python3 ALWAYS exists on macOS — as a Command Line Tools stub that
# exits 1 until CLT is installed. Test capability, not presence, and fail loudly.
if ! python3 -c 'import sqlite3, subprocess' >/dev/null 2>&1; then
  echo "✗ python3 cannot run yet — install Xcode Command Line Tools:  xcode-select --install  — then re-run" >&2
  exit 1
fi

if sudo -n true 2>/dev/null; then
  sudo systemsetup -setremotelogin on >/dev/null 2>&1 && echo "✓ Remote Login (sshd) enabled" || true
else
  echo "• Enable Remote Login: System Settings → General → Sharing → Remote Login (or: sudo systemsetup -setremotelogin on)"
fi

cat <<'EOF'

Two permissions must be granted by hand (macOS will not let a script do it):

  1. Full Disk Access  → System Settings → Privacy & Security → Full Disk Access
     add:  /usr/libexec/sshd-keygen-wrapper   (press ⌘⇧G in the file picker)
     This is what lets an ssh session read ~/Library/Messages/chat.db.

  2. Automation → Messages: the first send from an ssh session pops a prompt on
     THIS Mac's screen: "sshd-keygen-wrapper wants to control Messages" — click
     Allow once. (blip-setup checks Messages without sending a message.)

Optional contact saving:
  Allow Contacts access on the Mac when first saving a contact.
  Full Disk Access alone does not grant Contacts write access.
  See docs/SAVE-CONTACT.md for setup and recovery after a lost response.

Then check:
EOF
if [[ $check == 1 ]]; then
  python3 "$dest/blip-check" || true
else
  echo "(permission check skipped here — blip-setup runs it once you are at the Mac's screen)"
fi
