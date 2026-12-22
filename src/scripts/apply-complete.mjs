/**
 * Complete mode — the aura as a real buff item on the recipient. DESIGN.md §6.8
 *
 * Runs on the settle gate, so a walk through an aura and out again produces no document
 * operations at all: the reconcile diffs desired membership against the children that are
 * ACTUALLY on the actor right now, and a transient visit never changes that.
 *
 * Reading the real items rather than an in-memory record of what was written is what makes
 * this self-correcting — a reload, a crash, or a hand-deleted child all reconcile on the
 * next flush instead of leaving something stranded.
 */

import { groupKey, read } from "./config.mjs";
import { CHILD_FLAG, IMMUNITY_FLAG, MODULE_ID } from "./constants.mjs";
import * as payloads from "./payloads.mjs";
import * as gate from "./save-gate.mjs";
import * as scheduler from "./scheduler.mjs";
import { resolveInfo } from "./source-info.mjs";

// The id-keyed records of a buff's data, replaced whole on an in-place update.
const RECORDS = ["changes", "contextNotes", "scriptCalls"];

// Writes are async while flushes are not, so a settle during an in-flight reconcile would
// otherwise interleave and double-create.
let running = false;
let rerun = false;

/** Only one client may write. */
const isPrimaryWriter = () => game.users.activeGM?.isSelf ?? false;

// pf1-enhanced-links keeps per-item ledgers of parent ids and source uuids on the
// EMITTER's actor (dedupe.mjs). They differ between items by construction.
const ENHANCED_LINKS = "pf1-enhanced-links";
const LINK_LEDGERS = new Set(["claims", "aliases", "grantSource", "granted"]);

/** FNV-1a, enough to notice a parent's resolved payload changing. */
function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** Existing children on an actor, by child key: emitter uuid, or actor and group. */
function childrenOf(actor) {
  const out = new Map();
  for (const item of actor.items) {
    const source = item.flags?.[MODULE_ID]?.[CHILD_FLAG]?.source;
    if (source) out.set(source, item);
  }
  return out;
}

/**
 * Immunities on an actor: the emitters it is currently immune to, and the expired ones to
 * clear away. DESIGN.md §15.8
 */
function immunitiesOf(actor) {
  const active = new Set();
  const expired = [];
  for (const item of actor.items) {
    const source = item.flags?.[MODULE_ID]?.[IMMUNITY_FLAG]?.source;
    if (!source) continue;
    if (item.system?.active) active.add(source);
    else expired.push(item.id);
  }
  return { active, expired };
}

/** A copy that outlasts leaving range. Read off the copy: its emitter may be gone. DESIGN.md §15.4 */
const lingers = (item) => !!item.flags?.[MODULE_ID]?.[CHILD_FLAG]?.linger;

/**
 * The buff an emitter's copies are made of: the linked buff it hands out, or the emitting buff
 * itself. Null when a linked buff is not loaded or is not a buff. DESIGN.md §16.5
 */
function sourceOf(emitter) {
  if (!emitter.cfg.payload) return emitter.item.type === "buff" ? emitter.item : null;
  return payloads.get(emitter.cfg.payload) ?? null;
}

/**
 * An emitter's buff as plain data, formulas resolved.
 *
 * Formulas are resolved against the EMITTER's roll data, because the change belongs to the
 * emitter's numbers, not the recipient's. The payload hash covers the resolved result, so a
 * parent that later changes (the bard levels up, Inspire Courage improves) is detected and
 * the existing child updated in place rather than left frozen at creation time.
 *
 * For a linked buff that means `@item` is the emitting feature or gear, not the buff.
 * DESIGN.md §16.5
 */
