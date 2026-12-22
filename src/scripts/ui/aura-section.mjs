/**
 * The aura config section on an item's Advanced tab. DESIGN.md §6A, §16.8
 *
 * Two faces. On an ordinary buff, feature or piece of gear it is the editor: radius, who
 * receives it, the buff it hands out, and the handful of switches. On a child placed by this
 * module it is a read-only line naming the source, because editing a copy would only be undone
 * by the next reconcile.
 */

import { AURA_FLAG, CHILD_FLAG, DEFAULT_AURA, IMMUNITY_UNITS, MODULE_ID, RELATIONS, SAVES } from "../constants.mjs";
import { canEmit, isChild, normalize, read } from "../config.mjs";
import { makeCollapsible, setBadge } from "../../common/sheet/collapse.mjs";
import { attachFormulaPreview } from "../../common/sheet/formula-preview.mjs";
import { bindFields } from "../../common/sheet/field-bind.mjs";
import { buildSaveAgainstRow } from "../../common/sheet/save-against.mjs";
import { registerSheetSection } from "../../common/sheet/inject.mjs";

const MARKER = "pfa-aura";
const ICON = "fa-solid fa-circle-dot";

const RELATION_LABELS = {
  ally: "PF1AURAS.Sheet.Relation.ally",
  enemy: "PF1AURAS.Sheet.Relation.enemy",
  neutral: "PF1AURAS.Sheet.Relation.neutral",
};

const SWITCHES = [
  ["linger", "PF1AURAS.Sheet.Linger"],
  ["whileInactive", "PF1AURAS.Sheet.WhileInactive"],
  ["whileUnconscious", "PF1AURAS.Sheet.WhileUnconscious"],
  ["ignoreElevation", "PF1AURAS.Sheet.IgnoreElevation"],
];

const t = (key) => game.i18n.localize(key);
const esc = foundry.utils.escapeHTML;

/** Resolved radius for the header badge, or null when it can't be evaluated. */
function resolvedRadius(item, cfg) {
  if (!cfg.enabled || !cfg.radius) return null;
  const roll = pf1.dice.RollPF.safeRollSync(cfg.radius, item.getRollData(), MODULE_ID);
  return roll.err ? null : roll.total;
}

/**
 * Hands out: the linked buff as a link with a clear button, or a drop target when empty. On
 * anything but a buff an empty field means nothing is shared, so it says so. DESIGN.md §16.8
 */
function payloadMarkup(item, cfg) {
  let body;
  if (cfg.payload) {
    const linked = fromUuidSync(cfg.payload);
    const link = linked
      ? `<a class="${MARKER}-open ${MARKER}-payload-link" data-uuid="${esc(cfg.payload)}">` +
        `<img src="${esc(linked.img ?? "")}" alt=""/> ${esc(linked.name)}</a>`
      : `<span class="${MARKER}-payload-missing">${t("PF1AURAS.Sheet.PayloadMissing")}</span>`;
    body =
      link +
      `<a class="${MARKER}-payload-clear" title="${t("PF1AURAS.Sheet.PayloadClear")}">` +
      `<i class="fa-solid fa-xmark"></i></a>`;
  } else {
    body = `<span class="${MARKER}-payload-empty">${t("PF1AURAS.Sheet.PayloadEmpty")}</span>`;
  }

  const isBuff = item.type === "buff";
  const hint = !isBuff && !cfg.payload ? "PayloadNeeded" : isBuff ? "PayloadHintBuff" : "PayloadHint";
  const warn = hint === "PayloadNeeded" ? ` ${MARKER}-warn` : "";

  return `
    <div class="form-group ${MARKER}-payload-row">
      <label>${t("PF1AURAS.Sheet.Payload")}</label>
      <div class="form-fields ${MARKER}-payload">${body}</div>
    </div>
    <p class="notes${warn}">${t(`PF1AURAS.Sheet.${hint}`)}</p>`;
}

/** One source link on a child's read-only face. */
function sourceLink(uuid) {
  const parent = uuid ? fromUuidSync(uuid) : null;
  if (!parent) return `<span>${t("PF1AURAS.Sheet.SourceGone")}</span>`;
  const label = esc(`${parent.name} – ${parent.actor?.name ?? ""}`.trim());
  return `<a class="${MARKER}-open" data-uuid="${esc(uuid)}">${label}</a>`;
}

