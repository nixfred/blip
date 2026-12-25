import QtQuick
import QtQuick.Effects
import QtMultimedia

// Where a playing video is drawn. In a file of its own, behind a Loader: without QtMultimedia only this
// is missing, and the video opens in the desktop's player.
// It is a visible item that cuts its own outline. Drawn hidden, as the source of somebody else's effect,
// a new picture asks for no redraw: about one a second was seen (measured, 6.12) unless something else moved.
VideoOutput {
  id: surface
  property Item outline: null
  fillMode: VideoOutput.PreserveAspectFit
  layer.enabled: true
  layer.effect: MultiEffect {
    maskEnabled: true
    maskSource: surface.outline
    maskThresholdMin: 0.5
    maskSpreadAtMin: 1
  }
}
