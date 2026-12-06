# 01 Prototype: Households and Bring lists

Status: done
Type: prototype

Spec: `.scratch/family-dinner/spec.md` (read it first; it is the source of truth).

Build a clickable prototype that the product owner can tap through on a phone to approve the Households and Bring list design before any app code is written. Their bar: **"not clunky and intuitive."**

## Read first
- `.scratch/family-dinner/spec.md`
- `GLOSSARY.md` (user-facing words vs engine words; engine words never appear in the UI)
- `design/design-system.md`
- `design/prototype/simple.html`: the approved prototype. Reuse its tokens, components, state model and `fillJob` rotation logic.
- `docs/adr/0005-rotation-rules.md`, `0006-members-only.md`, `0007-stand-ins-and-outside-covers.md`
- The real app's current screens (`src/`), so the prototype matches what's shipped today (the Members sheet with Remove / "This is someone in the group", the Home layout, Me). Where `simple.html` and the shipped app differ, follow the shipped app.

## Deliverable
A new file `design/prototype/households.html` (self-contained; start from a copy of `simple.html`). Seed it with a family group:
- "Wilson family dinner", Job "Family dinner", monthly on the 3rd Sunday, 5:00pm, Turns go to: Each household, Bring list on.
- 4 households: you + spouse; your brother + his wife; another couple; one single member. Include at least one Stand-in in a household.
- A past dinner with a bring list (Salad, Rolls, Dessert) so "Start from last time" shows.
- Let the viewer switch who they are (as `simple.html` does), so they can see the host's view and an invited household's view.

Flows that must be clickable:
1. **Making a household** from the Members list ("Same household as…"), including the one-time "Should [Job] take turns by household?" question, and renaming or removing someone from a household.
2. **A household's turn:** both spouses see "You're hosting" on Home; the schedule shows the household name.
3. **Can't make it → another household covers** (Swap between households).
4. **Hosts get the prompt** ("Hand out the bring list", shown as a Needs you item; provide a "time travel" control or a button to simulate the reminder arriving).
5. **Filling the bring list:** text + household chips with "Anyone" first, Enter keeps adding, "Start from last time", tap an item to edit/reassign/delete.
6. **An invited household's view:** the notification, the "Bring: Salad, Rolls" line on Home, "Can't bring it".
7. **Open item:** another member taps "I'll bring it".
8. **Me → Bring list reminder** picker (2 weeks / 1 week (default) / 3 days / 1 day).
9. A group **with no households** looks exactly as today (no "Turns go to" setting visible).

## May edit
Only `design/prototype/households.html` (new). Don't touch `src/`, `supabase/`, or the other prototypes. If you find a gap or contradiction in the spec, choose the simplest option, note it in your report, and keep going. Ask the coordinator only if the choice would change the product meaningfully.

## Acceptance
- Opens directly in a browser (no build step) and works at 390px wide and on desktop, in both light and dark themes.
- Every flow above can be clicked end to end without console errors (check with a browser).
- No engine words in the UI (Assignment, Responsibility, Event, Rotation, etc.; see GLOSSARY).
- At most one main button per screen (simplify principle 1).

## Report back
- The path, and a short walkthrough of how to try each flow.
- Every design decision you made that the spec didn't cover, and any place the spec felt clunky once clicked through, with your suggestion.

## Comments

### Worker report (prototype built, 2026-12-06)

**Path:** `design/prototype/households.html` in the `family-dinner-01-prototype` worktree (not committed). Open it straight in a browser. On a phone (under 760px wide) the demo controls sit behind the **Demo** tab on the right edge.

**How I checked it:** a Playwright script clicked through all 9 flows at 390px (light) and 1280px (dark). There were no console errors, no banned words in the screen text, and no screen had more than one main button. Enter keeps focus in the item field, and so does tapping a chip and then Enter.

#### How to try each flow
Demo panel: **Viewing as** Mikey / Sarah (hosts on Sun Dec 20) / Josh (Josh & Emily) / Carol (on her own). **Time travel**: Wed Dec 9 (start), Sun Dec 13 (1 week before), Thu Dec 17 (3 days before).

