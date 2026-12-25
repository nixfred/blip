import QtQuick
import "CardColor.mjs" as CardColor

// The main colour of each link picture. A Canvas nobody sees draws it small and reads it back, one at a time. The
// answers live here, so a reload, which builds every card again, asks for nothing twice.
Canvas {
  id: tints
  property var colors: ({})          // the picture's url → [r, g, b], null when it cannot be read
  property var queue: []
  property string reading: ""
  width: 48; height: 48
  x: -100
  opacity: 0
  function want(url) {
    url = String(url || "")
    if (url === "" || colors[url] !== undefined || reading === url || queue.indexOf(url) >= 0) return
    queue.push(url)
    next()
  }
  function next() {
    if (reading !== "" || !available || queue.length === 0) return
    reading = queue.shift()
    if (isImageLoaded(reading)) requestPaint()
    else loadImage(reading)
  }
  function answer(color) {
    var url = reading, m = Object.assign({}, colors)
    if (url === "") return
    m[url] = color
    colors = m
    reading = ""
    unloadImage(url)
    Qt.callLater(next)
  }
  onAvailableChanged: next()
  onImageLoaded: if (reading !== "") { if (isImageError(reading)) answer(null); else if (isImageLoaded(reading)) requestPaint() }
  onPaint: {
    if (reading === "" || !isImageLoaded(reading)) return
    var ctx = getContext("2d")
    ctx.clearRect(0, 0, width, height)
    ctx.drawImage(reading, 0, 0, width, height)
    var color = CardColor.mainColor(ctx.getImageData(0, 0, width, height).data)
    Qt.callLater(answer, color)
  }
  // a picture that never says it is there must not hold up the others
  Timer { interval: 4000; running: tints.reading !== "" && tints.visible; onTriggered: tints.answer(null) }
}
