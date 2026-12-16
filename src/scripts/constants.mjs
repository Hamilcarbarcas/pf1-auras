export const MODULE_ID = "pf1-auras";

/** Aura config on an emitting item: flags[MODULE_ID][AURA_FLAG]. See DESIGN.md §9. */
export const AURA_FLAG = "aura";

/** Marker on a Complete-mode child item: flags[MODULE_ID][CHILD_FLAG]. See DESIGN.md §9. */
export const CHILD_FLAG = "child";

/** Immunity left by a passed save: flags[MODULE_ID][IMMUNITY_FLAG]. See DESIGN.md §15.8 */
export const IMMUNITY_FLAG = "immunity";

/** Save card for a gated aura: flags[MODULE_ID][GATE_FLAG] on a ChatMessage. See DESIGN.md §15.7 */
export const GATE_FLAG = "gate";

/** Saves an aura can gate on. Empty string = no save. DESIGN.md §15.3 */
export const SAVES = Object.freeze(["fort", "ref", "will"]);

/** Units an immunity can last in. DESIGN.md §15.8 */
export const IMMUNITY_UNITS = Object.freeze(["round", "minute", "hour", "day"]);

/**
 * Item types that can carry an aura. Anything but a buff has to hand out a linked buff, since
 * only a buff can be copied as one. DESIGN.md §16.4
 */
export const EMITTER_TYPES = Object.freeze(["buff", "feat", "equipment", "weapon", "implant"]);

/** Relations an aura can be shared with, resolved relative to the emitter. DESIGN.md §6A.2 */
export const RELATIONS = Object.freeze(["ally", "enemy", "neutral"]);

export const DEFAULT_AURA = Object.freeze({
  enabled: false,
  radius: "",
  recipients: Object.freeze(["ally"]),
  whileInactive: false,
  whileUnconscious: false,
  ignoreElevation: false,
  group: "",
  data: Object.freeze([]), // pass-on rows [{ name, formula }] -> @sourceInfo.<name>   (§14)
  linger: false, // copy outlasts leaving range                                  (§15)
  save: "", // "" | "fort" | "ref" | "will": owed before the copy arrives        (§15)
  saveDC: "", // formula, resolved against the emitter
  saveTags: Object.freeze([]), // Save Against ids (poison, fear...), via Roll Requests' provider
  immunity: "24", // how long a passed save protects; blank = no immunity
  immunityUnit: "hour",
  payload: "", // buff uuid handed out; "" = the emitting buff itself            (§16)
  includeSelf: false, // the owner gets a copy too; only with a payload
});
