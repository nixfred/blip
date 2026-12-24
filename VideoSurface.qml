import QtQuick
import QtMultimedia

// Where a playing video is drawn. In a file of its own, behind a Loader: without QtMultimedia only this
// is missing, and the video opens in the desktop's player.
VideoOutput { fillMode: VideoOutput.PreserveAspectFit }
