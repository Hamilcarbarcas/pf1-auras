# PF1 Auras

**Manifest URL:** `https://github.com/Hamilcarbarcas/pf1-auras/releases/latest/download/module.json`

## Requirements

- Foundry VTT v14
- PF1e system v12.1

## Contents

- [What it does](#what-it-does)
- [Configuring an aura](#configuring-an-aura)
  - [Options](#options)
  - [How an aura is applied](#how-an-aura-is-applied)
  - [Auras on features and gear](#auras-on-features-and-gear)
  - [Grouping auras](#grouping-auras)
  - [Passing values to the copies](#passing-values-to-the-copies)
  - [Saves and lingering effects](#saves-and-lingering-effects)
  - [Damage auras](#damage-auras)
- [Settings](#settings)
- [Current state](#current-state)

## What it does

Give a buff a radius and it becomes an aura: everyone standing inside it gets the buff,
and loses it when they leave. A feature, weapon, piece of equipment or implant can give off an
aura too, handing out a buff you link to it.

## Configuring an aura

Open a buff, feature, weapon, piece of equipment or implant and go to its **Advanced** tab. The **Aura** section is hidden until you use it:
tick it under **Optional Sections** on the same tab. When configured, the header
shows the resolved radius so you can read it at a glance without expanding.

Tick **Share this buff as an aura** (on anything but a buff, **Give off an aura**), set a
radius, and choose who receives it.

The radius accepts a **formula**, resolved against the emitting actor — so
`10 + @classes.paladin.level` works as well as a plain `30`. When you use one, a `= value`
readout appears beside the field showing what it currently comes to, and hovering that breaks
down each `@variable`. A plain number gets no readout, since it would only repeat itself.

Distances match the scene's own measurement, including its diagonal rule, on square, hex and
gridless scenes alike.

A buff that arrived *from* someone else's aura shows a read-only version of this section
naming its source, with a link to the original.

Everything is also available from the console:

```js
game.pf1Auras.configure(item, { enabled: true, radius: "30", recipients: ["ally"] });
```

`item` is any item that can carry an aura: a document, or its uuid as a string.

### Options

| Option | Default | Meaning |
| --- | --- | --- |
| `enabled` | `false` | Whether the aura emits at all |
| `radius` | `""` | Radius formula, in scene units |
| `recipients` | `["ally"]` | Any of `"ally"`, `"enemy"`, `"neutral"` — or `"all"` |
| `whileInactive` | `false` | Emit even when the item is off: a buff toggled off, a feature disabled, gear unequipped |
| `whileUnconscious` | `false` | Emit even while the emitter is unconscious or dead |
| `ignoreElevation` | `false` | Treat height differences as zero distance |
| `group` | `""` | Merge with this actor's other auras of the same group – see [Grouping auras](#grouping-auras) |
| `data` | `[]` | Pass-on values, `[{ name, formula }]` – see [Passing values to the copies](#passing-values-to-the-copies) |
| `linger` | `false` | Copies stay after leaving range, until their own duration ends – see [Saves and lingering effects](#saves-and-lingering-effects) |
| `save` | `""` | `"fort"`, `"ref"` or `"will"`: a save owed before the copy arrives |
| `saveDC` | `""` | The save's DC, a formula worked out from the emitter |
| `immunity` | `"24"` | How long a passed save protects; blank for no immunity |
| `immunityUnit` | `"hour"` | `"round"`, `"minute"`, `"hour"` or `"day"` |
| `payload` | `""` | Uuid of the buff handed out; required on anything but a buff – see [Auras on features and gear](#auras-on-features-and-gear) |
| `includeSelf` | `false` | The owner gets a copy too; only with `payload` |

Relations are relative to the emitter: **ally** is matching disposition, **enemy** is
opposite, **neutral** is disposition zero. A neutral emitter treats every non-zero
disposition as an enemy. Tokens with the Secret disposition only ever receive auras from
other Secret tokens.

### How an aura is applied

The recipient gets a real copy of the buff on their sheet, named `Bless (Hellenrae)` so its
source is obvious. It carries everything a buff can — changes, context notes, conditions,
script calls, status icons — because it *is* a buff.

Copies are applied once token movement settles rather than mid-step, so walking through an
aura and out the far side costs nothing at all.

Range is measured in 3D, so on a scene with Levels an ally on the floor below is in range when
the distance is. Walls and floors don't stop an aura unless **Auras blocked by walls and
floors** is on (see [Settings](#settings)).

If the emitting buff changes — the bard levels up, the aura improves — the copies are
updated in place rather than removed and remade, so their duration keeps running.

A copy that runs out or is switched off while its holder is still in range is replaced with
a fresh one: the aura is still there.

### Auras on features and gear

An aura doesn't have to sit on a buff. A class feature, racial trait, monster ability, weapon,
piece of equipment or implant can give one off, handing out a buff you link to it. Nothing
extra goes on the owner's sheet.

Drop a buff from a compendium or the Items directory onto **Hands out**. Creatures in range
get a copy of that buff, named for the buff and the owner: `Aura of Courage (Meraxes)`.

- **When it emits:** while PF1 counts the item as active: a feature that isn't disabled, gear
  that is equipped and not broken, an implant that's implanted. **Share while off** makes it
  emit regardless.
- **Formulas** in the linked buff are worked out from the item giving off the aura, so
  `@item` means the feature or weapon, not the buff. `@class` works on a class feature;
  `@item.level` comes out as 0.
- **Include self** appears once a buff is linked: the owner gets a copy too, with no range or
  disposition check. Off by default, since an aura that says "allies" doesn't include its
  owner.
- Editing the linked buff, in its compendium or the Items directory, updates every copy.
- A buff can link one too, and then hands out the linked buff instead of itself.
- If the linked buff can't be found, the aura shares nothing and the field says so.

A magmin's heat, for example: the aura goes on its Heat ability and hands out a Heat buff
carrying the damage over time. The magmin never holds that buff, so it can't burn itself.

A character that still has an aura buff from before its feature gave off the aura emits only
once: the buff stays quiet while one of the character's own items hands out that same buff.

### Grouping auras

A character with several auras – a paladin's Aura of Courage, Resolve, and Righteousness –
would otherwise put several buffs on everyone nearby. Give those auras the same **Group**
(e.g. `Paladin Aura`) and each ally gets **one** buff instead, named `Paladin Aura (Meraxes)`,
holding everything from the members that reach them.

- Each member keeps its own radius and recipients. An ally only reached by some members gets
  just those.
- Changes, context notes, conditions, and script calls are combined, and the description has
  one section per member.
- The **first** member in sheet order supplies the icon and duration. Drag the item you want
  first to the top.
- Gaining a new member, such as Aura of Resolve at 8th level, updates the existing buff
  rather than adding another.
- Group names match ignoring case, and only within one character: two paladins still give
  two buffs.

If two members disagree on a setting that can't be combined (the same roll-bonuses flag with
different values, for example), the odd one out is shared as its own buff, and the console
says which and why.

### Passing values to the copies

A copy's changes are worked out from the emitter's numbers, but anything else on the buff
(a damage over time formula, a save DC, a script) is read on the creature it landed on. When
that needs the emitter's numbers instead, add a **Pass on** value: a name and a formula,
worked out from the emitting creature and carried on every copy.

Read it as `@sourceInfo.<name>` anywhere the buff's own formulas are read. A Flaming Aura
whose save DC is 10 + half the emitter's Hit Dice + its Constitution modifier:

- Pass on: `dc` = `10 + floor(@attributes.hd.total / 2) + @abilities.con.mod`
- The buff's damage over time save DC: `@sourceInfo.dc`

The emitter's own buff reads the same value from itself, so the formula works there too,
and the readout beside each row shows what it comes to. A formula with dice is passed on as
written (with its `@` references filled in) rather than rolled.

The name is the one astora-mod's Buff Delivery uses for its values, so a buff that can arrive
either way needs one formula. If a delivered buff carries a value of the same name, that one
wins. In a group, members passing different values under one name are split apart like any
other disagreement.

Values follow the emitter the way its changes do: when the copies are next brought up to
date (movement, a turn change, an edit to the aura), they carry the current numbers.

### Saves and lingering effects

Some auras don't simply apply while you stand in them. A troglodyte's stench asks for a
Fortitude save the moment you come within 30 feet; fail and you're sickened for 10 rounds,
even if you step away; succeed and that troglodyte's stench can't touch you for 24 hours.
Two options on the aura build this, and each works without the other.

**Stays after leaving.** A copy is no longer removed when its holder leaves range. It ends
by its own duration, or when someone deletes it, so give the buff a duration. It also
outlasts the emitter: the sickened stays when the troglodyte dies.

**Save to resist.** Pick a save and a DC (a formula worked out from the emitter, with a live
readout). A creature entering range no longer gets the copy. Instead, a chat card asks for
the save, one card for everyone who arrives together:

- The GM's two buttons act on the **selected tokens**: **Apply** *buff name* (*Apply Stench*)
  gives the aura's buff, and **Apply Immune** (when the aura grants immunity) gives the
  immunity. Nothing happens on the roll alone, so rerolls and luck can change a result first,
  and you can overrule a result or include someone who isn't on the card.
- **With PF1 Roll Requests**, the card carries a save request with a row per creature. Roll
  All and Roll NPCs work as usual, and **Select Failed** / **Select Passed** pick the tokens
  for the buttons: Select Failed, Apply Stench; Select Passed, Apply Immune.
- **Without it**, the card lists the creatures; click a name to select its token (Shift adds).
- **Immune for** sets how long a passed save protects, 24 hours by default. The immunity is
  a buff on the creature named for the emitting token, *Immune: Stench (Troglodyte 2)*, hidden from the token and gone when
  its time is up. With astora-mod it is also hidden from players and deleted as soon as it
  ends or is switched off. Delete it to make the creature save again. Leave **Immune for**
  blank for no immunity; a creature that passed then stays pending on the card, and isn't
  asked again until the card is deleted.
- **Save Against** (with a module that provides save categories, such as astora-mod) says
  what the save is against: poison, fear, and so on. The card names them, and bonuses
  against them apply to the roll.
- Immunity is to **that creature's** aura only. Two troglodytes are two saves.
- A creature asked once isn't asked again while its card is open. **Deleting the card**
  asks everyone it left pending again.
- When a lingering buff runs out and the creature is still in range, it owes a new save.

A stench, then: radius 30, share with everyone, **Share while off** (so the troglodyte isn't
sickened by its own buff), Fortitude, DC `10 + floor(@attributes.hd.total / 2) +
@abilities.con.mod`, immune for 24 hours, **Stays after leaving**, and the buff itself
carries the Sickened condition and a 10 round duration.

An aura with a save is never merged into a group: each creature saves against it on its
own.

### Damage auras

Damage comes from **PF1 Bleed Effects**' damage over time on the buff the aura shares. Every copy
carries it, so it ticks on whoever holds the copy:

- **Turn start** or **Turn end**: each creature in range, on its own turn.
- **Source's turn start** or **Source's turn end**: everyone in range at once, on the aura
  creature's turn, one roll and one card.
- **Also when it goes live**: once when a creature comes into range. A save-gated aura's
  copy goes live when the card's Apply button gives it.

Each can have a save that halves or negates. Pass the DC on with a **Pass on** value, as in
the Flaming Aura example above.

Entering means ending a move in range: a token that walks through an aura and out the far
side in one move is never in it, so it takes no entry damage and owes no save.

## Settings

| Setting | Default | |
| --- | --- | --- |
| Stop auras below 0 HP | off | Only for worlds without condition automation — see below |
| Auras blocked by walls and floors | off | An aura reaches only creatures with nothing solid in between: a wall or floor that blocks movement stops it |
| Settle delay | 200 ms | Wait after movement stops before applying auras |
| Maximum settle wait | 5000 ms | Apply anyway, for tokens that never stop moving |
| Aura edit delay | 100 ms | How quickly edits to an aura buff reach the copies |

### When auras stop

An aura stops emitting when its owner is **unconscious** or **dead**, read from the actor's
conditions rather than from HP. That handles Diehard correctly — including the player's
choice to keep fighting — along with Ferocity, Last Stand and anything else that keeps a
character up, and it also catches being knocked out at full HP by a sleep spell.

This relies on something in your world setting those conditions; the PF1 system does not do
it on its own. If nothing does, turn on **Stop auras below 0 HP** for a rough equivalent.

Per-aura, `whileUnconscious` overrides all of it.

## Current state

Complete. Auras are configured on the item sheet, and they emit, apply, update and clear.

Inspect what the engine has worked out with:

```js
game.pf1Auras.debug()
```

If a child buff is ever left somewhere it shouldn't be:

```js
await game.pf1Auras.purge()                 // this scene
await game.pf1Auras.purge({ world: true })  // every actor
```

They come straight back on the next flush if the aura still reaches them — that is for
clearing a bad state, not for switching an aura off.
