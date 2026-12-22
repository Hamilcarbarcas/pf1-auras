# Changelog

## [Unreleased]

**Needs Foundry v14 and PF1 v12.1.** Copies already on actors are updated once at the first
reconcile after the switch.

### Added

- **Auras blocked by walls and floors** world setting (off by default). When on, an aura reaches
  only creatures with nothing solid in between: a wall that blocks movement, or a floor between
  two Levels, stops it. Opening a door lets it through.

### Changed

- **Auras reach across Levels.** Range is the 3D distance, as before, whatever Level each token
  is on.
- **A change removed from the emitting buff also leaves its copies.** Before, an in-place update
  could leave it behind.
- The aura section on the item sheet stays in place when the Advanced tab redraws.

### Changed

- **Aura save card buttons apply to the selected tokens** (2026-12-15, untested): **Apply**
  *buff name* and **Apply Immune** replace Apply Buff / Apply Immunity, which read the rolls.
  Pair them with Roll Requests' Select Failed / Select Passed. Without Roll Requests, a target's
  name selects its token.
- **Copies and immunities are named for the emitting token**, not its actor, so two unlinked
  tokens of one actor are told apart (*Immune: Stench (Orc 2)*).

Phases 1–2 — the membership engine, and auras applied as real buff items.

### Added

- **Auras on features and gear.** A class feature, racial trait, monster ability, weapon,
  piece of equipment or implant can give off an aura, handing out a buff linked in its new
  **Hands out** field. No more inactive buff added alongside the feature just to be shared.
  It emits while the item is active (not disabled, equipped). **Include self** gives the owner
  a copy too. A character still holding an old aura buff that its own feature now hands out
  emits once.
- **Saves on auras.** An aura can ask for a saving throw when a creature comes into range.
  A failed save gets the buff; a passed save makes the creature immune to that creature's
  aura for a set time (24 hours by default). The GM applies the results with **Apply Buff**
  (everyone who failed) and **Apply Immunity** (everyone who passed) on the save card, or with
  the same buttons per creature without PF1 Roll Requests. **Save Against** names what the
  save is against (poison, fear), so bonuses against it apply. Immunity buffs are hidden from
  players and delete themselves when they end, with astora-mod. Builds stench, frightful presence and the like.
- **Stays after leaving.** An aura's copies can outlast leaving range and end by their own
  duration instead, like a stench's sickened for 10 rounds.
- A copy of an aura now names its source creature as `@sourceInfo.sourceActorUuid`, the
  same as Buff Delivery, so PF1 Bleed Effects can tick damage on the aura creature's turn.
- **Pass-on values.** An aura can pass named values to its copies, each a formula worked out
  from the emitting creature, read on the copy as `@sourceInfo.<name>`. A Flaming Aura's
  save DC can now come from the emitter's Hit Dice and Constitution instead of whoever is
  standing in it.
- **Aura groups.** Buffs on one character that share a **Group** name arrive on each
  recipient as a single buff, so a paladin's three auras put one buff on each ally instead
  of three. Fewer buffs means less lag when allies move in and out of range, and fewer
  token icons.
- **Aura section on the buff sheet** (Advanced tab). Enable the aura, set a radius with a
  live `= value` readout, and choose who receives it. Collapsed until used; the header
  shows the resolved radius while closed.
- A buff received from someone else's aura shows a read-only version of the section naming
  its source, with a link to the original.
- Works on square, hex and gridless scenes, matching each scene's own measurement.
- Auras are applied to recipients as a real buff item, created when they come into range
  and removed when they leave. Application waits until token movement has settled, so
  walking through an aura and out again costs nothing.
- A shared buff tracks its source: if the emitting buff changes (the bard levels up, the
  aura improves), the copies are updated in place rather than left at their original
  values, and the duration clock is not reset.
- `game.pf1Auras.purge()` — remove every buff this module has placed, for clearing a bad
  state.

### Fixed

- Editing an aura buff's module settings, such as a roll-bonuses bonus, now reaches the
  copies other characters hold. Previously only changes, notes, and other system data did.
- **Grouped auras that came with a class (such as a paladin's) now combine into one buff.**
  Each was wrongly treated as conflicting with the others and shared as a separate buff.
  This also covers auras granted through PF1 Enhanced Links, whose link records no longer
  count as a conflict or get copied onto the characters receiving the aura.
- **Adding or changing an entry in a sheet section no longer jumps the sheet back to the top of
  the tab.** Sections from the shared sheet kit now restore the scroll position once they have
  drawn.

- Checkbox labels in the aura section sat slightly off-centre from their boxes.
- Editing an aura buff — changing its level, a formula, its description — now reaches the
  copies immediately. Previously the change waited until something else happened on the
  scene, such as a token moving.

### Removed

- **Include self.** An aura's owner already has the buff, so it only ever added a duplicate.
  To share a buff with allies but not yourself, turn the buff off and tick **Share while
  off**.

### Also added

- Aura config on buff items: radius formula, recipients, share while
  inactive, share while unconscious, application mode, ignore elevation.
- `game.pf1Auras` console API — `configure`, `clear`, `read`, `refresh`, `membership`,
  `emitters`, `distance`, `debug`.
- Two-speed flush scheduler. Fast auras update on a short debounce; full auras wait until
  token movement has actually settled, so walking through an aura and out again costs
  nothing.
- World settings for the three flush timings, plus an HP fallback for worlds without
  condition automation.

### Notes

- An aura stops when its owner is unconscious or dead, read from conditions rather than
  from HP. This handles Diehard — including the player's choice to keep fighting — along
  with Ferocity, Last Stand and anything else that keeps a character up, and it catches
  being knocked out at full HP.

### Changed
- A copy that runs out or is switched off while its holder is still in range is replaced with a fresh one, instead of staying switched off.
- The **Aura** section is hidden on buffs that don't use it. Tick it under **Optional Sections** on the Advanced tab to show it (shared sheet kit 1.8.0).
