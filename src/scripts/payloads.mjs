/**
 * Buffs handed out by auras on other items, fetched and kept. DESIGN.md §16.6
 *
 * An emitting buff is already in memory on its actor. A handed-out buff usually lives in a
 * compendium, so it has to be fetched before a copy can be built from it. The reconcile is async
 * and GM only, so it awaits `ensure` before building; everything else reads the cache.
 *
 * Foundry's own compendium cache empties after five idle minutes, and an edit made after that
 * arrives on a freshly loaded document. So the cache keeps whatever document the update hook
 * hands over rather than trusting the reference it fetched first.
 */

import { MODULE_ID } from "./constants.mjs";
import * as scheduler from "./scheduler.mjs";

/** uuid -> Item, or null when the uuid did not resolve to a buff. */
const cache = new Map();

/** Emitters already reported for a bad payload, so a flush per move doesn't repeat it. */
const warned = new Set();

/**
 * The handed-out buff for a uuid, if loaded.
 * @param {string} uuid
 * @returns {Item|null|undefined} the buff; null when it is known bad; undefined when not loaded
 */
export const get = (uuid) => cache.get(uuid);

/**
 * Fetch every payload not loaded yet. A uuid that is not a buff, or does not resolve, is cached
 * as null so it isn't fetched again on every flush; an edit or a reload clears it.
 *
 * @param {Iterable<string>} uuids
 */
export async function ensure(uuids) {
  const missing = [...new Set(uuids)].filter((u) => u && !cache.has(u));
  if (!missing.length) return;
  await Promise.all(
    missing.map(async (uuid) => {
      let doc = null;
      try {
        doc = await fromUuid(uuid);
      } catch (err) {
        console.error(`${MODULE_ID} | could not load the buff ${uuid}:`, err);
      }
      cache.set(uuid, doc instanceof Item && doc.type === "buff" && !doc.parent ? doc : null);
    })
  );
}

/** Log once per emitter that its handed-out buff is missing. */
export function reportMissing(emitter) {
  if (warned.has(emitter.uuid)) return;
  warned.add(emitter.uuid);
  console.error(
    `${MODULE_ID} | "${emitter.item.name}" on ${emitter.actor.name} hands out ` +
      `"${emitter.cfg.payload}", which is not a buff in a compendium or the Items directory. Not shared.`
  );
}

/**
 * A payload edited or deleted: replace or drop it and re-share, so the change reaches every copy
 * through the ordinary payload hash.
 */
function onChanged(item, deleted) {
  if (!cache.has(item.uuid)) return;
  if (deleted) cache.delete(item.uuid);
  else cache.set(item.uuid, item.type === "buff" && !item.parent ? item : null);
  warned.clear();
  scheduler.markEmitters();
}

export function registerHooks() {
  Hooks.on("updateItem", (item) => onChanged(item, false));
  Hooks.on("deleteItem", (item) => onChanged(item, true));
  // A uuid cached as bad may have been created since.
  Hooks.on("createItem", (item) => {
    if (cache.get(item.uuid) === null) onChanged(item, true);
  });
}
