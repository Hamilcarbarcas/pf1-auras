/**
 * Save gates: a recipient entering a gated aura owes a save before the copy arrives. DESIGN.md §15
 *
 * Shape of the work:
 *   - Reconcile (active GM) collects, per gated emitter, everyone in range who holds no copy,
 *     no immunity and no open card, and hands them to `post()`: one card per emitter per flush.
 *   - The card is ours, drawn from its flags on every render. With pf1-roll-requests it carries
 *     a targeted save embed, whose Select Passed / Failed footer picks the tokens.
 *   - The roll decides nothing. The GM selects tokens and presses Apply <buff> (the copy) or,
 *     when the aura grants one, Apply Immune (the immunity buff). Both act on the selected
 *     tokens, card targets or not. A target with neither stays pending.
 *
 * Pending targets are indexed from the chat log on every client, so whichever GM is active
 * knows who has already been asked, across reloads. Deleting a card is asking again.
 */

import { childDataFor, copyNameOf, ownerName } from "./apply-complete.mjs";
import { saveTagLabels } from "../common/sheet/save-against.mjs";
import { GATE_FLAG, IMMUNITY_FLAG, MODULE_ID } from "./constants.mjs";
import * as scheduler from "./scheduler.mjs";

const RR_ID = "pf1-roll-requests";
const SLOT = "pfa-gate";

const t = (key) => game.i18n.localize(key);
const esc = (value) => foundry.utils.escapeHTML(String(value ?? ""));

/** Open cards: emitterUuid -> Map(actorUuid -> messageId). */
const pending = new Map();

/** Messages with an apply mid-write, so a double click can't apply twice. */
const busy = new Set();

const rrAvailable = () =>
  !!game.modules.get(RR_ID)?.active &&
  typeof game.pf1RollRequests?.embed === "function" &&
  typeof game.pf1RollRequests?.renderEmbed === "function" &&
  typeof game.pf1RollRequests?.getEmbed === "function";

const gateOf = (message) => message?.flags?.[MODULE_ID]?.[GATE_FLAG] ?? null;

/** Has this recipient already been asked for this emitter's save, on a card still open? */
export function isPending(emitterUuid, actorUuid) {
  return pending.get(emitterUuid)?.has(actorUuid) ?? false;
}

// ---------------------------------------------------------------------------
// Pending index
// ---------------------------------------------------------------------------

function untrack(messageId) {
  for (const [emitter, map] of pending) {
    for (const [actorUuid, id] of map) if (id === messageId) map.delete(actorUuid);
    if (!map.size) pending.delete(emitter);
  }
}

function track(message) {
  untrack(message.id);
  const gate = gateOf(message);
  if (!gate?.emitter) return;
  for (const target of gate.targets ?? []) {
    if (target.outcome) continue;
    let map = pending.get(gate.emitter);
    if (!map) pending.set(gate.emitter, (map = new Map()));
    map.set(target.actorUuid, message.id);
  }
}

// ---------------------------------------------------------------------------
// Posting
// ---------------------------------------------------------------------------

/** The save DC, resolved against the emitter. Dice are not supported. Null when unusable. */
function resolveDC(formula, rollData) {
  const raw = String(formula ?? "").trim();
  if (!raw) return null;
  const plain = Number(raw);
  if (Number.isFinite(plain)) return Math.floor(plain);
  try {
    const value = Roll.safeEval(Roll.replaceFormulaData(raw, rollData ?? {}, { missing: 0 }));
    if (Number.isFinite(value)) return Math.floor(value);
  } catch (_) {
    // Reported by the caller.
  }
  return null;
}

/** The token standing for an actor on the viewed scene. */
function tokenFor(actor) {
  if (actor.token) return actor.token;
  return canvas.scene?.tokens.find((tok) => tok.actor === actor) ?? null;
}

/**
 * Post one emitter's save for everyone who owes it. Active GM only; called by the reconcile.
 *
 * @param {object} emitter - Emitter record from the sweep: { uuid, item, actor, tokens, cfg }.
 * @param {Actor[]} actors - Recipients owing the save.
 */