/** Read-only face shown on a child buff. A group child lists every member. DESIGN.md §13.6 */
function childMarkup(item) {
  const flag = item.flags?.[MODULE_ID]?.[CHILD_FLAG] ?? {};
  const sources = flag.members ?? [flag.source];

  return `
<div class="${MARKER}">
  <h3 class="form-header ${MARKER}-header">
    <i class="${ICON}"></i> ${t("PF1AURAS.Sheet.Title")}
  </h3>
  <div class="${MARKER}-body">
    <p class="notes">${t("PF1AURAS.Sheet.ChildNote")}</p>
    <div class="form-group">
      <label>${t("PF1AURAS.Sheet.Source")}</label>
      <div class="form-fields ${MARKER}-sources">${sources.map(sourceLink).join("")}</div>
    </div>
  </div>
</div>`;
}

/** Pass-on rows: a name and a formula each, resolved against this buff. DESIGN.md §14 */
function passOnMarkup(cfg) {
  const rows = cfg.data
    .map(
      (row, i) => `
    <div class="form-group ${MARKER}-pass-row" data-index="${i}">
      <div class="form-fields">
        <input type="text" class="${MARKER}-pass-name" value="${esc(row.name)}"
               placeholder="${t("PF1AURAS.Sheet.PassOnName")}"/>
        <input type="text" class="${MARKER}-pass-formula" value="${esc(row.formula)}"
               placeholder="${t("PF1AURAS.Sheet.PassOnFormula")}"/>
        <span class="pfa-preview ${MARKER}-pass-preview"></span>
        <a class="${MARKER}-pass-delete" data-tooltip="${t("PF1AURAS.Sheet.PassOnDelete")}"><i class="fa-solid fa-trash"></i></a>
      </div>
    </div>`
    )
    .join("");

  return `
    <div class="form-group">
      <label>${t("PF1AURAS.Sheet.PassOn")}</label>
      <div class="form-fields">
        <a class="${MARKER}-pass-add" data-tooltip="${t("PF1AURAS.Sheet.PassOnAdd")}"><i class="fa-solid fa-plus"></i></a>
      </div>
    </div>
    ${rows}
    <p class="notes">${t("PF1AURAS.Sheet.PassOnHint")}</p>`;
}

/** Save gate: a save before the copy arrives, and immunity after a passed one. DESIGN.md §15.3 */
function saveMarkup(cfg) {
  const option = (value, label, selected) =>
    `<option value="${value}"${selected ? " selected" : ""}>${esc(label)}</option>`;
  const saves = [option("", t("PF1AURAS.Sheet.SaveNone"), !cfg.save)]
    .concat(SAVES.map((s) => option(s, t(pf1.config.savingThrows[s].label), cfg.save === s)))
    .join("");
  const units = IMMUNITY_UNITS.map((u) => option(u, t(pf1.config.timePeriods[u]), cfg.immunityUnit === u)).join("");

  return `
    <div class="form-group">
      <label>${t("PF1AURAS.Sheet.Save")}</label>
      <div class="form-fields">
        <select data-field="save">${saves}</select>
        <input type="text" class="${MARKER}-gated" data-field="saveDC" value="${esc(cfg.saveDC)}"
               placeholder="${t("PF1AURAS.Sheet.SaveDC")}"/>
        <span class="pfa-preview ${MARKER}-gated ${MARKER}-dc-preview"></span>
      </div>
    </div>
    <div class="${MARKER}-gated ${MARKER}-save-against-host"></div>
    <div class="form-group ${MARKER}-gated">
      <label>${t("PF1AURAS.Sheet.Immunity")}</label>
      <div class="form-fields">
        <input type="text" data-field="immunity" value="${esc(cfg.immunity)}"
               placeholder="${t("PF1AURAS.Sheet.ImmunityNone")}"/>
        <select data-field="immunityUnit">${units}</select>
      </div>
    </div>
    <p class="notes ${MARKER}-gated">${t("PF1AURAS.Sheet.SaveHint")}</p>`;
}

