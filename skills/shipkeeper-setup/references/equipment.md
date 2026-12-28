# Equipment

Create records in this order, because each needs the ones before it: systems and locations, models, components, meters. Give each meter the `componentId` of the equipment it measures. Every meter has one. Put distance run on the hull or on the log that measures it. A component has one meter of each kind at most, for example one for hours and one for volume.

Show the owner the systems and locations before you enter equipment. They are easy to rearrange while they are only a list.

- **Use the owner's names.** The name on an invoice is the yard's. Before you enter a space or unit under it, ask what the owner calls it.
- **Systems** group equipment by what it does, and can be nested. A unit can be in several.
- **Locations** are places aboard, and can be nested. A unit is in one. Use the most specific place you are sure of.
- **Models** are manufacturer and model number. If two variants have different service needs, make two models and label each with `variant`.
- **Components** are physical units. Two identical engines are one model and two components. Put a pump under its engine with `parentComponentId`.

`put_component` needs a name, a location and at least one system. Everything else can come later.

**Think in pairs.** With two engines, most of what one has the other has too. If the papers name a part on one side, such as an alternator or a fuel filter, ask about the other side and enter both. If an invoice doesn't say which side it was, ask that as well.

## Start from wiring records

If the owner's server has signalk-wiring, read its records before you propose anything: `wiringZones` and `wiringDevices` under `/signalk/v2/api/resources/`.

- **Zones are places aboard.** Propose them as the first locations, under the names they have. They have no order, so ask which is inside which, and what is missing.
- **Devices are leads for equipment.** Each has a name and a type, and often its zone and its make. Propose those that someone services, replaces or looks up, such as batteries, chargers, inverters, pumps, air conditioners and instruments. Leave out what only carries or protects a current, such as single fuses, studs and terminals, unless there is something to keep about it.
- **Show the list and let the owner choose.** A device in the wiring records may be gone, and what has no wire is not in them, such as a life raft or a seacock. So go through the boat all the same.
- **Link each unit to its device when you enter it,** as described under “Notes worth keeping”.

Another list, a spreadsheet or a diagram is used in the same way, only without links.

## Notes worth keeping

What the owner knows about the equipment has two places: the `notes` field of a unit, and **note documents**, which are short Markdown documents that the owner can edit. Most of it belongs in a note document.

| | `notes` field | Note document |
|---|---|---|
| **What goes there** | What is true of this very unit, and worth seeing every time someone opens its page | Everything else that is worth keeping |
| **Length** | A line or two | As long as it needs, with steps, tables and pictures |
| **About** | One unit | One subject, for one unit, several or none |
| **When the unit is replaced** | It stays with the old unit | Linked to the model, it shows on a new unit of the same model by itself. Linked to the unit, it stays with the old one, and can be linked to the new one too |
| **Example** | “Runs at 175 °F under way. The reset button is behind the lower panel.” | “Windlass: tools for a repair”, “Waxing the hull” |

**Use the field only if both are true:** it is about this unit alone, and someone would want it at every visit to the page. Use a note document if it is of more general use, is about several units, or will still hold after the unit is replaced. If in doubt, write a document. Don't put the same thing in both, because one of them will be out of date. `papers.md` says how to write and link note documents.

When you go through the equipment with the owner, ask for each important unit, or for a group of them. These answers usually fit the field:

- **Settings:** charge voltages, a pressure switch, a thermostat, a jumper.
- **Normal values:** the temperature under way, the pressure at idle, the current that a pump draws.
- **Quirks:** a noise that means nothing, a valve that turns the other way, where the reset button is.

Ask for how-tos and sizes too: the steps to reach a hidden menu, the tools a repair takes, the bulb that fits. Those go in note documents.

Write what the owner says, with its unit of measure, and who said it if that matters. What holds for every unit of a model belongs in its manual or in a note document of the model, and not here. A fault doesn't belong here either, nor what was done about it: `incidents.md` says where those go. Leave codes and key locations out, as everywhere.

`links` lead to where the unit is found elsewhere on the Signal K server. Offer to add them if you can see the server's data: a `signalkPath` for its live values, such as `electrical.batteries.house.voltage`, and a `signalkResource` for a record that another plugin has of it, such as `waypoints/<id>`. Check with the owner that a path belongs to this unit and not to its twin. `put_component` replaces the whole list, so send every link that should stay.

If the owner has wiring records on the server, link each unit to its record there, such as `wiringDevices/<id>` for a device in signalk-wiring. Do it also for the breakers, fuses, switches, panels and bus bars that are units here, and not only for the equipment they feed. That is how someone who traces a circuit finds the history of each part of it. A retired unit gets the link too if it sat at that place in the circuit, because the part that failed before is often one of those. Without wiring records there is nothing to link, and nothing is missing.

## Documents of one unit

What is about one unit goes to that unit: a photo of its label, a certificate, a drawing of how it was fitted, or a note document, such as a table of which bolt goes where. Link it with `link_document` and the owner kind `component`, or list its key under `documents` of the component in `setup.json`. The unit needs no model for that.

- **Never make up a model to hang a paper on.** A model is a maker and a model number.
- **A manual goes to the model,** with the owner kind `model`, and so does a note document that holds for any unit of that model. “Model or unit?” in `papers.md` says how to tell. The page of each unit shows the manuals of its model first, then its own documents. Don't link one to both. A user's manual for a unit whose model isn't known goes to the unit.
- **Papers about work go to the service or task,** and photos of a fault to its incident. The page of the unit shows those of its services and tasks by itself, so don't link them twice.
- **One document can be about several units.** Link it to each.

## From a survey

Note the survey date and page for each item in your own working notes. Merge repeated mentions of one unit, using serial number, position and place to tell units apart. Ask about anything you can't tell apart.

An hour reading in a survey was true on that date. It is not today's reading and not a service.

## Equipment that has been replaced

Enter a unit that is gone if something is recorded about it besides its replacement: another service, an incident, a note or a serial number. If there is nothing else, the new unit is enough, and the service says what was replaced. Do it the same way for all units.

To keep the history of a unit that is gone, register it, enter its service, then call `retire_component` with the `replacement`. First call `review_retirement` for the parts and open work you have to decide on. Give `removedOn` only if the date is known. Its notes and documents stay with it. Consider which of its documents hold for the new unit, and link those to that one as well. Those of the model need nothing if the new unit is the same model. If it is another model, consider those too. Ask the owner only about the ones you can't settle yourself. The review lists its links: ask which of them hold for the new unit, and send those as `replacement.links`. A link that says where the unit is, such as its device in the wiring records, often still holds when the new one takes the same place. If `linksNotTaken` in the result names one that does, add it to the new unit.

If you registered something by mistake, use `remove_record` instead.

## Changing a model

Set `modelId` with `put_component` while it is empty. After that use `review_model_change` and `change_component_model`, and match old schedules to new ones so the last service carries over.
