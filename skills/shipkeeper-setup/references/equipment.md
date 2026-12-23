# Equipment

Create records in this order, because each needs the ones before it: systems and locations, models, components, meters. Give each meter the `componentId` of the equipment it measures. Every meter has one. Put distance run on the hull or on the log that measures it. A component has one meter of each kind at most, for example one for hours and one for volume.

Show the owner the systems and locations before you enter equipment. They are easy to rearrange while they are only a list.

- **Systems** group equipment by what it does, and can be nested. A unit can be in several.
- **Locations** are places aboard, and can be nested. A unit is in one. Use the most specific place you are sure of.
- **Models** are manufacturer and model number. If two variants have different service needs, make two models and label each with `variant`.
- **Components** are physical units. Two identical engines are one model and two components. Put a pump under its engine with `parentComponentId`.

`put_component` needs a name, a location and at least one system. Everything else can come later.

## From a survey

Note the survey date and page for each item in your own working notes. Merge repeated mentions of one unit, using serial number, position and place to tell units apart. Ask about anything you can't tell apart.

An hour reading in a survey was true on that date. It is not today's reading and not a service.

## Equipment that has been replaced

To keep the history of a unit that is gone, register it, enter its service, then call `retire_component` with the `replacement`. First call `review_retirement` for the parts and open work you have to decide on. Give `removedOn` only if the date is known.

If you registered something by mistake, use `remove_record` instead.

## Changing a model

Set `modelId` with `put_component` while it is empty. After that use `review_model_change` and `change_component_model`, and match old schedules to new ones so the last service carries over.
