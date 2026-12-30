# A macOS VM as the gateway

For a Mac that has to lock. Blip needs no change for this: the VM is one more Mac to it.

Blip reads Messages' database over ssh, so new messages keep coming while the Mac is locked. What
drives Messages' own window does not work then: marking a conversation read or unread, tapbacks,
replies, edits, pins, Hide Alerts. macOS hides every window behind the lock screen.

If the Mac may stay unlocked, do that instead: see
[Keeping the Mac awake](../README.md#keeping-the-mac-awake). This page is for a Mac whose lock is
not yours to turn off, such as one your employer manages. A macOS VM on that same Mac has a login
session of its own. Nothing forces it to lock, so Messages in it can be reached while the Mac around
it is locked. On a managed Mac, first check that you may run a VM and sign in to your own Apple
Account there.

Written from one setup, in daily use since 2026-12-21: [Tart](https://tart.run) 2.43.0 on Apple
silicon, macOS 27.2.1 on the Mac and 27.3 in the VM.

## What you need

- A Mac with Apple silicon and macOS 15 or newer, that stays on and awake. Locked is fine, asleep
  is not.
- A VM **created** from a macOS 15 or newer image. Apple gives such a VM the identity iCloud needs;
  [upgrading an older VM does not](https://developer.apple.com/documentation/virtualization/using-icloud-with-macos-virtual-machines).
- Memory to spare. The VM here has 8 CPUs, 24 GB and an 80 GB disk. With 8 GB it was sluggish.
- ssh from Linux to the Mac with a key that works without a prompt.

## Make the VM

On the Mac:

```sh
brew install openai/tools/tart
tart create blip-vm --from-ipsw=latest --disk-size 80
tart set blip-vm --cpu 8 --memory 24576
tart run blip-vm
```

A disk can be made larger later, never smaller. Go through the Setup Assistant in the window that
opens, then in the VM:

1. **Update macOS.** Here iMessage did not activate until the VM ran 27.3.
2. **Sign in** to your Apple Account, turn on Messages in iCloud, and open Messages. History takes a
   while; **Sync Now** in Messages' iMessage settings hurries it.
3. **Turn on Remote Login** (System Settings ▸ General ▸ Sharing).
4. **Install the Command Line Tools:** `xcode-select --install`.
5. **For SMS,** allow the VM under Text Message Forwarding in Messages' settings on the iPhone. RCS
   messages have been arriving here as well.

Close Messages' Settings window when you are done. While it was open, read sync refused to act.

## Keep the VM unlocked

All of this is in the VM, never on the Mac around it.

- **Lock Screen settings:** never turn the display off, never require a password.
- **The screen saver, too.** With the password turned off, the default 20-minute screen saver still
  locked the session, and read sync stopped overnight:

  ```sh
  defaults -currentHost write com.apple.screensaver idleTime -int 0
  ```

- **Automatic login,** so that the VM gets to its desktop by itself: System Settings ▸ Users &
  Groups, on the VM's own screen. It needs FileVault off in the VM. Setting it over ssh with
  `sysadminctl -autologin set` stored the user's name but not the password, which looks set and is
  not. Ask with:

  ```sh
  sysadminctl -autologin status
  ```

FileVault off in the VM leaves its disk protected by the Mac's own FileVault, so have that on.

## Start it without a window

Shut the VM down and run it headless. `--vnc-experimental` keeps a way to see its screen:

```sh
mkdir -p ~/.tart/logs
tart run blip-vm --no-graphics --vnc-experimental
```

To have the Mac start it when you log in, save this as
`~/Library/LaunchAgents/local.blip-vm.plist`, with your user name in the two paths:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>local.blip-vm</string>
  <key>ProgramArguments</key>
  <array>
    <string>/opt/homebrew/bin/tart</string>
    <string>run</string>
    <string>blip-vm</string>
    <string>--no-graphics</string>
    <string>--vnc-experimental</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Interactive</string>
  <!-- The log holds the VNC password. 63 is umask 077: only you can read it. -->
  <key>Umask</key><integer>63</integer>
  <key>StandardOutPath</key><string>/Users/YOU/.tart/logs/blip-vm.log</string>
  <key>StandardErrorPath</key><string>/Users/YOU/.tart/logs/blip-vm.log</string>
</dict>
</plist>
```

```sh
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.blip-vm.plist
```

It runs when you log in, not when the Mac starts: after a restart nothing works until you have
logged in to the Mac once. Restart it once while you are beside it, to see that the VM comes back
to its desktop by itself. That is the one part of this page the setup it describes has not been
through yet.

## See its screen

Tart picks a new port and password at every start and writes them to the log. The server listens on
the Mac alone, so from Linux it takes a tunnel:

```sh
ssh your-mac 'grep -o "vnc://[^ ]*" ~/.tart/logs/blip-vm.log | tail -1'   # vnc://:PASSWORD@127.0.0.1:PORT
ssh -N -L 5901:127.0.0.1:PORT your-mac
vncviewer 127.0.0.1::5901                                                 # in a second terminal
```

Use a complete viewer; TigerVNC works. The server is experimental, and a client that did not handle
changes of the desktop's size crashed Tart, and the VM with it.

## Reach it from Linux

The VM is on a network inside the Mac, so ssh goes through the Mac and asks Tart for the VM's
address each time. In `~/.ssh/config`:

```
Host blip-vm
  User YOU_IN_THE_VM
  ProxyCommand ssh -o BatchMode=yes -o ControlMaster=no -o ControlPath=none your-mac 'exec /usr/bin/nc $(/opt/homebrew/bin/tart ip blip-vm) 22'
  ControlMaster auto
  ControlPath ~/.ssh/cm-%r@%h:%p
  ControlPersist 10m
  ServerAliveInterval 30
```

Keep the last four lines: `blip-setup` adds them for a new host, but leaves a `Host` block that is
already there as it is. Then:

```sh
ssh-copy-id blip-vm
```

## Point Blip at it

**If Blip already ran against another Mac,** put its attachments aside first. They are named by that
Mac's own numbers, and the VM uses the same numbers for other files:

```sh
mv ~/.cache/blip/att ~/.cache/blip/att.old-mac
```

Then run the wizard with the VM as the Mac, and restart the shell. It replaces `host=` and keeps
your other settings:

```sh
~/.config/omarchy/plugins/nixfred.blip/scripts/blip-setup blip-vm
omarchy-restart-shell
```

The [grants](../README.md#install) are the same as on any Mac, made on the VM's screen: Full Disk
Access and Automation, and Accessibility for everything that drives Messages' window. On macOS 27.3,
Accessibility for ssh is under Privacy & Security ▸ System & App Protection Override. Give it to
`/usr/libexec/sshd-keygen-wrapper`, with the broadest option. A grant to `sshd-session`, or one for
Messages alone, did nothing.

Two settings in `~/.config/blip/bridge.conf` are worth having here:

```
# reading in Blip marks the conversation read everywhere
push_read=thread
# fetch photos the VM does not have on its disk
icloud_attachments=on
```

Keep a comment on a line of its own: after a value, it can make Blip ignore the setting.

To go back, run `blip-setup` with the old Mac and swap the two `att` folders.

## Check it

Lock the Mac, leave the VM alone for more than 20 minutes, and ask whether the VM has locked:

```sh
ssh blip-vm 'ioreg -n Root -d1 -a | grep -c CGSSessionScreenIsLocked'   # 0 = unlocked
```

Then mark your own conversation unread and read again in Blip. Each took three to four seconds with
the Mac locked, and the read state reached the phone through Messages in iCloud.

## Limits

- **Find My does not run in the VM,** so leave `shared_city` and `shared_place` off.
- **Some old history may be missing.** Here the last days matched the real Mac exactly, but about
  100 older messages, mostly SMS, never reached the VM.
- **Most photos are not on the VM's disk.** macOS deletes attachments it can get back from iCloud,
  whatever their age. `icloud_attachments=on` fetches them as you look at them; see
  [Files the Mac does not have](../README.md#files-the-mac-does-not-have).
- **One VM, one Mac.** Moved to another Mac, or started as a second copy of itself, it gets a new
  identity and you sign in to iCloud again.

## What it exposes

The VM is a signed-in, unlocked Mac with your messages in it. Whoever can use your account on the
Mac around it can open its screen. The Mac's lock and FileVault are what protects it, so keep both.

Blip's own key is confined to the bridge tools in the VM, as on any Mac. The hop is not: it uses
your ordinary ssh key to the Mac around it. The rest is in [SECURITY.md](SECURITY.md).
