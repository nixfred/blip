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

# Invoked by the wizard over the original login, never by blip-dispatch.
# A failed read or write must not replace unrelated authorized keys with
# just Blip's key. Keep the old file until the entire update succeeds.
if [[ "${1:-}" == --enroll-key ]]; then
  pub="${2:-}"
  pin="${3:-}"
  key_pattern='^ssh-ed25519 [A-Za-z0-9+/=]+$'
  pin_pattern='^from="[0-9A-Fa-f.:,]+",$'
  if [[ $# != 3 || ! "$pub" =~ $key_pattern || ( -n "$pin" && ! "$pin" =~ $pin_pattern ) ]]; then
    echo "install.sh: invalid bridge key or address pin" >&2
    exit 64
  fi
  umask 077
  mkdir -p "$HOME/.ssh"
  keys="$HOME/.ssh/authorized_keys"
  if [[ -L "$keys" || ( -e "$keys" && ! -f "$keys" ) ]]; then
    echo "install.sh: expected a regular authorized_keys file" >&2
    exit 1
  fi
  next="$(mktemp "$HOME/.ssh/.blip-keys.XXXXXXXX")"
  trap 'rm -f -- "$next"' EXIT
  if [[ -f "$keys" ]]; then
    # awk handles an empty file and an unterminated last line. Unlike
    # grep -v ... || true, read and write failures stop the update.
    # Compare key fields, never a substring in someone else's comment.
    # An optional first field may contain quoted spaces and escapes.
    awk -v key="$pub" '
      BEGIN { split(key, id) }
      /^[[:space:]]*#/ { print; next }
      {
        entry = $0
        sub(/^[[:space:]]+/, "", entry)
        if ($1 != id[1])
          sub(/^([^[:space:]"]|"([^"\\]|\\.)*")+[[:space:]]+/, "", entry)
        split(entry, fields)
        if (fields[1] != id[1] || fields[2] != id[2]) print
      }
    ' "$keys" > "$next"
  fi
  printf '%srestrict,command="$HOME/.blip/bin/blip-dispatch" %s\n' "$pin" "$pub" >> "$next"
  mv -f "$next" "$keys"
  trap - EXIT
  exit 0
fi

# --no-check: blip-setup passes this and runs blip-check itself, AFTER telling
# the user to be at the Mac's screen. The check here fires the Automation
# prompt; fired before that warning it expired unanswered and macOS recorded a
# denial (#36, Astra #11).
check=1
list=0
for a in "$@"; do
  case "$a" in
    --no-check) check=0 ;;
    --list) list=1 ;;
    *) echo "usage: install.sh [--no-check] [--list]" >&2; exit 64 ;;
  esac
done
# Keep a single inventory. Validate it before installing anything, and let
# the Linux setup use the same list without touching this machine.
tools=()
for t in imsg imsg-send imsg-read imsg-react imsg-reply imsg-unsend imsg-edit imsg-delete imsg-download imsg-facetime imsg-typing contacts contact-repair.js contact-save contact-save.js link-card link-card.js tcc-check blip-check blip-dispatch calling_codes.py read_state.py findmy_city.py group_compose.py link_send.py as_text.py; do
  [[ -f "$here/$t" && ! -L "$here/$t" ]] || { echo "install.sh: missing or unsafe $here/$t" >&2; exit 1; }
  tools+=("$t")
done
if (( list )); then
  printf '%s\n' install.sh "${tools[@]}"
  exit 0
fi

# /usr/bin/python3 ALWAYS exists on macOS — as a Command Line Tools stub that
# exits 1 until CLT is installed. Test capability, not presence, and fail loudly.
if ! python3 -c 'import sqlite3, subprocess' >/dev/null 2>&1; then
  echo "✗ python3 cannot run yet — install Xcode Command Line Tools:  xcode-select --install  — then re-run" >&2
  exit 1
fi

(umask 077 && mkdir -p "$HOME/.blip" "$dest")
chmod 0700 "$HOME/.blip" "$dest"
for t in "${tools[@]}"; do
  install -m 0755 "$here/$t" "$dest/$t"
done
echo "✓ bridge tools installed to $dest"

# The wizard is already running over SSH. Only a local installation
# can need to enable Remote Login.
if (( check )); then
  if sudo -n true 2>/dev/null && sudo systemsetup -setremotelogin on >/dev/null 2>&1; then
    echo "✓ Remote Login (sshd) enabled"
  else
    echo "• Enable Remote Login in System Settings → General → Sharing → Remote Login"
  fi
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