function resolvedCopy(emitter, rollData) {
  const data = sourceOf(emitter).toObject();
  delete data._id;
  if (emitter.cfg.payload) {
    // Compendium bookkeeping: a folder id from the pack, its sort and ownership, and a source
    // stamp that would make Item Sync treat the copy as an item it keeps up to date.
    delete data.folder;
    delete data.sort;
    delete data.ownership;
    delete data._stats;
  }

  // PF1 v12 keeps changes as a record keyed by id.
  for (const change of Object.values(data.system.changes ?? {})) {
    if (change.formula) {
      change.formula = Roll.replaceFormulaData(String(change.formula), rollData, { missing: 0 });
    }
  }
  if (data.system.duration?.value) {
    data.system.duration.value = Roll.replaceFormulaData(
      String(data.system.duration.value),
      rollData,
      { missing: 0 }
    );
  }
  return data;
}

/** Stamp the child-only fields onto built data and hash it. */
function finalize(data, { key, label, members, info, linger }) {
  data.name = label;
  data.system.active = true;
  data.system.subType = "temp";

  // Item links point at items on the EMITTER's actor. Carried across they dangle, so a
  // charge or child link would either do nothing or resolve against the wrong sheet.
  data.system.links = {};

  // The same for enhanced-links' per-item ledgers, which would also make the recipient's
  // enhanced-links treat the child as a supplement it manages.
  const linkFlags = data.flags?.[ENHANCED_LINKS];
  if (linkFlags && typeof linkFlags === "object") {
    for (const k of LINK_LEDGERS) delete linkFlags[k];
    if (!Object.keys(linkFlags).length) delete data.flags[ENHANCED_LINKS];
  }

  // `members`, `info` and `linger` are left out when absent so the hash matches what earlier
  // versions wrote, and the upgrade touches nothing. `linger` is hashed so switching it reaches
  // the copies, which carry it themselves because their emitter may be gone. DESIGN.md §15.4
  const hasInfo = !!info && Object.keys(info).length > 0;
  const payload = hash(
    JSON.stringify({
      name: data.name,
      img: data.img,
      system: data.system,
      ...(members ? { members } : {}),
      ...(hasInfo ? { info } : {}),
      ...(linger ? { linger: true } : {}),
    })
  );

  // The module's flag block is REPLACED, not merged: a child carrying the parent's aura
  // config would emit an aura of its own and the whole thing would cascade.
  data.flags ??= {};
  delete data.flags[MODULE_ID];
  const flagsHash = hash(JSON.stringify(data.flags));
  data.flags[MODULE_ID] = {
    [CHILD_FLAG]: {
      source: key,
      hash: payload,
      flagsHash,
      ...(members ? { members } : {}),
      ...(hasInfo ? { info } : {}),
      ...(linger ? { linger: true } : {}),
    },
  };

  return { data, payload, flagsHash };
}

/**
 * Who an aura is from, as named on its copies and immunities: the emitting TOKEN's name, so two
 * unlinked tokens of one actor ("Orc", "Orc 2", or a randomized name) are told apart. The actor's
 * name when it has no token on the scene. DESIGN.md §15.8
 *
 * @param {{actor: Actor, tokens?: TokenDocument[]}} emitter
 * @returns {string}
 */
export function ownerName(emitter) {
  const token = emitter.tokens?.[0] ?? emitter.actor.token ?? emitter.actor.getActiveTokens?.()[0]?.document;
  return token?.name || emitter.actor.name;
}

/** The child for an ungrouped emitter, keyed by its own uuid. */
function buildSingle(emitter, rollData) {
  // Named for the buff the recipient holds: the linked one, or the emitting buff. DESIGN.md §16.2
  return finalize(resolvedCopy(emitter, rollData), {
    key: emitter.uuid,
    label: `${sourceOf(emitter).name} (${ownerName(emitter)})`,
    info: resolveInfo(emitter.cfg, rollData),
    linger: emitter.cfg.linger,
  });
}

/**
 * The copy an emitter would place, as creation data. For a gated aura's Resolve, which places
 * the copy itself (reconcile never creates one for a gated aura). DESIGN.md §15.7
 *
 * Async because a linked buff may need fetching first. DESIGN.md §16.6
 *
 * @param {Item} item - The emitting item.
 * @returns {Promise<object|null>}
 */