export async function post(emitter, actors) {
  if (!game.users.activeGM?.isSelf || !actors.length) return;

  const { cfg, item } = emitter;
  const dc = resolveDC(cfg.saveDC, item.getRollData());
  if (dc === null) {
    ui.notifications.warn(game.i18n.format("PF1AURAS.Gate.NoDC", { name: item.name, dc: cfg.saveDC || "?" }));
  }

  const targets = [];
  for (const actor of actors) {
    const token = tokenFor(actor);
    targets.push({ actorUuid: actor.uuid, tokenUuid: token?.uuid ?? null, tokenId: token?.id ?? null });
  }

  const gate = {
    emitter: emitter.uuid,
    name: item.name,
    buffName: copyNameOf(item),
    // The emitting token's name, so two unlinked tokens of one actor give distinct immunities.
    actorName: ownerName(emitter),
    img: item.img,
    type: cfg.save,
    tags: cfg.saveTags,
    dc,
    immunity: cfg.immunity,
    immunityUnit: cfg.immunityUnit,
    targets,
  };

  const message = await ChatMessage.create({
    content: `<div class="pfa-gate-card"></div>`,
    speaker: ChatMessage.getSpeaker({ actor: emitter.actor, token: emitter.tokens?.[0] }),
    flags: { [MODULE_ID]: { [GATE_FLAG]: gate } },
  });
  if (!message) return;
  track(message);

  if (!rrAvailable() || dc === null) return;
  const targetedActors = [];
  for (const target of targets) {
    const tokenDoc = target.tokenUuid ? fromUuidSync(target.tokenUuid) : null;
    if (!tokenDoc) continue;
    targetedActors.push({
      id: tokenDoc.id,
      tokenUUID: tokenDoc.uuid,
      isHidden: !!tokenDoc.hidden,
      name: tokenDoc.name,
      img: tokenDoc.actor?.img ?? tokenDoc.texture?.src,
    });
  }
  if (!targetedActors.length) return;

  await game.pf1RollRequests.embed(message, {
    slot: SLOT,
    type: "save",
    key: cfg.save,
    dc,
    mode: "targeted",
    name: `${item.name}: ${saveLabel(cfg.save)}`,
    // Save Against: Roll Requests names them on the card and passes them to the roll.
    tags: cfg.saveTags,
    targetedActors,
    showDC: true,
    showResults: true,
    controls: true,
  });
}

// ---------------------------------------------------------------------------
// Resolving
// ---------------------------------------------------------------------------

/** " against Poison, Fear", or "" with no Save Against tags. */
function againstText(gate) {
  const labels = saveTagLabels(gate.type, gate.tags);
  return labels ? ` ${game.i18n.format("PF1AURAS.Gate.Against", { tags: labels })}` : "";
}

function saveLabel(type) {
  return game.i18n.localize(pf1?.config?.savingThrows?.[type] ?? type);
}

/** Human duration: "24 hours". */
function immunityLabel(gate) {
  const value = String(gate.immunity ?? "").trim();
  if (!value) return "";
  const unit = game.i18n.localize(pf1?.config?.timePeriods?.[gate.immunityUnit] ?? gate.immunityUnit);
  return `${value} ${unit}`.toLocaleLowerCase();
}

/**
 * The immunity buff a passed save leaves. Days are written as hours: PF1's buff duration has
 * no day case and would expire a day duration at once, or never. DESIGN.md §15.8
 */
function immunityData(gate) {
  let value = String(gate.immunity ?? "").trim();
  let units = gate.immunityUnit || "hour";
  if (units === "day") {
    const n = Number(value);
    value = Number.isFinite(n) ? String(n * 24) : `(${value}) * 24`;
    units = "hour";
  }
  const name = game.i18n.format("PF1AURAS.Gate.ImmuneName", { name: gate.name, actor: gate.actorName });
  const description = game.i18n.format("PF1AURAS.Gate.ImmuneDescription", { name: gate.name, actor: gate.actorName });
  return {
    name,
    type: "buff",
    img: gate.img,
    system: {
      subType: "temp",
      active: true,
      hideFromToken: true,
      duration: { value, units },
      description: { value: `<p>${esc(description)}</p>` },
    },
    flags: {
      [MODULE_ID]: { [IMMUNITY_FLAG]: { source: gate.emitter } },
      // astora-mod, when present: hidden from players, and deleted once it runs out or is
      // switched off instead of sitting there inactive. Inert without astora-mod.
      "astora-mod": { hiddenBuff: true, buffToggle: { autoDelete: true } },
    },
  };
}

