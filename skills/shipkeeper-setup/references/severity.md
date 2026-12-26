# Severity and priority

Severity says what could happen if a piece of work is left undone. ShipKeeper leaves it empty until someone decides, and only the owner can. Your part is to make that quick. Do this once the schedules and tasks are in.

| Level | Meaning |
|---|---|
| `critical` | Don't leave the dock until it's fixed. |
| `major` | Fine for a day trip near home. Fix it before a long cruise. |
| `minor` | A nuisance, but it wouldn't change the owner's plans. |
| `cosmetic` | Only affects how it looks. |

Priority says how soon the owner wants the work done: `low`, `normal`, `high` or `urgent`. It is `normal` until someone sets it, so `normal` is rarely a choice that somebody made.

**One is not the other.** A major problem can wait while the boat is laid up, and a cosmetic one can be urgent before a sale. Settle the severity first, then offer to set the priority. Don't ask about both in one question, and never set one from the other without the owner's yes.

ShipKeeper itself does that in one case. An open task from a schedule that is critical or major goes from `normal` to `high` once it has been overdue for more than 30 days, or as many as `raisePriorityAfterDays` says in `get_generation_status`. Each task is raised once, `priorityRaised` says so, and the owner can set it back for good.

## Suggest a severity, and let the owner review it

1. **Schedules first,** because every new task takes its severity from its schedule. `list_schedules` with `severity` set to `none` and `status` to `active`.
2. **Then the open tasks.** `list_outstanding_tasks` with `severity` set to `none`. A task that was open before its schedule got a severity doesn't take it over, so it needs its own. Suggest the one that the schedule has now.
3. **Suggest a level for all of them, each with a short reason.** Think of the work left undone well past its time, not of a day late. Look at this boat: the only bilge pump, or an engine without a spare, can be worse than usual. The same job on two engines gets the same level, unless you can say why not.
4. **Put them in one list, the most serious first.** Each row has the work, what it is for, your suggestion, the reason and a place for the answer. An open task has a row of its own. Schedules that share a consequence share one, such as "Oil and filters on both engines and the generator", and the row says what is in it. If you can make a spreadsheet, do, with your suggestion filled in as the answer, so that the owner only changes what is wrong. Otherwise show the list in the conversation, one level at a time. Put the table of levels above it.
5. **Let the owner review it.** They can change a level, clear it, or take something out of a row. Your suggestion counts as their answer only once they say that they have been through the list. If they would rather talk it through, ask about one row at a time, what could stop the boat or hurt someone first. For example: "Impellers of both engines: I'd say major. A worn one can overheat the engine under way, and near home a tow is close. Do you agree?"
6. **Write only what the owner decided,** and say what they changed from your suggestions. For a schedule, read it with `get_schedule` and send its revision and the `severity` with `put_schedule`. For a task, use `get_task` and `put_task`.

With the toolkit, `gaps --json` names the schedules and tasks that have none. Set `severity` on their entries in `setup.json`, then run `populate`. A schedule that came from a model may have no entry yet: add one under `schedules` with its `component`, its `recommendation` and the `severity`.

Never set a severity without the owner's answer, not even an obvious one. "I don't know" and "skip" leave it empty, which is a fair answer. Note it and don't ask again.

## Then offer to set the priority

Offer this as soon as the severities are in. Open tasks and schedules are two questions with different answers, so ask them one after the other, and say each time which one you mean. An owner who has just settled their tasks can easily take the second question for the first.

**First the open tasks.** The task list starts with the highest priority, so while everything is `normal`, a critical repair is somewhere among the nuisances. Open tasks that somebody entered often have no due date either.

1. **Offer one rule:** `high` for every open task that is critical or major, and the rest as it is. Say how many that changes. The owner may want another rule, such as `urgent` for what is critical.
2. **Name the exceptions with the offer.** If the priority of a critical or major task isn't `normal`, somebody chose it, unless `priorityRaised` in `get_task` says that ShipKeeper raised it. Say which ones, and leave them unless the owner says otherwise. A short row shows the priority unless it is `normal`. Ask whether any of the major work can wait, for example until the next haul-out.
3. **Look at the steps of jobs.** The list places a job by its own priority, not by that of its steps. If a critical step is in a job that stays `normal`, say so, and ask whether to raise the job too.

**Then the schedules.** The priority of a schedule is what each new task from it starts with. It changes no task that exists already.

1. **Say that first,** in those words, before you ask.
2. **Suggest `high` for the critical ones only.** A task from a schedule already says when it is due. A large part of the schedules can be critical or major, and if all of their tasks are `high`, routine work such as a monthly fluid check looks as pressing as a real repair. Say how many schedules each choice changes. Major work isn't forgotten this way: a task that stays overdue rises to `high` by itself.
3. **Name the exceptions here too.** The priority of a schedule is only in `get_schedule`, not in a short row.

**Write each answer after the owner's yes,** with `put_task` or `put_schedule`, or as `priority` in `setup.json`. Then say what is `high` now. With the toolkit, a priority that you leave out stays as it is stored, so write `normal` to take one back. One that ShipKeeper raised counts as `normal` there. Take that back with `put_task` or in the webapp.

The answers are for the work that they were about. ShipKeeper doesn't apply them to what is added later, apart from raising overdue work, so ask again when you add critical or major work. If the owner says no, leave the priorities as they are and don't offer it again.

## Go through what is set already

Do this only when the owner asks for it. List each level in turn, with `severity` set to `critical`, then `major` and so on. Compare each with the table, and also with similar work: the same job on two engines should not have two levels without a reason. Show only those you would change, with the level it has, the one you suggest and why. Change what the owner agrees to.
