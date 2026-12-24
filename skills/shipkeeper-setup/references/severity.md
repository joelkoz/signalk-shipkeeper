# Severity

Severity says what could happen if a piece of work is left undone. ShipKeeper leaves it empty until someone decides, and only the owner can. Your part is to make that quick. Do this once the schedules and tasks are in.

| Level | Meaning |
|---|---|
| `critical` | Don't leave the dock until it's fixed. |
| `major` | Fine for a day trip near home. Fix it before a long cruise. |
| `minor` | A nuisance, but it wouldn't change the owner's plans. |
| `cosmetic` | Only affects how it looks. |

**It is not priority.** Priority is how soon the owner wants the work done. A major problem can wait while the boat is laid up, and a cosmetic one can be urgent before a sale. Never set one from the other, and don't ask about both in one question.

## Go through what has none

1. **Schedules first,** because every new task takes its severity from its schedule. `list_schedules` with `severity` set to `none` and `status` to `active`.
2. **Then the open tasks.** `list_outstanding_tasks` with `severity` set to `none`. A task that was open before its schedule got a severity doesn't take it over, so it needs its own. Suggest the one that the schedule has now.
3. **Sort them into groups** that share a consequence, not one question for each. "Oil and filters on both engines and the generator" is one group. So are "fire extinguishers, life raft and flares", and "washing and waxing". Most boats come down to about ten groups. Keep an item apart if this boat makes it different, such as the only bilge pump or an engine without a spare.
4. **Suggest a level for each group, with your reason,** and say what is in it. Think of the work left undone well past its time, not of a day late. For example: "Impellers of both engines: I'd say major. A worn one can overheat the engine under way, and near home a tow is close. Do you agree?"
5. **Ask about one group at a time,** what could stop the boat or hurt someone first. The owner can also answer for several at once, take something out of a group or skip it.
6. **Write only what the owner answered.** For a schedule, read it with `get_schedule` and send its revision and the `severity` with `put_schedule`. For a task, use `get_task` and `put_task`.

With the toolkit, `gaps --json` names the schedules and tasks that have none. Set `severity` on their entries in `setup.json`, then run `populate`. A schedule that came from a model may have no entry yet: add one under `schedules` with its `component`, its `recommendation` and the `severity`.

Never set a severity without the owner's answer, not even an obvious one. "I don't know" and "skip" leave it empty, which is a fair answer. Note it and don't ask again.

## Go through what is set already

Do this only when the owner asks for it. List each level in turn, with `severity` set to `critical`, then `major` and so on. Compare each with the table, and also with similar work: the same job on two engines should not have two levels without a reason. Show only those you would change, with the level it has, the one you suggest and why. Change what the owner agrees to.
