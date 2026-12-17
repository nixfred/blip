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
var SPEED_FADE_MS = 60;
var COAST_FADE_MS = 325;
var COAST_MS = 3 * COAST_FADE_MS;
var COAST_MIN = 300;
var COAST_MAX = 8000;
function speedAfter(speed, pixels, now) {
  const kept = speed ? speed.sum * Math.exp(-Math.max(0, now - speed.at) / SPEED_FADE_MS) : 0;
  return { at: now, sum: kept + pixels };
}
function coastFrom(speed, now) {
  if (!speed)
    return 0;
  const perSecond = speed.sum * Math.exp(-Math.max(0, now - speed.at) / SPEED_FADE_MS) / SPEED_FADE_MS * 1000;
  if (!(Math.abs(perSecond) >= COAST_MIN))
    return 0;
  return Math.max(-COAST_MAX, Math.min(COAST_MAX, perSecond)) * COAST_FADE_MS / 1000;
}
export {
  wheelTravel,
  speedAfter,
  paceGain,
  paceAfter,
  fromWheel,
  coastFrom,
  SPEED_FADE_MS,
  PACE_SLOW,
  PACE_FAST,
  PACE_FADE_MS,
  NO_SCROLL_PHASE,
  COAST_MS,
  COAST_MIN,
  COAST_MAX,
  COAST_FADE_MS
};
