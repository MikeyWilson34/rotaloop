# Rotaloop

The language for sharing recurring jobs fairly across a group of people. The first part is what people see in the app. The second part is the engine's own words, which stay in code and must never appear in the UI (a banned-words test checks this).

## In the app

**Group**:
A set of people who share recurring Jobs, with its own Members, schedule and history.
_Avoid_: Team, ministry, organization

**Member**:
A person who belongs to a Group. Every Member can do everything in their Group; there are no Admins for now (ADR 0006).
_Avoid_: Volunteer, user, Admin, Qualified Member

**Stand-in**:
A Member who isn't on the app, added by name by anyone in the Group. They take Turns like anyone else, any Member can answer for them, and they can claim their place later through their own invite link or by picking their name ("Are you one of these?") when they join with the Group's link. If they joined as someone new anyway, any Member can say "This is someone in the group" to give the Stand-in's Turns to them.
_Avoid_: Placeholder, guest, offline member

**Household**:
Members of a Group who take Turns together, like a couple or a family. Belongs to one Group only, and needs at least two people: someone left on their own takes turns on their own again. Its name is its people's first names ("Mikey & Sarah", "Mikey, Sarah & Ben") unless someone renames it ("The Wilsons"). Someone not in a Household takes turns on their own; the app never calls them a household. Made from the Members list: "Make a household" or "Same household as…"; left with "Not in this household" (ADR 0010).
_Avoid_: Family, team, unit, couple, household of one

**Turns go to**:
A Job's setting: **Each household** (a Household shares one Turn, and everyone in it sees it as theirs) or **Each person**. Hidden while the Group has no Households.
_Avoid_: Rotation mode, assignment type

**Job**:
Something the Group needs doing on a repeating schedule, read as a sentence: Greeter, every Sunday, 10:00am. A Job either takes turns or is a Headcount job.
_Avoid_: Responsibility, Event Series, role, duty, task

**Turn**:
One Member doing one Job on one date. Turns rotate fairly through every Member, and nobody gets two in a row when someone else can take it.
_Avoid_: Assignment, shift, slot

**Headcount job**:
A Job with no Turns: before each date every Member is asked "Coming?", and the Group sees how many are coming. It has no Cover.
_Avoid_: Attendance event, RSVP

**Coming?**:
The Yes / No question a Headcount job asks each Member before each date. No answer yet counts as "no reply".
_Avoid_: RSVP, attendance, confirm

**Contributions**:
A Job's option (Edit job → More options, "Hosts ask everyone to bring something"; off by default, only for Jobs that take turns): each date of the Job gets its own contributions, what people should bring. One item is a **contribution**. They belong to the date, so they stay when the Turn is covered or swapped, and whoever covers sees them. Any Member may change them (ADR 0006); the screen is written for the hosts (ADR 0011). The words around items stay plain: "Bring: Salad, Rolls", "Still needed: Ice", "I'll bring it", "Can't bring it".
_Avoid_: Bring list, delegations, assignments, potluck, sign-up, task list

**Hosts**:
Whoever has the Turn of a date of a Job with Contributions: the Household when the Job's Turns go to each household, else the person. Home says "You're hosting" only for these Jobs.
_Avoid_: Owner, organizer

**Contributions reminder**:
Each person's own timing (Me: "When I'm hosting, remind me to ask for contributions", shown only when one of their Groups has a Job with Contributions): 2 weeks, 1 week (the default), 3 days or 1 day before, at their reminder time. When they are hosting and nothing has been asked for yet, they get "You're hosting Family dinner next Sunday. Ask for contributions.", and Home's Needs you shows **"Ask for contributions"** (button "Ask now") until the date has a contribution. One follow-up 3 days before while it is still empty: "Family dinner is in 3 days and nobody's been asked to bring anything yet. Ask for contributions now?" (for timings over 3 days). New hosts after a Cover or Swap who are already inside their timing hear straight away: "You're now hosting Family dinner on Sun, Dec 20. Ask for contributions."
_Avoid_: Deadline, due date