1. **Making a household:** Jump to **Start over with no households yet**. In Members, tap Sarah → **Same household as…** → tick Mikey → Save. The one-time question **"Should Family dinner take turns by household?"** comes up (Yes / No). The schedule switches to "Mikey & Sarah". Do the same for Emily → Josh. Tap a household row to **Rename** it ("The Wilsons"), **Add someone**, or tap **Not in this household** next to a person. Removing someone so only one person is left ends the household.
2. **A household's turn:** Reset, then time travel to **Sun 13**. Mikey's Home shows the big card "YOU'RE HOSTING · Family dinner · Sun, Dec 20". Switch to Sarah and she sees the same card. On the group page the Dec 20 row shows both avatars, "Mikey & Sarah", tinted as theirs.
3. **Can't make it → another household covers:** As Mikey, **Can't make it** → "Ask the group for cover". Switch to Josh: a notification, then a Needs you card, "Mikey & Sarah can't make it" → **I'll cover**. The toast and the schedule show the swap: Mikey & Sarah take Josh & Emily's Mar 21 turn. "We'll find someone to cover" lets you pick a household or "Someone else" (Outside cover).
4. **Host prompt:** From Wed 9, time travel to **Sun 13**. The push banner "You're hosting Family dinner next Sunday. Hand out the bring list." appears, and a **Needs you** card "Hand out the bring list" stays until the list has an item. Thu 17 (with an empty list) sends the follow-up instead: "…the bring list is still empty. Hand it out now?" Tapping the banner opens the date with the item field focused.
5. **Filling the bring list:** **Hand out** → **Start from last time** (Salad · Rolls · Dessert) copies them as "Anyone". Tap an item to edit its text, change who brings it, or delete it. Type "Ice", Enter, then type "Drinks", tap the Carol chip, Enter. The field keeps focus and resets to "Anyone" after each item. A line confirms "Carol gets a notification now."
6. **Invited household:** Switch to Josh. The banner reads "Bring Rolls to Family dinner, Sun, Dec 20 (Mikey & Sarah are hosting)". Home → This week shows "Bring: Salad, Rolls · Family dinner · Sun · Mikey & Sarah are hosting". Open it → **Can't bring it**: the item goes back to Anyone and the hosts get a notification (switch to Mikey to see it).
7. **Open item:** Switch to Carol → This week "Bring: Drinks" (pill "2 open") → open → **I'll bring it** on an Anyone item.
8. **Me → Bring list reminder:** chips for 2 weeks / 1 week (default) / 3 days / 1 day before, under the existing "Reminder time" chips. Set 2 weeks, reset, and Mikey gets the prompt already on Wed 9.
9. **No households:** Jump to **Sunday Greeters**. The Members list and schedule look as they do today. Settings → Greeter → More options has no "Turns go to" (only the Bring list switch, which is off).

#### Design decisions the spec didn't cover
- **The member sheet opens for "(you)" as well.** In the shipped app your own row can't be tapped. It can be here, because "Same household as…" applies to you too. Your own sheet has no "Remove from group".
- **"Same household as…" lists households as single rows.** You can tick several people on their own, but only one existing household, which then absorbs them. This avoids a "merge two households?" case.
- **A household of one ends itself.** When "Not in this household" leaves one person, the household is gone (no confirm; easy to redo). When the group's last household goes, "Turns go to" is hidden again.
- **Turn order carries over.** When households are made, a person's place in the saved order becomes their household's place, so Mikey & Sarah still host Dec 20 after grouping. The engine ticket needs to define this, because the first version of this prototype reshuffled every date.
- **The big card says "You're hosting" only for Jobs with Bring list on.** Other household Jobs keep "Your next turn". A household turn also adds "· Mikey & Sarah" to the card's relative-date line.
- **The date view stays a sheet,** as today. The Bring list sits under the host row. Hosts, or anyone when nobody is hosting, see the add field straight away. Other members get a small **"+ Add an item"** link that opens it, so the screen is written for hosts without blocking anyone (ADR 0006).
- **The chip goes back to "Anyone" after each item.** If it stayed on the last household, the next item could silently go to the wrong people. Enter or the **+** button both add.
- **Lines on Home for open items.** People who weren't given anything see "Still needed: Ice · Family dinner · Sun". Without this, open items only show inside the date view and on the schedule row ("4 on the bring list · 1 open"), so nobody would find them. Hosts don't get these lines, because the big card covers it ("4 on the bring list · 1 open").
- **"I'll bring it" doesn't notify the hosts.** It goes to Activity only. It does notify the claimer's own household ("Sarah said your household will bring…").
- **Item text is used as typed in notifications** ("Bring Salad to…", not "salad"), so names like "Grandma's pie" stay correct.
- **The Bring list reminder uses chips, not a ▾ picker.** This matches the shipped Me screen's "Reminder time" chips. It only shows if one of your groups has a Job with Bring list on.
- **Dates off for someone in a household.** The Add dates off sheet adds: "Your household keeps its turns unless everyone in it is away. If that's a problem, tap Can't make it on the date."
- **Wording for a household's Can't make it:** "For Mikey & Sarah. Pick how to get it covered…", "We'll find someone to cover", "We can make it after all".
- **Edit job → More options** holds "Turns go to" (only when the group has households and the Job takes turns), the Bring list switch, then Delete.

