# Past service

Enter one job at a time with `record_service`. An invoice that covers four jobs is four services linked to one document.

For each job:

1. Search `list_service_history` for the component and dates. If the job is there, add what is missing with `correct_service` or `link_document`.
2. Find its schedule with `list_schedules`. Give `definitionId` if the job counts as that scheduled service. Otherwise give `title` and `target`.
3. Give the service date the document states, with `dateQuality`. An invoice date is not a service date unless the owner says so. If nobody knows, use `unknown`.
4. Give the number that was on the counter, with its own quality. If the meter was changed since, `list_meter_offsets` shows the counters, and `offsetId` picks one.
5. Set the performer to whoever did the work. If only the yard is named, use the yard.
6. Enter a cost only if the document gives one for this job. Don't divide an invoice total yourself. Ask.

Quotes, orders and recommendations are not service.

If the result is `reviewRequired`, nothing has been saved yet: the job contradicts outstanding work. Show the owner the `conflict` on the schedule, then call `resolve_schedule_conflict`.

When a schedule has no history, ask the owner whether it is due now, or what date and reading to count from, and use `set_schedule_baseline`. If they don't know, leave it.

To fix an entry made twice, use `delete_service_entry`.
