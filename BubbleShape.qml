import QtQuick
import QtQuick.Shapes

// The last bubble of a run, with the tail Messages gives it, in one outline: a received bubble's
// fill lets the background through, so a tail laid on or against it would show where they meet.
// Drawn for a sent message, whose tail is at the right, and turned for a received one.
// The tail's points were measured on macOS 27, from the bubble's bottom corner.
Shape {
  id: shape
  property bool mine: true
  property color color: "white"
  property real unit: 1            // one of Messages' points, at the desktop's text size
  property real corner: 16 * unit
  readonly property real r: Math.min(corner, width / 2, height / 2)
  // where the tail's outer side leaves the corner's arc
  readonly property real sideX: width - r + r * Math.sin(Math.PI * 0.24)
  readonly property real sideY: height - r + r * Math.cos(Math.PI * 0.24)
  readonly property real drop: 5 * unit
  preferredRendererType: Shape.CurveRenderer
  transform: Scale { origin.x: shape.width / 2; xScale: shape.mine ? 1 : -1 }
  ShapePath {
    strokeWidth: -1
    fillColor: shape.color
    startX: shape.r; startY: 0
    PathLine { x: shape.width - shape.r; y: 0 }
    PathArc { x: shape.width; y: shape.r; radiusX: shape.r; radiusY: shape.r }
    PathLine { x: shape.width; y: shape.height - shape.r }
    PathArc { x: shape.sideX; y: shape.sideY; radiusX: shape.r; radiusY: shape.r }
    PathQuad {
      x: shape.width - 6 * shape.unit; y: shape.height + shape.drop
      controlX: shape.width - 8.5 * shape.unit; controlY: shape.height
    }
    PathQuad {
      x: shape.width - shape.r; y: shape.height
      controlX: shape.width - 10 * shape.unit; controlY: shape.height + shape.drop
    }
    PathLine { x: shape.r; y: shape.height }
    PathArc { x: 0; y: shape.height - shape.r; radiusX: shape.r; radiusY: shape.r }
    PathLine { x: 0; y: shape.r }
    PathArc { x: shape.r; y: 0; radiusX: shape.r; radiusY: shape.r }
  }
}
