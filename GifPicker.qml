import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// Searchable GIF picker for the composer:
//   - Online: KLIPY v2 or GIPHY v1 (BYOK free key, saved 0600 via gif-search.ts)
//   - Recent: last 24 GIFs staged on this machine
//   - Local:  ~/Pictures/GIFs & ~/.local/share/blip/gifs (zero API key needed)
//
// Pure QtQuick/QtQuick.Controls component: network and disk work stay in
// gif-search.ts (invoked by the host over stdin, never argv). The picker never
// scrolls as a page; only the bounded GIF grid scrolls in place.
Control {
  id: picker
  objectName: "blipGifPicker"
  implicitWidth: 344
  implicitHeight: 368
  padding: 0

  property string activeTab: "online"       // "online" | "recent" | "local"
  property string activeProvider: "none"    // "klipy" | "giphy" | "none"
  property string chosenProvider: ""        // explicit toggle when both keys exist
  property bool hasKlipyKey: false
  property bool hasGiphyKey: false
  property int localCount: 0
  property int recentCount: 0
  property var items: []
  property string nextCursor: ""
  property bool searching: false
  property bool downloading: false
  property string downloadingId: ""
  property bool savingKey: false
  property bool setupOpen: false
  property string setupProvider: "klipy"
  property string errorText: ""
  property string infoText: ""
  property bool animationsActive: true
  property bool pendingInitialLoad: false

  readonly property bool hasAnyOnlineKey: hasKlipyKey || hasGiphyKey
  readonly property string effectiveProvider: chosenProvider !== "" ? chosenProvider : activeProvider
  readonly property int columns: 2

  signal statusRequested()
  signal searchRequested(string tab, string query, string cursor, string provider, bool append)
  signal downloadRequested(var item)
  signal saveKeyRequested(string provider, string key)
  signal closedRequested()

  function focusSearch() {
    searchField.forceActiveFocus()
    searchField.selectAll()
  }

  function resetTransient() {
    searchDebounce.stop()
    searching = false
    downloading = false
    downloadingId = ""
    savingKey = false
    pendingInitialLoad = false
    keyField.text = ""
  }

  /** Called when the popup opens: loads status, picks the best starting tab, and focuses search. */
  function openFresh() {
    errorText = ""
    infoText = ""
    downloading = false
    downloadingId = ""
    pendingInitialLoad = true
    statusRequested()
    focusSearch()
  }

  function selectTab(tab) {
    if (tab !== "online" && tab !== "recent" && tab !== "local") return
    activeTab = tab
    errorText = ""
    infoText = ""
    gifGrid.currentIndex = -1
    if (tab === "online" && !hasAnyOnlineKey) {
      setupOpen = true
      items = []
      nextCursor = ""
      searching = false
      return
    }
    if (tab !== "online") setupOpen = false
    runSearch(false)
    focusSearch()
  }

  function toggleProvider() {
    if (!hasKlipyKey || !hasGiphyKey) return
    chosenProvider = effectiveProvider === "klipy" ? "giphy" : "klipy"
    if (activeTab === "online") runSearch(false)
  }

  function runSearch(append) {
    searchDebounce.stop()
    if (activeTab === "online" && !hasAnyOnlineKey) {
      items = []
      nextCursor = ""
      searching = false
      setupOpen = true
      return
    }
    var cur = append ? nextCursor : ""
    if (append && cur === "") return
    if (!append) {
      nextCursor = ""
      gifGrid.currentIndex = -1
    }
    errorText = ""
    searching = true
    searchRequested(activeTab, searchField.text.trim(), cur, activeTab === "online" ? effectiveProvider : "", append)
  }

  function pickItem(item) {
    if (!item || downloading) return
    downloading = true
    downloadingId = String(item.id || "")
    errorText = ""
    infoText = ""
    downloadRequested(item)
  }

  function submitKey() {
    var k = keyField.text.trim()
    if (savingKey) return
    if (k === "") {
      errorText = "Paste a KLIPY or GIPHY API key first"
      return
    }
    savingKey = true
    errorText = ""
    infoText = ""
    saveKeyRequested(setupProvider, k)
    keyField.text = ""
  }

  function applyStatus(st) {
    if (!st || st.ok !== true) return
    activeProvider = String(st.activeProvider || "none")
    hasKlipyKey = st.hasKlipyKey === true
    hasGiphyKey = st.hasGiphyKey === true
    localCount = Math.max(0, Number(st.localCount || 0))
    recentCount = Math.max(0, Number(st.recentCount || 0))
    if (chosenProvider === "klipy" && !hasKlipyKey) chosenProvider = ""
    if (chosenProvider === "giphy" && !hasGiphyKey) chosenProvider = ""
    if (activeProvider === "giphy" && !hasKlipyKey) setupProvider = "giphy"

    if (pendingInitialLoad) {
      pendingInitialLoad = false
      if (hasAnyOnlineKey) {
        activeTab = "online"
        setupOpen = false
        runSearch(false)
      } else if (recentCount > 0) {
        activeTab = "recent"
        setupOpen = false
        runSearch(false)
      } else if (localCount > 0) {
        activeTab = "local"
        setupOpen = false
        runSearch(false)
      } else {
        activeTab = "online"
        setupOpen = true
        items = []
        nextCursor = ""
      }
    }
  }

  function applySearch(res, append) {
    searching = false
    if (!res) {
      errorText = "GIF search returned no response"
      return
    }
    if (res.ok === true) {
      errorText = ""
      var batch = Array.isArray(res.items) ? res.items : []
      items = append ? items.concat(batch) : batch
      nextCursor = String(res.nextCursor || "")
      if (!append) gifGrid.positionViewAtBeginning()
    } else {
      if (!append) {
        items = []
        nextCursor = ""
      }
      errorText = String(res.error || "GIF search failed")
      if (res.hasKey === false && activeTab === "online") setupOpen = true
    }
  }

  function applyDownload(res) {
    downloading = false
    downloadingId = ""
    if (!res || res.ok !== true) {
      errorText = res && res.error ? String(res.error) : "Could not stage GIF"
      return false
    }
    errorText = ""
    return true
  }

  function applySaveKey(res) {
    savingKey = false
    if (!res || res.ok !== true) {
      errorText = res && res.error ? String(res.error) : "Could not save API key"
      return
    }
    if (res.status) {
      pendingInitialLoad = false
      applyStatus(res.status)
    }
    setupOpen = false
    errorText = ""
    infoText = (setupProvider === "klipy" ? "KLIPY" : "GIPHY") + " key saved (0600)"
    activeTab = "online"
    chosenProvider = setupProvider
    runSearch(false)
    focusSearch()
  }

  Timer {
    id: searchDebounce
    interval: picker.activeTab === "online" ? 280 : 60
    repeat: false
    onTriggered: picker.runSearch(false)
  }

  contentItem: ColumnLayout {
    anchors.fill: parent
    spacing: 6

    // ---- top bar: tabs + optional provider switcher + key setup toggle
    RowLayout {
      Layout.fillWidth: true
      spacing: 4

      Repeater {
        model: [
          { id: "online", label: "Online" },
          { id: "recent", label: "Recent" },
          { id: "local",  label: "Local" }
        ]
        delegate: Rectangle {
          required property var modelData
          readonly property bool selected: picker.activeTab === modelData.id
          objectName: "gifTab_" + modelData.id
          Layout.preferredHeight: Math.round(picker.font.pixelSize * 2.0)
          Layout.preferredWidth: Math.ceil(tabLabel.implicitWidth) + 16
          radius: height / 2
          color: selected ? Qt.alpha(picker.palette.highlight, 0.25)
            : (tabHover.hovered ? Qt.alpha(picker.palette.windowText, 0.10) : Qt.alpha(picker.palette.windowText, 0.04))
          border.width: 1
          border.color: selected ? picker.palette.highlight : Qt.alpha(picker.palette.windowText, 0.12)
          Accessible.role: Accessible.Button
          Accessible.name: modelData.label + " GIFs"
          Accessible.onPressAction: picker.selectTab(modelData.id)

          Text {
            id: tabLabel
            anchors.centerIn: parent
            text: modelData.label
            textFormat: Text.PlainText
            color: picker.palette.windowText
            font.family: picker.font.family
            font.pixelSize: picker.font.pixelSize
            font.bold: selected
          }
          HoverHandler { id: tabHover; cursorShape: Qt.PointingHandCursor }
          TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: picker.selectTab(modelData.id) }
        }
      }

      Item { Layout.fillWidth: true }

      Rectangle {
        objectName: "gifProviderToggle"
        visible: picker.activeTab === "online" && picker.hasKlipyKey && picker.hasGiphyKey
        Layout.preferredHeight: Math.round(picker.font.pixelSize * 2.0)
        Layout.preferredWidth: Math.ceil(provLabel.implicitWidth) + 14
        radius: height / 2
        color: provHover.hovered ? Qt.alpha(picker.palette.windowText, 0.14) : Qt.alpha(picker.palette.windowText, 0.06)
        border.width: 1
        border.color: Qt.alpha(picker.palette.windowText, 0.14)
        Accessible.role: Accessible.Button
        Accessible.name: "Switch GIF provider"
        Text {
          id: provLabel
          anchors.centerIn: parent
          text: picker.effectiveProvider === "giphy" ? "GIPHY" : "KLIPY"
          textFormat: Text.PlainText
          color: picker.palette.windowText
          font.family: picker.font.family
          font.pixelSize: Math.max(9, picker.font.pixelSize - 2)
          font.bold: true
        }
        HoverHandler { id: provHover; cursorShape: Qt.PointingHandCursor }
        TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: picker.toggleProvider() }
      }

      Rectangle {
        objectName: "gifSetupBtn"
        Layout.preferredHeight: Math.round(picker.font.pixelSize * 2.0)
        Layout.preferredWidth: Layout.preferredHeight
        radius: height / 2
        color: picker.setupOpen ? Qt.alpha(picker.palette.highlight, 0.25)
          : (gearHover.hovered ? Qt.alpha(picker.palette.windowText, 0.14) : Qt.alpha(picker.palette.windowText, 0.06))
        border.width: 1
        border.color: picker.setupOpen ? picker.palette.highlight : Qt.alpha(picker.palette.windowText, 0.12)
        Accessible.role: Accessible.Button
        Accessible.name: "GIF API key settings"
        Accessible.onPressAction: picker.setupOpen = !picker.setupOpen
        ToolTip.visible: gearHover.hovered
        ToolTip.text: "Configure free KLIPY or GIPHY API key"
        Text {
          anchors.centerIn: parent
          text: "⚙"
          textFormat: Text.PlainText
          color: picker.palette.windowText
          font.family: picker.font.family
          font.pixelSize: picker.font.pixelSize
        }
        HoverHandler { id: gearHover; cursorShape: Qt.PointingHandCursor }
        TapHandler {
          gesturePolicy: TapHandler.ReleaseWithinBounds
          onTapped: {
            picker.setupOpen = !picker.setupOpen
            if (picker.setupOpen) keyField.forceActiveFocus()
            else picker.focusSearch()
          }
        }
      }
    }

    // ---- compact 1-line inline key-setup strip (never scrolls the page)
    Rectangle {
      id: setupStrip
      objectName: "gifSetupStrip"
      visible: picker.setupOpen
      Layout.fillWidth: true
      Layout.preferredHeight: visible ? setupCol.implicitHeight + 12 : 0
      radius: 10
      color: Qt.alpha(picker.palette.windowText, 0.05)
      border.width: 1
      border.color: Qt.alpha(picker.palette.windowText, 0.14)

      ColumnLayout {
        id: setupCol
        anchors.fill: parent
        anchors.margins: 6
        spacing: 4

        RowLayout {
          Layout.fillWidth: true
          spacing: 4

          Repeater {
            model: ["klipy", "giphy"]
            delegate: Rectangle {
              required property string modelData
              readonly property bool active: picker.setupProvider === modelData
              objectName: "gifSetupProv_" + modelData
              Layout.preferredHeight: Math.round(picker.font.pixelSize * 2.0)
              Layout.preferredWidth: Math.ceil(spText.implicitWidth) + 12
              radius: 6
              color: active ? Qt.alpha(picker.palette.highlight, 0.28) : Qt.alpha(picker.palette.windowText, 0.06)
              border.width: 1
              border.color: active ? picker.palette.highlight : Qt.alpha(picker.palette.windowText, 0.12)
              Text {
                id: spText
                anchors.centerIn: parent
                text: modelData === "klipy" ? "KLIPY" : "GIPHY"
                textFormat: Text.PlainText
                color: picker.palette.windowText
                font.family: picker.font.family
                font.pixelSize: Math.max(9, picker.font.pixelSize - 2)
                font.bold: active
              }
              HoverHandler { cursorShape: Qt.PointingHandCursor }
              TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: picker.setupProvider = modelData }
            }
          }

          TextField {
            id: keyField
            objectName: "gifKeyField"
            Layout.fillWidth: true
            Layout.preferredHeight: Math.round(picker.font.pixelSize * 2.1)
            echoMode: TextInput.Password
            leftPadding: 8
            rightPadding: 8
            topPadding: 0
            bottomPadding: 0
            verticalAlignment: TextInput.AlignVCenter
            placeholderText: picker.setupProvider === "klipy" ? "Paste free KLIPY key" : "Paste free GIPHY key"
            color: picker.palette.windowText
            placeholderTextColor: Qt.alpha(picker.palette.windowText, 0.45)
            font.family: picker.font.family
            font.pixelSize: Math.max(10, picker.font.pixelSize - 1)
            maximumLength: 256
            selectByMouse: true
            Accessible.name: "GIF provider API key"
            background: Rectangle {
              radius: 6
              color: Qt.alpha(picker.palette.windowText, 0.06)
              border.width: 1
              border.color: keyField.activeFocus ? picker.palette.highlight : Qt.alpha(picker.palette.windowText, 0.14)
            }
            onAccepted: picker.submitKey()
            Keys.onEscapePressed: { picker.setupOpen = false; picker.focusSearch() }
          }

          Rectangle {
            objectName: "gifKeySaveBtn"
            Layout.preferredHeight: Math.round(picker.font.pixelSize * 2.1)
            Layout.preferredWidth: Math.ceil(saveLbl.implicitWidth) + 14
            radius: 6
            opacity: picker.savingKey ? 0.5 : 1
            color: saveHover.hovered ? picker.palette.highlight : Qt.alpha(picker.palette.highlight, 0.85)
            Accessible.role: Accessible.Button
            Accessible.name: "Save API key"
            Accessible.onPressAction: picker.submitKey()
            Text {
              id: saveLbl
              anchors.centerIn: parent
              text: picker.savingKey ? "…" : "Save"
              textFormat: Text.PlainText
              color: "#ffffff"
              font.family: picker.font.family
              font.pixelSize: Math.max(10, picker.font.pixelSize - 1)
              font.bold: true
            }
            HoverHandler { id: saveHover; cursorShape: Qt.PointingHandCursor }
            TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: picker.submitKey() }
          }
        }

        Text {
          Layout.fillWidth: true
          text: "Free key: klipy.com/developers or developers.giphy.com (saved 0600)"
          textFormat: Text.PlainText
          elide: Text.ElideRight
          color: Qt.alpha(picker.palette.windowText, 0.58)
          font.family: picker.font.family
          font.pixelSize: Math.max(9, picker.font.pixelSize - 2)
        }
      }
    }

    // ---- search bar (non-scrolling)
    TextField {
      id: searchField
      objectName: "gifSearchField"
      Layout.fillWidth: true
      Layout.preferredHeight: Math.round(picker.font.pixelSize * 2.5)
      leftPadding: Math.round(picker.font.pixelSize * 1.0)
      rightPadding: searchField.text !== "" ? 28 : leftPadding
      topPadding: 0
      bottomPadding: 0
      verticalAlignment: TextInput.AlignVCenter
      placeholderText: picker.activeTab === "online" ? "Search GIFs…"
        : (picker.activeTab === "recent" ? "Filter recent GIFs…" : "Filter local GIFs…")
      color: picker.palette.windowText
      placeholderTextColor: Qt.alpha(picker.palette.windowText, 0.45)
      font: picker.font
      maximumLength: 120
      selectByMouse: true
      Accessible.name: "Search GIFs"
      background: Rectangle {
        radius: height / 2
        color: Qt.alpha(picker.palette.windowText, 0.06)
        border.width: 1
        border.color: searchField.activeFocus ? picker.palette.highlight : Qt.alpha(picker.palette.windowText, 0.14)
      }
      onTextEdited: searchDebounce.restart()
      onAccepted: picker.runSearch(false)
      Keys.onDownPressed: {
        if (gifGrid.count > 0) {
          gifGrid.currentIndex = 0
          gifGrid.forceActiveFocus()
        }
      }
      Keys.onEscapePressed: picker.closedRequested()

      Rectangle {
        visible: searchField.text !== ""
        anchors.right: parent.right
        anchors.rightMargin: 6
        anchors.verticalCenter: parent.verticalCenter
        width: 18
        height: 18
        radius: 9
        color: clearHover.hovered ? Qt.alpha(picker.palette.windowText, 0.16) : "transparent"
        Text {
          anchors.centerIn: parent
          text: "✕"
          textFormat: Text.PlainText
          color: Qt.alpha(picker.palette.windowText, 0.7)
          font.family: picker.font.family
          font.pixelSize: Math.max(9, picker.font.pixelSize - 2)
        }
        HoverHandler { id: clearHover; cursorShape: Qt.PointingHandCursor }
        TapHandler {
          gesturePolicy: TapHandler.ReleaseWithinBounds
          onTapped: {
            searchField.text = ""
            picker.runSearch(false)
            searchField.forceActiveFocus()
          }
        }
      }
    }

    // ---- compact status/error line
    Text {
      id: statusBanner
      objectName: "gifStatusBanner"
      visible: picker.errorText !== "" || picker.infoText !== ""
      Layout.fillWidth: true
      text: picker.errorText !== "" ? picker.errorText : picker.infoText
      textFormat: Text.PlainText
      wrapMode: Text.WordWrap
      maximumLineCount: 2
      elide: Text.ElideRight
      color: picker.errorText !== "" ? "#ff6b6b" : Qt.alpha(picker.palette.windowText, 0.72)
      font.family: picker.font.family
      font.pixelSize: Math.max(10, picker.font.pixelSize - 1)
    }

    // ---- bounded in-place scrolling GIF grid (the ONLY scroller, Law 17)
    GridView {
      id: gifGrid
      objectName: "gifGrid"
      Layout.fillWidth: true
      Layout.fillHeight: true
      clip: true
      model: picker.items
      cellWidth: Math.max(80, Math.floor(width / picker.columns))
      cellHeight: Math.max(72, Math.round(cellWidth * 0.70))
      currentIndex: -1
      keyNavigationEnabled: true
      boundsBehavior: Flickable.StopAtBounds
      ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }

      Keys.onReturnPressed: if (currentIndex >= 0 && currentIndex < picker.items.length) picker.pickItem(picker.items[currentIndex])
      Keys.onEnterPressed: if (currentIndex >= 0 && currentIndex < picker.items.length) picker.pickItem(picker.items[currentIndex])
      Keys.onEscapePressed: picker.focusSearch()
      Keys.onUpPressed: {
        if (currentIndex < picker.columns) {
          currentIndex = -1
          picker.focusSearch()
        } else {
          currentIndex = currentIndex - picker.columns
          positionViewAtIndex(currentIndex, GridView.Contain)
        }
      }
      Keys.onDownPressed: {
        if (currentIndex + picker.columns < count) {
          currentIndex = currentIndex + picker.columns
          positionViewAtIndex(currentIndex, GridView.Contain)
        } else if (count > 0 && currentIndex < count - 1) {
          currentIndex = count - 1
          positionViewAtIndex(currentIndex, GridView.Contain)
        }
      }

      delegate: Item {
        id: tileWrap
        required property var modelData
        required property int index
        width: gifGrid.cellWidth
        height: gifGrid.cellHeight
        readonly property bool isCurrent: gifGrid.activeFocus && gifGrid.currentIndex === index
        readonly property bool isDownloading: picker.downloading && picker.downloadingId === String(modelData.id || "")

        Rectangle {
          anchors.fill: parent
          anchors.margins: 3
          radius: 8
          clip: true
          color: Qt.alpha(picker.palette.windowText, 0.08)
          border.width: tileWrap.isCurrent || tileHover.hovered ? 2 : 1
          border.color: tileWrap.isCurrent ? picker.palette.highlight
            : (tileHover.hovered ? Qt.alpha(picker.palette.highlight, 0.7) : Qt.alpha(picker.palette.windowText, 0.12))

          AnimatedImage {
            id: tileGif
            anchors.fill: parent
            anchors.margins: 1
            source: String(tileWrap.modelData.previewUrl || "")
            asynchronous: true
            cache: true
            fillMode: Image.PreserveAspectCrop
            playing: picker.animationsActive && !picker.downloading
              && tileWrap.y + tileWrap.height >= gifGrid.contentY - 60
              && tileWrap.y <= gifGrid.contentY + gifGrid.height + 60
          }

          Rectangle {
            visible: (tileHover.hovered || tileWrap.isCurrent) && !tileWrap.isDownloading && String(tileWrap.modelData.title || "") !== ""
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.bottom: parent.bottom
            height: Math.round(picker.font.pixelSize * 1.7)
            color: Qt.alpha("#000000", 0.62)
            Text {
              anchors.fill: parent
              anchors.leftMargin: 6
              anchors.rightMargin: 6
              verticalAlignment: Text.AlignVCenter
              text: String(tileWrap.modelData.title || "")
              textFormat: Text.PlainText
              elide: Text.ElideRight
              color: "#ffffff"
              font.family: picker.font.family
              font.pixelSize: Math.max(9, picker.font.pixelSize - 2)
            }
          }

          Rectangle {
            visible: tileWrap.isDownloading
            anchors.fill: parent
            color: Qt.alpha("#000000", 0.65)
            Text {
              anchors.centerIn: parent
              text: "Staging…"
              textFormat: Text.PlainText
              color: "#ffffff"
              font.family: picker.font.family
              font.pixelSize: picker.font.pixelSize
              font.bold: true
            }
          }

          Accessible.role: Accessible.Button
          Accessible.name: String(tileWrap.modelData.title || "GIF")
          Accessible.onPressAction: picker.pickItem(tileWrap.modelData)
          ToolTip.visible: tileHover.hovered && !tileWrap.isDownloading
          ToolTip.text: String(tileWrap.modelData.title || "GIF")
          HoverHandler { id: tileHover; cursorShape: Qt.PointingHandCursor }
          TapHandler {
            gesturePolicy: TapHandler.ReleaseWithinBounds
            onTapped: {
              gifGrid.currentIndex = tileWrap.index
              picker.pickItem(tileWrap.modelData)
            }
          }
        }
      }

      footer: Item {
        width: gifGrid.width
        height: loadMoreBtn.visible ? 34 : 0
        Rectangle {
          id: loadMoreBtn
          objectName: "gifLoadMoreBtn"
          visible: picker.activeTab === "online" && picker.nextCursor !== "" && !picker.searching
          anchors.centerIn: parent
          width: Math.ceil(moreText.implicitWidth) + 24
          height: 26
          radius: 13
          color: moreHover.hovered ? Qt.alpha(picker.palette.windowText, 0.16) : Qt.alpha(picker.palette.windowText, 0.08)
          border.width: 1
          border.color: Qt.alpha(picker.palette.windowText, 0.14)
          Text {
            id: moreText
            anchors.centerIn: parent
            text: "Load more"
            textFormat: Text.PlainText
            color: picker.palette.windowText
            font.family: picker.font.family
            font.pixelSize: Math.max(10, picker.font.pixelSize - 1)
          }
          HoverHandler { id: moreHover; cursorShape: Qt.PointingHandCursor }
          TapHandler { gesturePolicy: TapHandler.ReleaseWithinBounds; onTapped: picker.runSearch(true) }
        }
      }

      Text {
        objectName: "gifEmptyState"
        anchors.centerIn: parent
        width: parent.width - 24
        visible: gifGrid.count === 0
        horizontalAlignment: Text.AlignHCenter
        wrapMode: Text.WordWrap
        textFormat: Text.PlainText
        color: Qt.alpha(picker.palette.windowText, 0.62)
        font.family: picker.font.family
        font.pixelSize: picker.font.pixelSize
        text: picker.searching ? "Searching…"
          : (picker.activeTab === "online" && !picker.hasAnyOnlineKey
              ? "Paste a free KLIPY or GIPHY key above to search online GIFs, or switch to Local."
              : (picker.activeTab === "recent"
                  ? "No recent GIFs yet. Pick any GIF to stage it here."
                  : (picker.activeTab === "local"
                      ? "No .gif files found in ~/Pictures/GIFs."
                      : "No matching GIFs")))
      }
    }

    // ---- non-scrolling attribution & hint footer
    RowLayout {
      Layout.fillWidth: true
      spacing: 6
      Text {
        objectName: "gifAttribution"
        Layout.fillWidth: true
        textFormat: Text.PlainText
        elide: Text.ElideRight
        color: Qt.alpha(picker.palette.windowText, 0.5)
        font.family: picker.font.family
        font.pixelSize: Math.max(9, picker.font.pixelSize - 2)
        text: picker.activeTab === "online"
          ? (picker.effectiveProvider === "klipy" ? "Powered by KLIPY"
              : (picker.effectiveProvider === "giphy" ? "Powered by GIPHY" : "KLIPY / GIPHY (BYOK)"))
          : (picker.activeTab === "recent" ? "Recent GIFs (local)" : "~/Pictures/GIFs")
      }
      Text {
        text: "Click or Enter to stage"
        textFormat: Text.PlainText
        color: Qt.alpha(picker.palette.windowText, 0.45)
        font.family: picker.font.family
        font.pixelSize: Math.max(9, picker.font.pixelSize - 2)
      }
    }
  }
}
