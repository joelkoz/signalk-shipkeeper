# Past service

Enter one job at a time with `record_service`. An invoice that covers four jobs is four services linked to one document.

For each job:

1. Search `list_service_history` for the job. A quote, an email, an invoice and its revision can all describe the same one. Look a few weeks either side of the date with `includeUndated` on, because services without a date are left out otherwise. A search needs every word you give, so try one or two at a time, and other names for the same part. A search by `componentId` finds only the unit and its parts. The job can also be on the unit it is part of, on a system, on a place or on the whole boat. So search by `systemId` too, which covers a system and all its units, and once by words and dates alone, which covers everything. If the job is there, add what is missing with `correct_service` or `link_document`.
2. Find its schedule with `list_schedules`. Give `definitionId` if the job counts as that scheduled service. Otherwise give `title` and `target`.
3. Give the service date the document states, with `dateQuality`. An invoice date is not a service date unless the owner says so. Yards often date each labor line, and that is the service date. Otherwise look at messages from that time and at the haul-out and launch. If the owner agrees to an estimate, say in the notes what it rests on. If nobody knows, use `unknown`.
4. Give the number that was on the counter, with its own quality. If the meter was changed since, `list_meter_offsets` shows the counters, and `offsetId` picks one.
5. Set the performer to whoever did the work. If only the yard is named, use the yard. The document names whoever sent it, which can be someone else.
6. Enter a cost only if the document gives one for this job. Don't divide an invoice total yourself. Ask.

Quotes, orders and recommendations are not service. "Checked, needs replacing" is an inspection, and the replacement is a task until something shows it was done.

If the result is `reviewRequired`, nothing has been saved yet: the job contradicts outstanding work. Show the owner the `conflict` on the schedule, then call `resolve_schedule_conflict`.

If a job without a schedule is on the wrong unit, system or place, move it with `correct_service` and `target`, also to a retired unit. Its reading stays with the meter it came from, so check that as well, and correct its steps one by one. A job that counts for a schedule can't move. Undo or delete it, and record it for the right schedule.

To fix an entry made twice, use `delete_service_entry`. Remove the steps of a visit before the visit. A follow-up can't be deleted: use `undo_completion`, then `cancel_task`. The entry it follows can't be deleted afterwards either, so check for doubles before you link two repairs.

## One visit, several jobs

An annual service often covers oil, filters, impeller and belts for one price. A service counts for one schedule only, so a single entry would leave the other schedules without history. Decide on the visit and its jobs before you enter any of them, because a finished service can't be made part of a visit later.

- **The invoice names the jobs but gives one price.** Enter the visit first, without a schedule and with the total as its cost. Then enter each job with its own `definitionId`, with the visit as its `parentTaskId` (`partOf` in `setup.json`) and without a cost. Link the invoice to all of them.
- **The invoice doesn't say what was done.** Enter the visit, then ask the owner. A job they are sure of is a step of the visit too. For one they aren't sure of, offer a starting point instead.

If a job took several visits, give each its own date and say in the notes how they belong together.

## A repair that didn't hold

It is still history. Enter it and say in its notes that it failed. Then enter the next attempt as a follow-up: `create_follow_up` on the first, then `complete_task` with the date of the second (`followUpOf` in `setup.json`). Give a repair a `definitionId` only if the scheduled job itself was done. A follow-up can't count for a schedule. If the second attempt was also the scheduled job, record it with its `definitionId` instead, and name the first attempt in its notes.

## Starting points

When a schedule has no history, ask the owner whether it is due now, or what date and reading to count from, and use `set_schedule_baseline`. If they don't know, leave it. Before you propose a date:

- Check that the schedule has an `elapsed` calendar interval. One that runs on hours alone needs a reading instead.
- Search the history of the unit and its parts for later work on the same item. A belt may have been changed since, during a repair of something else.

## Work done without papers

When the documents are in, go through these with the owner, and ask which jobs were done anyway and roughly when:

- **Overdue:** `list_upcoming` with the status `overdue`, or **Due, with no task yet** on the webapp's dashboard.
- **No history or reading:** `list_upcoming` with the status `uncertain`, or **Schedules missing information**.
- **Tasks that exist already,** on a boat that was in use before: `list_outstanding_tasks`. Finish those with `complete_task`.

Enter the others as services. Mark an approximate date as estimated. If the owner doesn't know when, use `unknown`, and leave the reading unknown too unless they know it. For a schedule on fixed dates, give the `fixedDate` that the work covered.

Two more signs of missing work:

- **An order or receipt for a part.** Ask whether it was fitted, when and by whom.
- **A year with far fewer services than its neighbors.** Ask who looked after the boat then.

## Faults and how they were solved

A log of faults, or a long thread about one, is more than a service. Enter each fault as an incident with `put_incident`: when it started, what happened, everything involved, and the cause with how sure anyone is. What was tried and measured goes into notes with `add_incident_note`, under the date it is about. Link the services and open tasks that came from it in `taskIds`. If two entries turned out to have one cause, ask the owner whether they are one incident. Keep the log itself as a document, read only, as the source. If the log is private, keep it in the workspace and cite it under `source`.

With the toolkit, list each fault under `incidents` in `setup.json`:

- Give `involved`, `tasks` and `documents` as keys. `tasks` takes finished services too.
- Make each dated section a note with a key, a title and `notedOn`. Put a long one, or one with tables, in a Markdown file of its own and name it as `file`. Copy its words and numbers as they are.
- Keep the sections of one day in the order of the log. A note that is added between them later is shown after them.
- Give the time of the first symptom as `startedAt` only if the log has it. Otherwise give `startedOn`.
- Use `suspected` for a cause unless the log or the owner says it was confirmed.

## Documents

- Upload the papers that support a record, not everything in the folder.
- Put the date in the title, for example "Yard invoice 101, 2025-04-12". A document has no date of its own.
- Set the document's person (`partyId`, or `party` in `setup.json`) to whoever it is from: the company at the top of an invoice or estimate, or the person that emails are with. Read it from the document itself. Don't copy the performer, because a yard can bill for work that another company did. Leave it out for manuals and most photos, and whenever you aren't sure.
- A Markdown text can be edited later if you upload it with `readOnly` false, or with `"readOnly": false` in `setup.json`. Do that only for notes that the owner keeps up to date, such as an operating guide. Messages, statements and papers from others are evidence, so leave them read only.
- Any other stored file can't be replaced, and neither can a text that is read only. To correct one, upload it as a new document, move the links and remove the old one. In `setup.json`, give it a new key and another title, then delete the old document in the webapp.