export async function childDataFor(item) {
  const cfg = read(item);
  if (!cfg || !item.actor) return null;
  const emitter = { uuid: item.uuid, item, actor: item.actor, cfg };
  if (cfg.payload) await payloads.ensure([cfg.payload]);
  if (!sourceOf(emitter)) return null;
  return buildSingle(emitter, item.getRollData()).data;
}

/**
 * The name of the buff an emitting item gives out: its linked buff's, or its own. Read once a
 * reconcile has loaded the linked buff; falls back to the item's name. DESIGN.md §15.7
 *
 * @param {Item} item - The emitting item.
 * @returns {string}
 */
export function copyNameOf(item) {
  const cfg = read(item);
  if (!cfg?.payload) return item.name;
  return payloads.get(cfg.payload)?.name ?? item.name;
}

// ---------------------------------------------------------------------------
// Groups. DESIGN.md §13
// ---------------------------------------------------------------------------

// Namespaces that differ on every item by construction; comparing them would make every
// group a conflict. The lead's copy is kept.
const BOOKKEEPING = new Set(["core", "scene-packer", MODULE_ID]);

// The same, for single keys inside a namespace that also holds real flags. PF1 stamps
// `source` with the compendium uuid a supplement was copied from (item-base.mjs:371), and
// `migration` with the system version that last migrated the item.
const BOOKKEEPING_KEYS = { pf1: new Set(["source", "migration"]), [ENHANCED_LINKS]: LINK_LEDGERS };

// Members already reported as split out, so a flush per move doesn't repeat the message.
const warned = new Set();

const bySheetOrder = (a, b) =>
  (a.item.sort ?? 0) - (b.item.sort ?? 0) ||
  a.item.name.localeCompare(b.item.name) ||
  a.item.id.localeCompare(b.item.id);

const comparable = (flags) =>
  Object.fromEntries(
    Object.entries(flags ?? {})
      .filter(([ns]) => !BOOKKEEPING.has(ns))
      .map(([ns, block]) => {
        const skip = BOOKKEEPING_KEYS[ns];
        if (!skip || !block || typeof block !== "object") return [ns, block];
        return [ns, Object.fromEntries(Object.entries(block).filter(([k]) => !skip.has(k)))];
      })
  );

/** Leaf values of a nested object by dotted path. Arrays are leaves. */
function leaves(obj, prefix = "", out = new Map()) {
  for (const [k, v] of Object.entries(obj ?? {})) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) leaves(v, path, out);
    else out.set(path, v);
  }
  return out;
}

/** First path where `incoming` would overwrite a different value in `base`, or null. */
function clash(base, incoming, prefix = "") {
  const have = leaves(base, prefix);
  for (const [path, value] of leaves(incoming, prefix)) {
    if (have.has(path) && JSON.stringify(have.get(path)) !== JSON.stringify(value)) return path;
  }
  return null;
}

/**
 * Copy one member's record (changes, context notes or script calls, keyed by id in PF1 v12) into
 * the group's, re-keying an id another member already used: the same key would replace that
 * member's entry. The new id is derived, not random, so the payload hash stays stable across
 * flushes. Changes and script calls also carry their id as `_id`, kept equal to the key.
 */
function mergeRecord(into, record, salt) {
  for (const [key, entry] of Object.entries(record ?? {})) {
    let id = key;
    let n = 0;
    while (id in into) id = (hash(`${salt}:${key}:${n++}`) + "00000000").slice(0, 8);
    into[id] = id === key || !("_id" in entry) ? entry : { ...entry, _id: id };
  }
}

function reportSplit(member, group, path) {
  if (warned.has(member.uuid)) return;
  warned.add(member.uuid);
  console.error(
    `${MODULE_ID} | "${member.item.name}" on ${member.actor.name} can't join group "${group}": ` +
      `"${path}" differs from another member. Shared as its own buff instead.`
  );
}

