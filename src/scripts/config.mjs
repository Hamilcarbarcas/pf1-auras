/**
 * Reading and writing the aura config on an item. DESIGN.md §9, §16
 *
 * Until the sheet section exists (Phase 4) this is the only way to author an aura,
 * so it is the surface the console API wraps.
 */

import {
  AURA_FLAG,
  CHILD_FLAG,
  DEFAULT_AURA,
  EMITTER_TYPES,
  IMMUNITY_FLAG,
  IMMUNITY_UNITS,
  MODULE_ID,
  RELATIONS,
  SAVES,
} from "./constants.mjs";

/** Coerce a stored or partial config into a complete, valid one. */
export function normalize(partial = {}, base = DEFAULT_AURA) {
  const cfg = { ...DEFAULT_AURA, ...base, ...partial };

  cfg.enabled = !!cfg.enabled;
  cfg.radius = String(cfg.radius ?? "").trim();
  cfg.whileInactive = !!cfg.whileInactive;
  cfg.whileUnconscious = !!cfg.whileUnconscious;
  cfg.ignoreElevation = !!cfg.ignoreElevation;
  cfg.group = String(cfg.group ?? "").trim();
  // Blank rows are kept so a row just added on the sheet doesn't vanish. DESIGN.md §14
  cfg.data = Array.isArray(cfg.data)
    ? cfg.data
        .filter((row) => row && typeof row === "object")
        .map((row) => ({
          name: String(row.name ?? "").replace(/[^A-Za-z0-9_]/g, ""),
          formula: String(row.formula ?? "").trim(),
        }))
    : [];
  // Save gate and lingering copies. DESIGN.md §15.3
  cfg.linger = !!cfg.linger;
  cfg.save = SAVES.includes(cfg.save) ? cfg.save : "";
  cfg.saveDC = String(cfg.saveDC ?? "").trim();
  cfg.saveTags = Array.isArray(cfg.saveTags)
    ? [...new Set(cfg.saveTags.filter((t) => typeof t === "string" && t))]
    : [];
  cfg.immunity = String(cfg.immunity ?? "").trim();
  cfg.immunityUnit = IMMUNITY_UNITS.includes(cfg.immunityUnit) ? cfg.immunityUnit : "hour";
  // A linked buff to hand out. Include self means something only then: an emitting buff's
  // owner already holds it. DESIGN.md §16.3
  cfg.payload = String(cfg.payload ?? "").trim();
  cfg.includeSelf = !!cfg.payload && !!cfg.includeSelf;
  delete cfg.mode; // dropped with Fast mode; see DESIGN.md §4.3

  // A single relation string is accepted for convenience; "all" means every relation.
  let rel = cfg.recipients;
  if (rel === "all") rel = [...RELATIONS];
  else if (typeof rel === "string") rel = [rel];
  cfg.recipients = Array.isArray(rel) ? [...new Set(rel.filter((r) => RELATIONS.includes(r)))] : ["ally"];

  return cfg;
}

/** Stored aura config for an item, merged over defaults. Null when the item carries none. */
export function read(item) {
  const raw = item?.flags?.[MODULE_ID]?.[AURA_FLAG];
  if (!raw || typeof raw !== "object") return null;
  return normalize(raw);
}

/**
 * Comparison form of a group name; empty when ungrouped. DESIGN.md §13.3
 * A gated aura never joins a group: admission is per emitter. DESIGN.md §15.6
 */
export const groupKey = (cfg) => (cfg?.save ? "" : (cfg?.group ?? "").toLowerCase());

/** True when items of this type can carry an aura. DESIGN.md §16.4 */
export const canEmit = (item) => EMITTER_TYPES.includes(item?.type);

/**
 * True when the item is an aura that should currently be considered for emission. Anything but
 * a buff needs a buff to hand out. DESIGN.md §16.3
 */
export function isEmitter(item) {
  if (!canEmit(item)) return false;
  const cfg = read(item);
  if (!cfg?.enabled || !cfg.radius) return false;
  return item.type === "buff" || !!cfg.payload;
}

/** Is the item live: switched on, not disabled, equipped, implanted. PF1's own test. DESIGN.md §16.4 */
export const isLive = (item) => item?.isActive !== false;

/** True when the item is a Complete-mode child placed by this module. */
export function isChild(item) {
  return !!item?.flags?.[MODULE_ID]?.[CHILD_FLAG]?.source;
}

/** True when the item is an immunity left by a passed aura save. DESIGN.md §15.8 */
export function isImmunity(item) {
  return !!item?.flags?.[MODULE_ID]?.[IMMUNITY_FLAG]?.source;
}

/** Merge a partial config onto an item's aura and persist it. */
export async function write(item, partial = {}) {
  if (!(item instanceof Item)) throw new Error(`${MODULE_ID} | configure: target must be an Item.`);
  if (!canEmit(item)) {
    throw new Error(`${MODULE_ID} | configure: auras live on ${EMITTER_TYPES.join(", ")} items.`);
  }
  const cfg = normalize(partial, read(item) ?? DEFAULT_AURA);
  await item.update({ [`flags.${MODULE_ID}.${AURA_FLAG}`]: cfg });
  return cfg;
}

/** Remove all aura config from an item. */
export async function clear(item) {
  if (!(item instanceof Item)) throw new Error(`${MODULE_ID} | clear: target must be an Item.`);
  return item.update({ [`flags.${MODULE_ID}.-=${AURA_FLAG}`]: null });
}