/** Give one recipient its outcome. Returns false when it could not be applied. */
async function applyOne(gate, emitterItem, actor, outcome) {
  if (outcome === "saved") {
    if (!String(gate.immunity ?? "").trim()) return true;
    const immune = actor.items.some(
      (i) => i.system?.active && i.flags?.[MODULE_ID]?.[IMMUNITY_FLAG]?.source === gate.emitter
    );
    if (!immune) await actor.createEmbeddedDocuments("Item", [immunityData(gate)]);
    return true;
  }

  // Failed: the copy, unless one is somehow already there.
  const existing = actor.items.filter((i) => i.flags?.[MODULE_ID]?.child?.source === gate.emitter);
  if (existing.some((i) => i.system?.active)) return true;
  if (!emitterItem) return false;
  const data = await childDataFor(emitterItem);
  if (!data) return false;
  if (existing.length) {
    await actor.deleteEmbeddedDocuments("Item", existing.map((i) => i.id), { render: false, pfaReconcile: true });
  }
  await actor.createEmbeddedDocuments("Item", [data]);
  return true;
}

/** The selected tokens' actors, one each. */
function selectedActors() {
  const seen = new Map();
  for (const token of canvas?.tokens?.controlled ?? []) {
    const actor = token.actor;
    if (actor && !seen.has(actor.uuid)) seen.set(actor.uuid, { actor, tokenUuid: token.document.uuid });
  }
  return [...seen.values()];
}

/**
 * Give every selected token one outcome, and record it on the card for those that are its
 * targets. A selected token that isn't a target gets it too: the GM's call. DESIGN.md §15.7
 *
 * @param {ChatMessage} message
 * @param {"failed"|"saved"} outcome - failed: the copy; saved: the immunity.
 */