/**
 * One child from several emitters on the same actor. The lead (first in sheet order)
 * supplies everything that isn't merged. A member whose flags clash is split out rather
 * than merged over, which would silently lose one member's value. DESIGN.md §13.4
 *
 * @returns {{built: object, split: object[]}}
 */
function buildGroup(key, members, rollDataFor) {
  members.sort(bySheetOrder);
  const lead = members[0];
  const group = lead.cfg.group;

  const data = resolvedCopy(lead, rollDataFor(lead));
  const sys = data.system;
  sys.flags ??= {};

  // Records keyed by id, and Sets (arrays in plain data), as PF1 v12 stores them.
  const changes = {};
  const contextNotes = {};
  const scriptCalls = {};
  const conditions = new Set();
  const booleanFlags = new Set(sys.flags.boolean ?? []);
  const changeFlagSet = new Set(sys.changeFlags ?? []);
  const sections = [];
  const joined = [];
  const split = [];
  let info = {};

  for (const member of members) {
    const part = member === lead ? data : resolvedCopy(member, rollDataFor(member));
    const ps = part.system;
    const partInfo = resolveInfo(member.cfg, rollDataFor(member));

    if (member !== lead) {
      const where =
        clash(comparable(data.flags), comparable(part.flags), "flags") ??
        clash(sys.flags.dictionary, ps.flags?.dictionary, "system.flags.dictionary") ??
        clash(info, partInfo, "sourceInfo");
      if (where) {
        reportSplit(member, group, where);
        split.push(member);
        continue;
      }

      data.flags = foundry.utils.mergeObject(data.flags ?? {}, comparable(part.flags), { inplace: false });
      for (const flag of ps.flags?.boolean ?? []) booleanFlags.add(flag);
      sys.flags.dictionary = { ...sys.flags.dictionary, ...ps.flags?.dictionary };
      for (const flag of ps.changeFlags ?? []) changeFlagSet.add(flag);
    }

    info = { ...info, ...partInfo };
    mergeRecord(changes, ps.changes, member.uuid);
    mergeRecord(scriptCalls, ps.scriptCalls, member.uuid);
    mergeRecord(contextNotes, ps.contextNotes, member.uuid);
    for (const c of ps.conditions ?? []) conditions.add(c);
    sections.push(`<h3>${foundry.utils.escapeHTML(sourceOf(member).name)}</h3>${ps.description?.value ?? ""}`);
    joined.push(member.uuid);
  }

  sys.changes = changes;
  sys.contextNotes = contextNotes;
  sys.scriptCalls = scriptCalls;
  sys.conditions = [...conditions];
  if (booleanFlags.size) sys.flags.boolean = [...booleanFlags];
  if (changeFlagSet.size) sys.changeFlags = [...changeFlagSet];
  sys.description = { ...sys.description, value: sections.join("") };

  const built = finalize(data, {
    key,
    label: `${group} (${ownerName(lead)})`,
    members: joined,
    info,
    linger: lead.cfg.linger,
  });
  return { built, split };
}

/**
 * Every child one recipient should hold, by child key. An ungrouped emitter keys by its own
 * uuid; a group keys by actor and group, and keeps that key even with one member in range so
 * a second member arriving is an update, not a delete and create. DESIGN.md §13.3
 */
function desiredChildren(desired, emitters, rollDataFor) {
  const out = new Map();
  const groups = new Map();

  for (const uuid of desired) {
    const emitter = emitters.get(uuid);
    if (!emitter) continue;

    const g = groupKey(emitter.cfg);
    if (!g) {
      out.set(uuid, buildSingle(emitter, rollDataFor(emitter)));
      continue;
    }

    const key = `${emitter.actor.uuid}::${g}`;
    let members = groups.get(key);
    if (!members) groups.set(key, (members = []));
    members.push(emitter);
  }

  for (const [key, members] of groups) {
    const { built, split } = buildGroup(key, members, rollDataFor);
    out.set(key, built);
    for (const member of split) out.set(member.uuid, buildSingle(member, rollDataFor(member)));
  }

  return out;
}

