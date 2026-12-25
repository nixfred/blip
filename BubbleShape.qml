import QtQuick
import QtQuick.Shapes

// The last bubble of a run, with the tail Messages gives it, in one outline: a received bubble's
// fill lets the background through, so a tail laid on or against it would show where they meet.
// Drawn for a sent message, whose tail is at the right, and turned for a received one.
// The tail is fitted to the outline of two of Messages' own (macOS 27, to 0.03 of a point), as
// points in from the bubble's side and down from its bottom.
Shape {
  id: shape
  property bool mine: true
  property color color: "white"
  property color line: "transparent"   // an outline, for a message that is only quoted
  property real lineWidth: -1
  property real unit: 1            // one of Messages' points, at the desktop's text size
  property real corner: 16 * unit
  readonly property real r: Math.min(corner, width / 2, height / 2)
  // Where the tail leaves the corner's arc: 3.1 above the bottom, wherever that is on this arc.
  readonly property real sideX: width - r + Math.sqrt(Math.max(0, 2 * r * 3.1 * unit - 3.1 * 3.1 * unit * unit))
  readonly property real sideY: height - 3.1 * unit
  function inX(points: real): real { return width - points * unit }
  function downY(points: real): real { return height + points * unit }
  // On 1-character narrow bubbles, clamp the tail's bottom join to r so the path never backtracks.
  readonly property real tailJoinX: Math.max(shape.r, shape.inX(16.7))
  preferredRendererType: Shape.CurveRenderer
  transform: Scale { origin.x: shape.width / 2; xScale: shape.mine ? 1 : -1 }
  ShapePath {
    strokeWidth: shape.lineWidth
    strokeColor: shape.line
    fillColor: shape.color
    startX: shape.r; startY: 0
    PathLine { x: shape.width - shape.r; y: 0 }
    PathArc { x: shape.width; y: shape.r; radiusX: shape.r; radiusY: shape.r }
    PathLine { x: shape.width; y: shape.height - shape.r }
    PathArc { x: shape.sideX; y: shape.sideY; radiusX: shape.r; radiusY: shape.r }
    // down the outer side, out to the tip, round it, and back along the underside
    PathCubic {
      x: shape.inX(7.81); y: shape.downY(0.2)
      control1X: shape.inX(5.91); control1Y: shape.downY(-3.07)
      control2X: shape.inX(7.81); control2Y: shape.downY(-1.91)
    }
    PathCubic {
      x: shape.inX(6.35); y: shape.downY(3.8)
      control1X: shape.inX(7.81); control1Y: shape.downY(1.85)
      control2X: shape.inX(6.92); control2Y: shape.downY(3.07)
    }
    PathCubic {
      x: shape.inX(7.62); y: shape.downY(4.89)
      control1X: shape.inX(5.94); control1Y: shape.downY(4.32)
      control2X: shape.inX(6.29); control2Y: shape.downY(5.48)
    }
    PathCubic {
      x: shape.tailJoinX; y: shape.downY(0)
      control1X: Math.max(shape.r, shape.inX(13.25)); control1Y: shape.downY(2.41)
      control2X: Math.max(shape.r, shape.inX(14.31)); control2Y: shape.downY(0)
    }
    PathLine { x: shape.r; y: shape.height }
    PathArc { x: 0; y: shape.height - shape.r; radiusX: shape.r; radiusY: shape.r }
    PathLine { x: 0; y: shape.r }
    PathArc { x: shape.r; y: 0; radiusX: shape.r; radiusY: shape.r }
  }
}
