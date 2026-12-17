// wheel-travel.ts
var NO_SCROLL_PHASE = 0;
function fromWheel(pixelY, phase) {
  return typeof phase === "number" ? phase === NO_SCROLL_PHASE : pixelY === 0;
}
function wheelTravel(pixelY, angleY, phase, wheelGain, touchpadGain) {
  return fromWheel(pixelY, phase) ? angleY * wheelGain : pixelY * touchpadGain;
}
export {
  wheelTravel,
  fromWheel,
  NO_SCROLL_PHASE
};