/** Editable face shown on an ordinary buff, feature or piece of gear. */
function editorMarkup(item, cfg) {
  const checked = (on) => (on ? " checked" : "");

  // Input and text on ONE line: a newline between them becomes a leading space in the
  // anonymous flex item core's `label.checkbox` creates, widening the gap unevenly.
  const relations = RELATIONS.map(
    (rel) =>
      `<label class="checkbox"><input type="checkbox" data-field="recipients" value="${rel}"${checked(
        cfg.recipients.includes(rel)
      )}/> ${t(RELATION_LABELS[rel])}</label>`
  ).join("");

  // Include self means something only once a linked buff is handed out. DESIGN.md §16.7
  const switchList = cfg.payload ? [...SWITCHES, ["includeSelf", "PF1AURAS.Sheet.IncludeSelf"]] : SWITCHES;
  const switches = switchList.map(
    ([name, label]) =>
      `<label class="checkbox"><input type="checkbox" data-field="${name}"${checked(
        cfg[name]
      )}/> ${t(label)}</label>`
  ).join("");

  return `
<div class="${MARKER}">
  <h3 class="form-header ${MARKER}-header">
    <i class="${ICON}"></i> ${t("PF1AURAS.Sheet.Title")}
  </h3>
  <div class="${MARKER}-body">
    <div class="form-group">
      <label class="checkbox"><input type="checkbox" data-field="enabled"${checked(cfg.enabled)}/> ${t(
        item.type === "buff" && !cfg.payload ? "PF1AURAS.Sheet.Enabled" : "PF1AURAS.Sheet.EnabledItem"
      )}</label>
    </div>
${payloadMarkup(item, cfg)}

    <div class="form-group">
      <label>${t("PF1AURAS.Sheet.Radius")}</label>
      <div class="form-fields">
        <input type="text" data-field="radius" value="${esc(cfg.radius)}" placeholder="30"
               title="${t("PF1AURAS.Sheet.RadiusHint")}"/>
        <span class="pfa-preview"></span>
      </div>
    </div>

    <div class="form-group">
      <label>${t("PF1AURAS.Sheet.Recipients")}</label>
      <div class="form-fields ${MARKER}-checks">${relations}</div>
    </div>
    <p class="notes">${t("PF1AURAS.Sheet.RecipientsHint")}</p>

    <div class="form-group">
      <label>${t("PF1AURAS.Sheet.Group")}</label>
      <div class="form-fields">
        <input type="text" data-field="group" value="${esc(cfg.group)}"
               placeholder="${t("PF1AURAS.Sheet.GroupPlaceholder")}"/>
      </div>
    </div>
    <p class="notes">${t("PF1AURAS.Sheet.GroupHint")}</p>
${passOnMarkup(cfg)}
${saveMarkup(cfg)}

    <div class="form-group">
      <div class="form-fields ${MARKER}-checks">${switches}</div>
    </div>
    <p class="notes ${MARKER}-lingering">${t("PF1AURAS.Sheet.LingerHint")}</p>
  </div>
</div>`;
}

/** Markup for one sheet: the read-only face on a child, else the editor. */
function render(app) {
  const item = app.document;
  if (isChild(item)) return childMarkup(item);
  return editorMarkup(item, read(item) ?? normalize({}, DEFAULT_AURA));
}

/** Listeners, previews, Save Against and the collapse, on the freshly inserted section. */
function activate(app, section) {
  const item = app.document;

  if (isChild(item)) {
    for (const link of section.querySelectorAll(`.${MARKER}-open`)) {
      link.addEventListener("click", (event) => {
        event.preventDefault();
        fromUuidSync(event.currentTarget.dataset.uuid)?.sheet?.render({ force: true, focus: true });
      });
    }
    makeCollapsible(app, section, { key: "aura", marker: MARKER, configured: false });
    return;
  }

  const stored = read(item);
  const cfg = stored ?? normalize({}, DEFAULT_AURA);

  const radiusInput = section.querySelector('[data-field="radius"]');
  const refreshPreview = attachFormulaPreview(radiusInput, item.getRollData(), {
    target: section.querySelector(".pfa-preview"),
  });

  const dcInput = section.querySelector('[data-field="saveDC"]');
  const refreshDC = attachFormulaPreview(dcInput, item.getRollData(), {
    target: section.querySelector(`.${MARKER}-dc-preview`),
  });

  const badge = () => {
    const current = read(item) ?? cfg;
    const value = resolvedRadius(item, current);
    setBadge(section, value == null ? "" : `${value} ${canvas?.scene?.grid?.units || "ft"}`);
  };

  bindFields(section, {
    doc: item,
    base: `flags.${MODULE_ID}.${AURA_FLAG}`,
    values: cfg,
    fields: {
      enabled: { type: "checkbox", onChange: badge },
      radius: { type: "text", onChange: () => (refreshPreview?.(), badge()) },
      recipients: { type: "set" },
      group: { type: "text" },
      whileInactive: { type: "checkbox" },
      whileUnconscious: { type: "checkbox" },
      ignoreElevation: { type: "checkbox" },
      linger: { type: "checkbox", toggles: `${MARKER}--lingering` },
      includeSelf: { type: "checkbox" },
      save: { type: "text", toggles: `${MARKER}--gated`, onChange: () => refreshDC?.() },
      saveDC: { type: "text", onChange: () => refreshDC?.() },
      immunity: { type: "text" },
      immunityUnit: { type: "text" },
    },
  });

  wirePassOn(item, section);
  wirePayload(item, section);

  // Save Against, when Roll Requests has a save provider (common/sheet/save-against.mjs).
  const againstRow = buildSaveAgainstRow({
    save: cfg.save || "fort",
    tags: cfg.saveTags,
    title: `${t("PF1AURAS.Sheet.SaveAgainst")}: ${item.name}`,
    label: t("PF1AURAS.Sheet.SaveAgainst"),
    onChange: (ids) => item.update({ [`flags.${MODULE_ID}.${AURA_FLAG}.saveTags`]: ids }),
  });
  if (againstRow) section.querySelector(`.${MARKER}-save-against-host`)?.append(againstRow);

  makeCollapsible(app, section, {
    key: "aura",
    marker: MARKER,
    configured: !!stored?.enabled,
    badge: "",
    title: t("PF1AURAS.Sheet.Toggle"),
    niche: true,
  });
  badge();
}