/** Every actor worth reconciling: current recipients, everyone on the scene, and the departed. */
function reconcileTargets(membershipMap) {
  const targets = new Map();

  for (const [actorUuid, desired] of membershipMap) {
    const actor = fromUuidSync(actorUuid);
    if (actor) targets.set(actorUuid, { actor, desired });
  }

  // On-scene actors with no membership may still be carrying children to clear.
  for (const token of canvas.scene?.tokens ?? []) {
    const actor = token.actor;
    if (actor && !targets.has(actor.uuid)) targets.set(actor.uuid, { actor, desired: new Set() });
  }

  for (const actorUuid of scheduler.takeDeparted()) {
    const actor = fromUuidSync(actorUuid);
    if (actor && !targets.has(actorUuid)) targets.set(actorUuid, { actor, desired: new Set() });
  }

  return targets;
}

/**
 * The sweep's emitters with every linked buff loaded, less those whose buff could not be found.
 * Their copies then fall out as if out of range. A new map: the sweep's is shared. DESIGN.md §16.6
 */
async function usableEmitters(emitters) {
  await payloads.ensure([...emitters.values()].map((e) => e.cfg.payload).filter(Boolean));
  const out = new Map();
  for (const [uuid, emitter] of emitters) {
    if (sourceOf(emitter)) out.set(uuid, emitter);
    else payloads.reportMissing(emitter);
  }
  return out;
}

