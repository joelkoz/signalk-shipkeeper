# Manuals and schedules

Store the manual once with `upload_document`, or index where it is kept with `put_document`. Link it to its model with `link_document`. Every unit of the model then shows it. A note document that holds for any unit of the model goes there too. Only what is about one unit alone goes to that unit, as “Documents of one unit” in `equipment.md` says. If it is a scan, or has wiring diagrams or exploded views, follow “Scans and drawings” in `references/papers.md` before you upload it.

Check the manual against the nameplate first. A survey or a parts list can name a model that is no longer aboard.

## Let the owner choose first

A long manual can give dozens of recurring tasks, and each one you enter makes a schedule for every unit of that model. So list them first, with the maker's intervals, and let the owner choose which to keep. For more than about 20, offer one spreadsheet for all the equipment, with a row for each task and columns for keep and for the owner's own interval.

Point out two cases in that list:

- **Several identical units.** Five batteries of one model give five monthly checks. If the owner checks them together, leave that recommendation out and give them one schedule of their own.
- **Hours without a meter.** A task that runs on hours alone never comes due if neither the unit nor a unit it is part of has an hour meter. Ask whether to add a meter, use another unit's or set a calendar interval.

## Enter them

Enter each task the owner keeps with `put_recommendation`. Every installed unit of that model gets its own schedule at once, so never create those by hand. Link the manual to the recommendation too, with the page as `section`.

- Running time is in seconds. 250 hours is 900000.
- If the manual says "every 250 hours or 12 months", enter both. Whichever comes first applies.
- An `elapsed` calendar rule counts from the last service. `fixedMonthly` and `fixedAnnual` stay on their dates, which suits registrations and inspections.
- "Check daily" and "before each start" are not schedules. Leave them out and tell the owner. Break-in work is done once, so it is not a schedule either. If the unit is still that new, enter it with `put_task` and the hours it is due.
- The boatbuilder's manual and the maker's may give the same job with different intervals. Enter it once, and show the owner the difference.
- If the interval depends on something you don't know, such as the type of coolant, ask.
- Enter the manual's interval, unless the owner gave their own in the list. Theirs applies to every unit of the model, so say in the description what the maker recommends. Warn the owner if their interval is longer on safety equipment.

A recommendation applies to every unit of its own model. When a manual gives a task for a part, such as the raw-water pump of an engine, and that part is recorded as its own component, put the recommendation on the part's model and cite the engine manual as its source. A part with no model of its own gets one, for example "Caterpillar 3406E raw water pump". If the part is not recorded on its own, keep the work on the parent's model.

A schedule with a usage interval uses the meter of that kind on its component, or else on the closest unit the component is part of, as soon as one exists. So give each meter the `componentId` it measures. Then read the new schedules with `list_schedules` for each component, and set `meterId` with `put_schedule` only on those still without one, such as schedules for a system or the vessel. Several schedules can share a meter.

Use `put_schedule` with `ownProcedure` for a task that no model covers, such as cleaning a space or renewing a registration. Its target can be a component, a system, a location or the vessel.
