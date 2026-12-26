# Services in which nothing was done

A fault that was only reported can have been entered as a finished service. Decide with the table in `incidents.md` what each should be, and show the owner the list. Change nothing without a yes for that entry.

**Copy before you take anything away.** Deleting and undoing both lose data for good. Read the entry with `get_task` and write down in the notes file: its description and both kinds of notes, the date, who reported it, the reading, the cost, what it is for, its `documentIds`, and the incidents that list it (`list_incidents` with `taskId`).

## Which way

- **Someone was paid to come for this problem.** Keep the service, unless it counted for a schedule (see below), and add the incident. If the title names work that wasn't done, change it with `put_task`.
- **Other entries refer to it,** as a follow-up or as steps. Then it can't be deleted. Never undo a real repair to get there. Give it a title that says what it was, such as “Leak reported, no work done”, and link it and the repair to the incident.
- **It was entered as past service** (`backfilled` is true).
  1. Enter the incident or the task with all that you copied. If there is an incident for this fault already, add a note to that one. Link the later repairs, and link it to the incidents that listed the old entry.
  2. Read it back and compare it with your copy.
  3. Ask to delete the old one, and say that this can't be undone. Then use `delete_service_entry`.
- **It began as an open task.** `undo_completion` makes it that task again, so don't enter a second one. It drops everything that was entered when the task was finished, and the documents linked then or later. Put the texts into the `notes` of the task with `put_task`, and link the documents again. Add an incident if the cause isn't known.

## If it counted for a schedule

A service can't be taken off its schedule, and the schedule brings the open task for its own work, so don't enter that with `put_task`.

1. If someone was paid to come, enter the visit again without the schedule.
2. Tell the owner from which earlier service the schedule will count, and when it is due then. If there is none, ask whether it is due now or what to count from, and set that with `set_schedule_baseline` after step 3.
3. Ask, then delete the entry, or undo it if it began as a task. The undo cancels the next task of the schedule if that is open already, so read that one first and keep its notes.
4. If the schedule had an open task, it can now have a conflict. Show it to the owner and settle it with `resolve_schedule_conflict`: `reschedule` if there is an earlier service. Without one, `cancelObsolete`, and only then the starting point.
5. Call `create_next_occurrence` with the old text as `notes`. If it answers `created: false`, the task was there and the notes were not used. Add them to that task with `put_task`, after what it says already. Link the documents to it.

## With the toolkit

Give the new entry a new key in `setup.json`, and take the old one out of `services`. Then delete the old record in the sandbox's webapp, and aboard too if it is there already. The open task of a schedule is made in the webapp, and not under `tasks`.
