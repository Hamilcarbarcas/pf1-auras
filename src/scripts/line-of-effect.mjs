/**
 * Line of effect between two tokens, for the "Auras blocked by walls and floors" setting
 * (v14 plan AU-2). Off by default: range alone decides, as before.
 *
 * The segment runs from one token's base center to the other's, at their settled positions.
 * It is blocked by a wall that blocks movement (a solid barrier: glass and force walls block,
 * a curtain that only blocks sight does not) and by a floor or other surface that blocks
 * movement. Walls belong to Levels in v14, so each Level the segment passes through is tested
 * over the part of the segment inside that Level's elevation range. Surfaces are tested in
 * every one of those Levels too: a surface is one plane, and core's test is exact.
 */

/** The point a token's aura is measured from: base center, settled position. */
function pointOf(doc) {
  const dest = doc.movement?.destination ?? doc;
  return doc.getCenterPoint({
    x: dest.x,
    y: dest.y,
    elevation: dest.elevation,
    width: dest.width,
    height: dest.height,
    shape: dest.shape,
  });
}

/** The [tMin, tMax] part of the segment inside a Level's elevation range, or null. */
function interval(level, a, b) {
  const bottom = Number.isFinite(level.elevation.bottom) ? level.elevation.bottom : -Infinity;
  const top = Number.isFinite(level.elevation.top) ? level.elevation.top : Infinity;
  const dz = b.elevation - a.elevation;
  if (dz === 0) return a.elevation >= bottom && a.elevation <= top ? [0, 1] : null;
  let t0 = (bottom - a.elevation) / dz;
  let t1 = (top - a.elevation) / dz;
  if (t0 > t1) [t0, t1] = [t1, t0];
  t0 = Math.max(t0, 0);
  t1 = Math.min(t1, 1);
  return t0 < t1 ? [t0, t1] : null;
}

/**
 * Is the way between two tokens blocked?
 *
 * @param {TokenDocument} from
 * @param {TokenDocument} to
 * @returns {boolean}
 */
export function blocked(from, to) {
  const scene = from.parent;
  if (!scene || scene !== to.parent || scene !== canvas.scene) return false;
  const a = pointOf(from);
  const b = pointOf(to);
  const backend = CONFIG.Canvas.polygonBackends.move;

  // Every v14 scene has at least one Level (unverified for scenes migrated from v13; the
  // viewed Level stands in).
  const levels = scene.levels.size ? scene.levels : [canvas.level];
  for (const level of levels) {
    const span = interval(level, a, b);
    if (!span) continue;
    const [tMin, tMax] = span;
    if (scene.testSurfaceCollision(a, b, { type: "move", mode: "any", tMin, tMax, level })) return true;
    if (backend.testCollision(a, b, { type: "move", mode: "any", tMin, tMax, level })) return true;
  }
  return false;
}