async function reconcile(membershipMap, sweepEmitters) {
  if (!isPrimaryWriter()) return;
  const emitters = await usableEmitters(sweepEmitters);

  const rollData = new Map();
  const rollDataFor = (emitter) => {
    let rd = rollData.get(emitter.uuid);
    if (!rd) rollData.set(emitter.uuid, (rd = emitter.item.getRollData()));
    return rd;
  };
  const plan = [];
  /** Saves owed, per gated emitter: emitterUuid -> { emitter, actors: Actor[] }. DESIGN.md §15.5 */
  const owed = new Map();

  for (const { actor, desired } of reconcileTargets(membershipMap).values()) {
    const existing = childrenOf(actor);
    const immunities = immunitiesOf(actor);
    if (!existing.size && !desired.size && !immunities.expired.length) continue;

    const creates = [];
    const updates = [];
    const deletes = [...immunities.expired];

    // A gated emitter is wanted only once this recipient holds an active copy from it, which
    // only Resolve places. Otherwise the recipient owes a save, unless immune or already asked.
    const admitted = new Set();
    for (const uuid of desired) {
      const emitter = emitters.get(uuid);
      if (!emitter?.cfg.save) {
        admitted.add(uuid);
        continue;
      }
      if (existing.get(uuid)?.system?.active) {
        admitted.add(uuid);
        continue;
      }
      if (immunities.active.has(uuid) || gate.isPending(uuid, actor.uuid)) continue;
      let entry = owed.get(uuid);
      if (!entry) owed.set(uuid, (entry = { emitter, actors: [] }));
      entry.actors.push(actor);
    }

    const wanted = desiredChildren(admitted, emitters, rollDataFor);

    for (const [key, { data, payload, flagsHash }] of wanted) {
      const current = existing.get(key);
      const stored = current?.flags[MODULE_ID][CHILD_FLAG];

      if (!current) {
        creates.push(data);
      } else if (!current.system?.active) {
        // Expired, or switched off by hand. A copy in range is the aura's, not the
        // recipient's to keep off, and a fresh one restarts its duration. DESIGN.md §15.4
        deletes.push(current.id);
        creates.push(data);
      } else if (stored.flagsHash !== undefined && stored.flagsHash !== flagsHash) {
        // An update merges flags and can't drop a key a departed member brought, so a flags
        // change replaces the child. A child from before flagsHash existed counts as a
        // match and picks the hash up on its next update. DESIGN.md §13.5
        deletes.push(current.id);
        creates.push(data);
      } else if (stored.hash !== payload) {
        // Update in place rather than replace, so the duration clock and the underlying
        // Active Effect survive the parent changing.
        // The update merges, so a pass-on value no longer given is removed explicitly.
        const child = foundry.utils.deepClone(data.flags[MODULE_ID][CHILD_FLAG]);
        for (const name of Object.keys(stored.info ?? {})) {
          if (!(name in (child.info ?? {}))) (child.info ??= {})[name] = _del;
        }
        if (stored.linger && !child.linger) child.linger = _del;
        // Records merge by key too, so a change, note or script call the parent no longer has
        // would stay on the copy. Replacing the three records whole drops it.
        const system = { ...data.system };
        for (const field of RECORDS) if (field in system) system[field] = _replace(system[field]);
        updates.push({
          _id: current.id,
          name: data.name,
          img: data.img,
          system,
          [`flags.${MODULE_ID}.${CHILD_FLAG}`]: child,
        });
      }
    }

    // Out of range, or the emitter gone. A lingering copy stays until its own duration ends;
    // once it has, it is cleared like any other. DESIGN.md §15.4
    for (const [key, item] of existing) {
      if (wanted.has(key)) continue;
      if (lingers(item) && item.system?.active) continue;
      deletes.push(item.id);
    }

    if (creates.length || updates.length || deletes.length) {
      plan.push({ actor, creates, updates, deletes });
    }
  }

  // One call per operation per actor, and only the last one re-renders the sheet.
  for (const { actor, creates, updates, deletes } of plan) {
    try {
      if (deletes.length) {
        // Marked so the item triggers know this was the reconcile, not an expiry. DESIGN.md §15.9
        await actor.deleteEmbeddedDocuments("Item", deletes, {
          render: !creates.length && !updates.length,
          pfaReconcile: true,
        });
      }
      if (updates.length) {
        await actor.updateEmbeddedDocuments("Item", updates, { render: !creates.length });
      }
      if (creates.length) {
        await actor.createEmbeddedDocuments("Item", creates);
      }
    } catch (err) {
      console.error(`${MODULE_ID} | could not reconcile auras on ${actor.name}:`, err);
    }
  }

  // After the writes, so a card never names someone whose copy is still being placed.
  for (const { emitter, actors } of owed.values()) {
    try {
      await gate.post(emitter, actors);
    } catch (err) {
      console.error(`${MODULE_ID} | could not post the save for ${emitter.item.name}:`, err);
    }
  }
}

/** Lane applier. Serialised against itself; a flush arriving mid-write re-runs after. */
export function apply(membershipMap, emitters) {
  if (running) {
    rerun = true;
    return;
  }
  running = true;

  reconcile(membershipMap, emitters)
    .catch((err) => console.error(`${MODULE_ID} | complete-lane reconcile failed:`, err))
    .finally(() => {
      running = false;
      if (rerun) {
        rerun = false;
        // State moved while writing; recompute rather than replay a stale membership.
        // Children are excluded from the item triggers, so this cannot feed itself.
        scheduler.flushNow("rerun");
      }
    });
}

/**
 * Delete every child item this module has placed, anywhere in the world.
 * Exposed on the API for cleaning up after a mode change or a bad state.
 */
export async function purge({ world = false } = {}) {
  if (!isPrimaryWriter()) throw new Error(`${MODULE_ID} | purge requires the active GM.`);

  const actors = new Set();
  for (const token of canvas.scene?.tokens ?? []) if (token.actor) actors.add(token.actor);
  if (world) for (const actor of game.actors) actors.add(actor);

  let removed = 0;
  for (const actor of actors) {
    const ids = [...childrenOf(actor).values()].map((i) => i.id);
    if (!ids.length) continue;
    await actor.deleteEmbeddedDocuments("Item", ids);
    removed += ids.length;
  }
  return removed;
}