**Contribution** (one item):
One thing to bring ("Salad"), given to a Household, to a person on their own, or to **Anyone** (still needed). Its text is shown as typed. "I'll bring it" takes an open one for your Household (the first tap wins); "Can't bring it" makes it Anyone again. "Start from last time" copies the Job's last contributions onto an empty date, all to Anyone. Home's big card says "4 contributions · 1 still needed" (or "Nothing asked for yet"); Home shows "Bring: Salad, Rolls" for yours and "Still needed: Ice" for open ones in the next 7 days.
_Avoid_: Item (in the UI), task, assignment, chore, dish

**Can't make it**:
A Member saying they can't do one of their Turns. The Group is asked for someone to Cover it.
_Avoid_: Decline, cancel, drop out

**Cover**:
Taking someone's Turn after they can't make it: the first Member to tap "I'll cover" gets it, or the person who can't make it picks who covers. A Cover by a Member is always a Swap.
_Avoid_: Sub, fill in, Coverage Request

**Swap**:
What a Cover costs: the person who couldn't make it takes the coverer's next Turn of that Job, so the coverer gets a break. If that Turn lands on their Dates off, the swap is dropped.
_Avoid_: Make-up Turn, debt, IOU, payback

**Outside cover**:
A Cover by someone who isn't in the Group, recorded by name only. It creates no Swap, since they have no next Turn.
_Avoid_: Guest Cover, external sub

**Needs cover**:
A Turn whose Member can't make it and that nobody has covered yet.
_Avoid_: Open shift, Coverage Request

**Dates off**:
Dates when a Member can't take Turns (mine), or when the whole Group needs nobody (the Group's). Turns route around them: the next person in line takes the date and the absent Member keeps their place. A Household is off only when everyone in it is.
_Avoid_: Time Off, Skip Date, blackout, unavailability

## Engine words (code only)

These stay in code, types and the database. The UI says the word in brackets.

**Event** (a date):
One dated, timed occurrence of a Job on the Group's schedule.

**Responsibility** (Job):
The engine's record of a Job: its name, kind (turns or headcount) and fill order.

**Event Series** (when a Job happens):
The repeating pattern that creates a Job's Events.

**Assignment** (Turn):
One Member filling one seat of one Responsibility at one Event.

**Rotation** (the turns):
The ordered queue of Members for one Responsibility, which decides who is next (ADR 0005).

**Coverage Request** (Needs cover), **Decline** (Can't make it):
The engine's names for a Turn someone can't make and their saying so.

**Make-up Turn** (Swap):
The record that one Member owes another a Turn after a Cover.

**Merge** ("This is someone in the group"):
Handing a Stand-in's future Turns, Covers, Swaps and Dates off to the real Member they turned out to be, after which the Stand-in leaves (`mergeStandIn`, ADR 0008).

**Household lead** (no UI word):
The Household's first active Member in the Group's order. In a Job whose Turns go to each household, the Household's place, Turns, Covers and Swaps are stored under the lead and shared by everyone in it (`turnHolder`, `sharers`; ADR 0010). The app always shows the Household's name.

**Bring list** (Contributions), **bring item** (a contribution), **bring item log** (no UI word):
`public.bring_items` rows keyed to an Event and Responsibility (one date of one Job), with `to_household_id` / `to_member_id` (both null: Anyone). The log (`public.bring_item_log`: given, claimed, givenBack, taken) is what notifications and Activity's bring lines read (ADR 0011); the notify function sets `notified_at` once it has sent a row's pushes. `responsibilities.bring_list` is the Job's Contributions switch, and `profiles.bring_reminder_days` the Contributions reminder. Code keeps the `bringList` / `bring_*` names.

**Guest Cover** (Outside cover), **Placeholder Member** (Stand-in), **Time Off** and **Skip Date** (Dates off: mine and the Group's).

**Admin**:
A Member flag the engine still keeps but nothing in the app uses for now (ADR 0006).

**Hidden settings**:
Qualified Member (everyone does every Job), Rebalance, Primary Responsibility, Coverage Policy (always Pay It Back, shown as a Swap) and Replacement Duty keep their columns and defaults but have no UI.
