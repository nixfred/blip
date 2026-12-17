// wheel-travel.ts
var NO_SCROLL_PHASE = 0;
function fromWheel(pixelY, phase) {
  return typeof phase === "number" ? phase === NO_SCROLL_PHASE : pixelY === 0;
}
function wheelTravel(pixelY, angleY, phase, wheelGain, touchpadGain) {
  return fromWheel(pixelY, phase) ? angleY * wheelGain : pixelY * touchpadGain;
}
var PACE_FADE_MS = 150;
var PACE_SLOW = 2;
var PACE_FAST = 9.5;
function paceAfter(pace, angleY, now) {
  const dir = Math.sign(angleY);
  if (dir === 0)
    return pace ? pace : { at: now, level: 0, dir: 0 };
  let level = 0;
  if (pace && pace.dir === dir)
    level = pace.level * Math.exp(-Math.max(0, now - pace.at) / PACE_FADE_MS);
  return { at: now, level: level + Math.abs(angleY) / 120, dir };
}
function paceGain(level, top) {
  if (!(top > 1))
    return 1;
  const share = Math.max(0, Math.min(1, (level - PACE_SLOW) / (PACE_FAST - PACE_SLOW)));
  return 1 + (top - 1) * share;
}
export {
  wheelTravel,
  paceGain,
  paceAfter,
  fromWheel,
  PACE_SLOW,
  PACE_FAST,
  PACE_FADE_MS,
  NO_SCROLL_PHASE
};
