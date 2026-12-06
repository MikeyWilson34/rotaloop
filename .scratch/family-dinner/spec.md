# Households and Bring lists

Status: ready-for-agent (prototype stage)

## Why

From the product owner (2026-12-06): a family Group has dinner on the 3rd Sunday of every month. Families take turns hosting, and a married couple shares one turn. The hosting family also hands out side dishes to the other families ("you bring salad and rolls, you bring dessert"), and that list is different every time.

Rotaloop already does "3rd Sunday" (monthly, `weekOfMonth = 3`). Two things are missing:

1. **Households:** a turn that belongs to a household (a couple or family), not one person.
2. **Bring list:** one-off items the hosts hand out for one date.

The product owner's bar: **"as long as you are able to make it not clunky and intuitive."** Nothing here should add a step for groups that don't use it. A group without households, and a Job without a bring list, should look exactly as they do today.

Headcount ("Coming?") is **out of scope** for this feature, even though dinners would use it later.

## Words (user-facing)

- **Household**: Members of a Group who take Turns together, like a couple or a family. Belongs to one Group only. Someone not in a household is effectively a household of one; the app never calls them that.
- **Bring list**: the list of items the hosts of one date hand out.
- **Item**: one line on a Bring list ("Salad"), given to a household or left open.
- Buttons: "I'll bring it" (claim an open item), "Can't bring it" (give an item back).
- Avoid: family, team, unit, couple (in the UI); potluck, sign-up, task, assignment, chore.

## Households

### Setting them up (must feel effortless)
- Households live in the Group's **Members** list. No separate settings screen and no setup wizard.
- **The way in must be visible.** Product owner, trying the prototype: "I don't see how to add households." Under the Members list, next to "Add a stand-in", put a link: "Live together? **Make a household**". It opens a picker ("Who shares a turn?" → tick 2+ people → Save). In a Job's More options, while the Group has no households, put a one-line hint in place of "Turns go to": "Couples or families share a turn? **Make a household**", which opens the same picker.
- As a shortcut, tapping a member opens their sheet (this already exists for Remove / "This is someone in the group"). Add **"Same household as…"** to it, which lets you pick one or more other members. That's the whole flow.
- The Members list then shows a household as one row of grouped names, e.g. **"Mikey & Sarah"** (three or more: "Mikey, Sarah & Ben"). The name is generated automatically. A rename such as "The Wilsons" is optional and sits behind the household's sheet, never a required field.
- The household sheet offers "Rename" and, per person, "Not in this household".
- Stand-ins can be in households, e.g. a grandparent or a kid who isn't on the app.
- A household belongs to one Group. The same people can be grouped differently in another Group.

### Which Jobs go to households
- **Per Job**, as a setting: "Turns go to: **Each household** / **Each person**".
- If the Group has **no households**, the setting is hidden entirely, so nothing changes for groups that don't use households.
- Once the Group has households, **new Jobs default to "Each household"**. When the first household is made in a Group that already has Jobs, ask once: "Should [Family dinner] take turns by household?" with a Yes/No for each existing Job (or one question if there's a single Job). Don't flip existing Jobs silently.
- The setting sits under the Job's "More options", not on the main sentence row.

### How household turns behave
- The rotation goes through households (and anyone not in a household, as their own entry), in the same fair order as today (ADR 0005 rules apply between households).
- On a household's turn, **every member of the household** sees it as their own turn: Home card "You're hosting · Family dinner · Sun Jan 17", the highlight on the group schedule, and notifications. The schedule shows the household name ("Mikey & Sarah").
- **Can't make it:** any member of the household can say it for the household. Cover and Swap work between households exactly as they do between people today. An Outside cover still works.
- **Dates off:** a household is off only if **everyone** in it has that date off. One spouse being away does not move the family's turn; if that's a problem, they tap "Can't make it".
- **No double booking (ADR 0005 rule 3):** a household is busy on a day only if every member has another seat that day. *(Engine detail; confirm in the engine ticket.)*
- **Membership changes:** if someone leaves the Group or the household, the household keeps its place with whoever is left. When the last member leaves, the household's future turns go to the next in line, like removing a member today.

## Bring list

### Where it lives
- A Job option under "More options": **"Bring list"** (on/off, off by default). The prompts below only go out for Jobs where it's on.
- Each date of that Job then has a **Bring list** section on its date view, under who's hosting.

### Filling it in (must take seconds)
- **Add item:** one text field ("Salad") plus a row of household chips under it, with **"Anyone"** as the first chip. Type → tap a chip → Enter adds it and keeps the keyboard open for the next one. No separate save step.
- **When the list is empty and an earlier date had one:** show **"Start from last time"** with a preview ("Salad · Rolls · Dessert"). One tap copies the items with no one assigned yet, so the hosts can reassign or delete in place.
- **Tap an item** to edit its text, change who brings it, or delete it.
- **Who can edit:** any Member (ADR 0006), but the screen is written for the hosts ("Hand out what others should bring").
- Items are given to **households** (or "Anyone"), never to one person. Someone not in a household is their own household here.
- Hosts can give items to themselves; nothing stops it.

### What others see and do
- When an item is given to a household, **everyone in it is notified right away**: "Bring salad to Family dinner, Sun Jan 17 (Mikey & Sarah are hosting)".
- Their Home shows it in the next-7-days area as a small line: "Bring: Salad, Rolls · Family dinner · Sun".
- **"Can't bring it"** makes the item "Anyone" again and notifies the hosts. There's no Swap and no cover flow for items.
- **Open ("Anyone") items** show "I'll bring it" to everyone in the Group; the first tap takes it.
- Everyone in the Group can see the whole bring list on the date view.

### Prompting the hosts
Product owner (2026-12-06): "Sunday week before. Ideally each user can set their own reminder settings for when they want it, but default to a week before."

- **Default: 7 days before the date** (for a Sunday dinner, the Sunday before), at the host's reminder time: "You're hosting Family dinner next Sunday. Hand out the bring list." This also shows as a "Needs you" item on Home until the list has at least one item.
- **Each person sets their own timing** in **Me**, next to their existing reminder time: "Bring list reminder: **1 week before** ▾" with the choices 2 weeks / 1 week / 3 days / 1 day before. This is one setting per person that applies to all their groups, not one per Job or per Group. Each host in a household is prompted on their own schedule.
- **Follow-up reminder**: one more nudge 3 days before the date, only if the list is still empty and the person's own timing wasn't already 3 days or less.
- If a household becomes the hosts later than someone's chosen timing (Cover or Swap), prompt them straight away.
- If the hosts change, the bring list stays with the date and the new hosts see it.

## Out of scope / later
- Headcount on the same date.
- Spreading items fairly over time ("the Smiths always do dessert").
- Items assigned to one person inside a household.
- Items that repeat on a schedule (those should be Jobs).

## Plan

1. **Prototype** (ticket 01): clickable, in `design/prototype/`, for the product owner's approval. No app code.
2. After approval: ADRs (Households, Bring list), glossary, then build tickets (02–05).