/**
 * Hands out takes a dropped buff from a compendium or the Items directory, never one embedded
 * on an actor: that uuid breaks when the item is copied elsewhere. DESIGN.md §16.2
 */
function wirePayload(item, section) {
  const path = `flags.${MODULE_ID}.${AURA_FLAG}.payload`;
  const row = section.querySelector(`.${MARKER}-payload-row`);
  if (!row) return;

  row.querySelector(`.${MARKER}-payload-link`)?.addEventListener("click", (event) => {
    event.preventDefault();
    fromUuidSync(event.currentTarget.dataset.uuid)?.sheet?.render({ force: true, focus: true });
  });

  row.querySelector(`.${MARKER}-payload-clear`)?.addEventListener("click", (event) => {
    event.preventDefault();
    item.update({ [path]: "", [`flags.${MODULE_ID}.${AURA_FLAG}.includeSelf`]: false });
  });

  row.addEventListener("dragover", (event) => {
    event.preventDefault();
    row.classList.add(`${MARKER}-drop-hover`);
  });
  row.addEventListener("dragleave", () => row.classList.remove(`${MARKER}-drop-hover`));
  row.addEventListener("drop", async (event) => {
    // The sheet's own drop handler would otherwise take the item too.
    event.preventDefault();
    event.stopPropagation();
    row.classList.remove(`${MARKER}-drop-hover`);

    const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
    const dropped = data?.type === "Item" && data.uuid ? await fromUuid(data.uuid) : null;
    if (!(dropped instanceof Item) || dropped.type !== "buff" || dropped.parent) {
      ui.notifications.warn(t("PF1AURAS.Sheet.PayloadWrongType"));
      return;
    }
    if (dropped.uuid === item.uuid) return;
    item.update({ [path]: dropped.uuid });
  });
}

/** Pass-on rows persist as one array; add and delete redraw, edits don't. */
function wirePassOn(item, section) {
  const path = `flags.${MODULE_ID}.${AURA_FLAG}.data`;
  const rows = () =>
    [...section.querySelectorAll(`.${MARKER}-pass-row`)].map((row) => ({
      name: row.querySelector(`.${MARKER}-pass-name`).value.replace(/[^A-Za-z0-9_]/g, ""),
      formula: row.querySelector(`.${MARKER}-pass-formula`).value.trim(),
    }));
  const rollData = item.getRollData();

  for (const row of section.querySelectorAll(`.${MARKER}-pass-row`)) {
    const name = row.querySelector(`.${MARKER}-pass-name`);
    const formula = row.querySelector(`.${MARKER}-pass-formula`);
    const refresh = attachFormulaPreview(formula, rollData, { target: row.querySelector(`.${MARKER}-pass-preview`) });

    for (const input of [name, formula]) {
      input.addEventListener("change", (event) => {
        event.stopPropagation();
        if (input === name) name.value = name.value.replace(/[^A-Za-z0-9_]/g, "");
        refresh?.();
        item.update({ [path]: rows() }, { render: false });
      });
    }

    row.querySelector(`.${MARKER}-pass-delete`)?.addEventListener("click", (event) => {
      event.preventDefault();
      const kept = rows().filter((_, i) => i !== Number(row.dataset.index));
      item.update({ [path]: kept });
    });
  }

  section.querySelector(`.${MARKER}-pass-add`)?.addEventListener("click", (event) => {
    event.preventDefault();
    item.update({ [path]: [...rows(), { name: "", formula: "" }] });
  });
}

/**
 * The section lives at the end of the Advanced part; the kit puts it back whenever that part is
 * rebuilt. A child's read-only face shows on any sheet; the editor only where the user may edit,
 * since a locked editor would only show values the user can't change.
 */
export function registerHooks() {
  registerSheetSection({
    id: `${MODULE_ID}.aura`,
    host: "item",
    part: "advanced",
    when: (app) => canEmit(app.document) && (isChild(app.document) || app.isEditable),
    render,
    activate,
  });
}
