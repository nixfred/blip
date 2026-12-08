import QtQuick
import qs.Commons
import qs.Commons as Commons

// Shared by Blip's conversation view, bar host and OTP prompt. Keep visual
// policy here so typography and palette changes reach every Blip surface.
QtObject {
  property var hostWidget: null
  property string themeFont: Style.font.family
  property color foreground: Commons.Color.foreground
  readonly property color background: Commons.Color.background
  readonly property color muted: Qt.alpha(foreground, 0.66)
  readonly property color accent: "#0a84ff"
  readonly property color accentText: "#ffffff"
  readonly property real cornerRadius: Style.cornerRadius
  readonly property real borderWidth: Math.max(1, Style.normalBorderWidth)
  /**
   * The font Messages actually uses, when this machine has it.
   *
   * Omarchy resolves its family to JetBrainsMono system-wide, so every label
   * here was monospace — the loudest remaining difference from Messages, more
   * than any spacing. Apple ships SF Pro Text with Messages; a machine themed
   * to look like a Mac usually already has it, and Qt.fontFamilies() says so
   * for certain rather than guessing (asking for a missing family silently
   * yields a default sans, which would be a worse wrong answer than the
   * theme font).
   * Order: SF Pro if the machine has it, then Inter — which is OFL-licensed,
   * ships in Arch's `extra`, and was drawn for exactly this job — then the
   * theme font, so nothing changes for anyone who has installed neither.
   * `ui_font=theme` in bridge.conf opts out.
   *
   * Blip will never SHIP a font: SF Pro is Apple's and its licence forbids
   * redistribution, which is why blip-setup installs Inter and only points at
   * Apple's own download for SF Pro.
   */
  readonly property string messagesFont: {
    var want = ["SF Pro Text", "SF Pro Display", "SF Pro", "Inter"]
    var have = Qt.fontFamilies()
    for (var i = 0; i < want.length; i++) if (have.indexOf(want[i]) >= 0) return want[i]
    return ""
  }
  readonly property bool themeFontForced: !!hostWidget && hostWidget.uiFontTheme === true
  readonly property string fontFamily:
    (messagesFont !== "" && !themeFontForced) ? messagesFont : themeFont
  // `ui_font_size=N` in bridge.conf: N is bubble text in px, which is the
  // `body` step of the ramp (bubbles lead with body since #170). Unset (0)
  // keeps Omarchy's tokens. Every other step keeps its Style.font ratio.
  readonly property int uiFontSizePx: {
    if (!hostWidget) return 0
    var n = hostWidget.uiFontSize
    return (typeof n === "number" && n > 0) ? n : 0
  }
  readonly property real uiFontScale: {
    if (uiFontSizePx <= 0) return 1
    var anchor = Style.font.body
    return anchor > 0 ? uiFontSizePx / anchor : 1
  }
  readonly property int fontTitle: Math.max(1, Math.round(Style.font.title * uiFontScale))
  readonly property int fontCaption: Math.max(1, Math.round(Style.font.caption * uiFontScale))
  readonly property int fontBodySmall: Math.max(1, Math.round(Style.font.bodySmall * uiFontScale))
  readonly property int fontBody: Math.max(1, Math.round(Style.font.body * uiFontScale))
  // An emoji comes out of the emoji font at the size of the words beside it and
  // reads small there, so one among words is drawn larger: 1.5 times, 18 px
  // beside 12 px text. That costs a line holding one two pixels of height in
  // the theme's monospace font (JetBrains Mono: 16 px to 18). The emoji font is
  // bitmaps and only changes size every other pixel (16 and 17 px draw alike,
  // so do 18 and 19), which is why the previous 1.35 looked no larger than
  // 1.27, and why 1.45 of today's body step would draw no larger than 1.35.
  readonly property int fontEmoji: Math.max(1, Math.round(fontBody * 1.5))
  // A message of one to three emoji and nothing else. Messages draws those
  // three times the size an emoji has among words, not three times the words.
  readonly property int fontEmojiJumbo: fontEmoji * 3
}
