# Manuals and schedules

Store the manual once with `upload_document`, or index where it is kept with `put_document`. Link it to its model with `link_document`.

Enter each recurring task the manual gives with `put_recommendation`. Every installed unit of that model gets its own schedule at once, so never create those by hand. Link the manual to the recommendation too, with the page as `section`.

- Running time is in seconds. 250 hours is 900000.
- If the manual says "every 250 hours or 12 months", enter both. Whichever comes first applies.
- An `elapsed` calendar rule counts from the last service. `fixedMonthly` and `fixedAnnual` stay on their dates, which suits registrations and inspections.
- "Check daily" and "before each start" are not schedules. Leave them out and tell the owner.
- Enter what the manual says. If the owner does it differently, ask whether to change the recommendation for every unit of the model.

Then read the new schedules with `list_schedules` for each component, and set `meterId` on those with a usage interval using `put_schedule`. Several schedules can share a meter.

Use `put_schedule` with `ownProcedure` for work that no model covers, such as cleaning a space or renewing a registration. Its target can be a component, a system, a location or the vessel.