#### Clunky spots, with suggestions
1. **The red "Can't make it" button sits under the bring list editor.** When a host opens the date to hand out the list, the main button is the red "Can't make it". Suggestion: when a host has the list open and it's still empty (or opened from the prompt), make the footer a quiet "Done" and move "Can't make it" into More options. Or leave it, since the keyboard covers it while typing.
2. **Household chips wrap to 2–3 lines** with 4 households plus "Anyone" at 390px, which pushes the list down. Suggestion: one horizontally scrolling row of chips, with short names ("Josh & Emily", "Parkers"), or first names only for people on their own.
3. **The first-household question is a modal straight after Save.** It reads fine, but it's a second decision right after the first. The alternative is to default existing Jobs to "Each household" and show an undo toast. The spec says "don't flip silently", so I kept the question.
4. **"Hosting" and "Bring list" are tied together.** The spec calls the turn-holders "hosts" for every bring-list Job. That fits dinner but would read oddly for, say, "Snack rota". Suggestion: keep "You're hosting" only for Bring list Jobs (as built), and accept the wording.
5. **The household sheet's "Not in this household" button** is long beside full names. At 390px, "Mikey Wilson (you)" wraps. An "×" icon with that label as the accessible name would be tighter.
6. **Notifications for item changes:** reassigning an item notifies the new household, but the old household isn't told it was taken off them. Suggestion: a quiet Activity line for them, with no push.
7. **Time travel resets the open sheet.** That only affects the demo, not the design.

### Revision 1 (clunky-spot fixes, 2026-12-06)
The product owner said to go with the suggestions, keeping the design clear and short with as little clutter as possible. Changes:
- **Host's date sheet:** the footer is now a quiet **Done**. **Can't make it** moved under More options, above "Pick someone to do it". Home's big card still has Can't make it.
- **Hosts don't see "I'll bring it"** on open items. They give an item to themselves with a chip, so the list stays clean.
- **Who-brings-it chips are one sideways-scrolling row** (bring list and Edit item), with short labels: the household name, a first name, or "You". The selected chip is scrolled into view, so after each add you can see it's back on "Anyone".
- **Household sheet:** "Not in this household" is now an **×** next to each person, with the full label as its accessible name.
- **Moving an item to another household** now adds a quiet Activity line for the household it was taken from ("You don't need to bring Salad… any more"). No push notification.
- **Less text:** the host's "Hand out what others should bring." line is gone. The household sheet now says "They share one turn and get the same bring list items."
- **Demo:** time travel keeps the open sheet.
- **Unchanged on purpose:** the first-household question (spec: don't flip silently), and "You're hosting" only for Bring list Jobs.

Re-checked with Playwright at 390px (light) and 1280px (dark): all 9 flows, no console errors, no banned words, at most one main button per screen. Focus stays in the item field after Enter and after chip + Enter.
- **Next turn date on its own line** (follow-up from the product owner). On Home's group cards and the "Nothing this week" card, the date now sits on a second line, so a long job name can't push it off the edge. The calm card's second line is "Sun, Dec 20 · Wilson family dinner".
- **Drag a sheet down to close it** (product owner's request). You can drag from the handle or title, or from the content when it's scrolled to the top. A short or slow drag springs back. On a sheet opened from another sheet, it goes back one level, like the ×. Tested with touch at 390px: a long drag closes, a short one springs back, nested sheets go back one level, and the content still scrolls. **The shipped app's sheets don't do this either**, so it needs its own app ticket.
- **Published for phone review** as a private Claude page: https://claude.ai/artifact/1r6itPCLeTGoAMpFvE9r2M (not deployed to rotaloop.expo.app).
- **"Add a household" link** at the bottom of the Members list (the product owner couldn't find how to make a household). It opens "Who lives together? Pick two or more." You can tick people on their own, or one existing household to add them to it. It shows while anyone in the group is still on their own. PR #16, deployed to https://rotaloop.expo.app/prototype/households.html

### Approved (2026-12-06)
The product owner approved the prototype. The build tickets (02–05) follow it. The live copy is https://rotaloop.expo.app/prototype/households.html
