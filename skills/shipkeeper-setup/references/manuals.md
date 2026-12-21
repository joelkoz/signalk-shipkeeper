# Manuals and schedules

Store the manual once with `upload_document`, or index where it is kept with `put_document`. Link it to its model with `link_document`.

Enter each recurring task the manual gives with `put_recommendation`. Every installed unit of that model gets its own schedule at once, so never create those by hand. Link the manual to the recommendation too, with the page as `section`.

- Running time is in seconds. 250 hours is 900000.
- If the manual says "every 250 hours or 12 months", enter both. Whichever comes first applies.
- An `elapsed` calendar rule counts from the last service. `fixedMonthly` and `fixedAnnual` stay on their dates, which suits registrations and inspections.
- "Check daily" and "before each start" are not schedules. Leave them out and tell the owner.
- Enter what the manual says. If the owner does it differently, ask whether to change the recommendation for every unit of the model.

A recommendation applies to every unit of its own model. When a manual gives a task for a part, such as the raw-water pump of an engine, and that part is recorded as its own component, put the recommendation on the part's model and cite the engine manual as its source. A part with no model of its own gets one, for example "Caterpillar 3406E raw water pump". If the part is not recorded on its own, keep the work on the parent's model.

A schedule with a usage interval uses the meter of that kind on its component, or else on the closest unit the component is part of, as soon as one exists. So give each meter the `componentId` it measures. Then read the new schedules with `list_schedules` for each component, and set `meterId` with `put_schedule` only on those still without one, such as schedules for a system or the vessel. Several schedules can share a meter.

Use `put_schedule` with `ownProcedure` for a task that no model covers, such as cleaning a space or renewing a registration. Its target can be a component, a system, a location or the vessel.