async function applyToSelected(message, outcome) {
  if (!game.user.isGM || busy.has(message.id)) return;
  const gate = gateOf(message);
  if (!gate) return;
  const selected = selectedActors();
  if (!selected.length) {
    ui.notifications.warn(t("PF1AURAS.Gate.NoneSelected"));
    return;
  }

  busy.add(message.id);
  try {
    const emitterItem = fromUuidSync(gate.emitter);
    let sourceGone = false;
    const targets = foundry.utils.deepClone(gate.targets);

    for (const { actor, tokenUuid } of selected) {
      try {
        if (!(await applyOne(gate, emitterItem, actor, outcome))) {
          sourceGone = true;
          continue;
        }
      } catch (err) {
        console.error(`${MODULE_ID} | could not apply ${gate.name} to ${actor.name}:`, err);
        continue;
      }
      for (const target of targets) {
        if (target.actorUuid === actor.uuid || (tokenUuid && target.tokenUuid === tokenUuid)) target.outcome = outcome;
      }
    }

    if (sourceGone) ui.notifications.warn(game.i18n.format("PF1AURAS.Gate.SourceGone", { name: gate.name }));

    await message.update({ [`flags.${MODULE_ID}.${GATE_FLAG}.targets`]: targets });
    if (targets.every((target) => target.outcome) && rrAvailable() && game.pf1RollRequests.getEmbed(message, SLOT)) {
      await game.pf1RollRequests.closeEmbed(message, SLOT, { lock: true });
    }
  } finally {
    busy.delete(message.id);
  }
  scheduler.markEmitters();
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------

/** Read the embed only when there is one to read and a DC to judge it by. */
const usesEmbed = (message, gate) =>
  Number.isFinite(gate.dc) && rrAvailable() && !!game.pf1RollRequests.getEmbed(message, SLOT);

function targetRow(target) {
  const actor = fromUuidSync(target.actorUuid);
  const tokenDoc = target.tokenUuid ? fromUuidSync(target.tokenUuid) : null;
  // A hidden token's name stays off the card for players, as Roll Requests does.
  const name = tokenDoc?.hidden && !game.user.isGM ? "???" : (tokenDoc?.name ?? actor?.name ?? "?");
  const outcome = target.outcome ?? "pending";
  const cls = target.outcome ? ` pfa-gate-${target.outcome}` : "";
  const pick = game.user.isGM && tokenDoc ? ` data-pfa-select="${esc(tokenDoc.uuid)}"` : "";
  return `<li class="pfa-gate-target"><span class="pfa-gate-name"${pick}>${esc(name)}</span>
      <span class="pfa-gate-outcome${cls}">${t(`PF1AURAS.Gate.Outcome.${outcome}`)}</span></li>`;
}

/**
 * The GM's buttons: Apply <buff> and, when the aura grants one, Apply Immune. Both act on the
 * selected tokens; Roll Requests' Select Passed / Failed picks them from the rolls.
 * DESIGN.md §15.7
 */
function cardButtons(gate, immune) {
  const buffName = gate.buffName ?? gate.name;
  const button = (action, icon, label, tooltip) =>
    `<button type="button" data-pfa-gate="${action}" data-tooltip="${esc(tooltip)}"><i class="${icon}"></i> <span>${esc(label)}</span></button>`;
  const buff = button(
    "failed",
    "fa-solid fa-circle-plus",
    game.i18n.format("PF1AURAS.Gate.ApplyBuff", { name: buffName }),
    game.i18n.format("PF1AURAS.Gate.ApplyBuffHint", { name: buffName })
  );
  const immunity = immune
    ? button(
        "saved",
        "fa-solid fa-shield",
        t("PF1AURAS.Gate.ApplyImmunity"),
        game.i18n.format("PF1AURAS.Gate.ApplyImmunityHint", { duration: immune })
      )
    : "";
  return `<div class="pfa-gate-buttons">${buff}${immunity}</div>`;
}

async function draw(root, message, gate) {
  const dc = Number.isFinite(gate.dc) ? gate.dc : "?";
  const immune = immunityLabel(gate);
  const outcomeLine = immune
    ? game.i18n.format("PF1AURAS.Gate.LineImmune", { duration: immune })
    : t("PF1AURAS.Gate.LineNoImmunity");

  const embedded = usesEmbed(message, gate);
  // With the embed, its own rows show who rolled what; ours show only what has been applied.
  const rows = gate.targets
    .map((target) => (embedded && !target.outcome ? "" : targetRow(target)))
    .join("");

  root.innerHTML = `
    <header class="pfa-gate-header">
      <img src="${esc(gate.img)}" alt="" />
      <h3>${esc(gate.name)}</h3>
    </header>
    <p class="pfa-gate-line"><strong>${esc(saveLabel(gate.type))} DC ${esc(dc)}${esc(againstText(gate))}.</strong> ${esc(outcomeLine)}</p>
    <div class="pfa-gate-embed"></div>
    ${rows ? `<ul class="pfa-gate-targets">${rows}</ul>` : ""}
    ${game.user.isGM ? cardButtons(gate, immune) : ""}`;

  if (embedded) {
    try {
      await game.pf1RollRequests.renderEmbed(message, { slot: SLOT, into: root.querySelector(".pfa-gate-embed") });
    } catch (err) {
      console.error(`${MODULE_ID} | could not draw the save request on ${gate.name}:`, err);
    }
  }

  for (const button of root.querySelectorAll("[data-pfa-gate]")) {
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      applyToSelected(message, event.currentTarget.dataset.pfaGate);
    });
  }

  // A target's name selects its token (shift adds), as a Roll Requests portrait does.
  for (const name of root.querySelectorAll("[data-pfa-select]")) {
    name.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const token = fromUuidSync(event.currentTarget.dataset.pfaSelect)?.object;
      token?.control({ releaseOthers: !event.shiftKey });
    });
  }
}

// ---------------------------------------------------------------------------

export function registerHooks() {
  Hooks.once("ready", () => {
    for (const message of game.messages) if (gateOf(message)) track(message);
  });

  Hooks.on("createChatMessage", (message) => gateOf(message) && track(message));
  Hooks.on("updateChatMessage", (message) => gateOf(message) && track(message));
  Hooks.on("deleteChatMessage", (message) => {
    const gate = gateOf(message);
    if (!gate) return;
    untrack(message.id);
    // Deleting the card is asking again: whoever it left unresolved owes the save anew.
    if (gate.targets?.some((target) => !target.outcome)) scheduler.markEmitters();
  });

  Hooks.on("renderChatMessageHTML", (message, html) => {
    const gate = gateOf(message);
    if (!gate) return;
    const root = (html instanceof HTMLElement ? html : html?.[0])?.querySelector(".pfa-gate-card");
    if (!root) return;
    draw(root, message, gate).catch((err) => console.error(`${MODULE_ID} | save card failed to draw:`, err));
  });
}
