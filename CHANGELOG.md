# Changelog

## Unreleased

- The button that opens a document says **View Image** for an image and **View Note** for a text that ShipKeeper keeps. A PDF still has **View Document**. The buttons in a list of documents all have the same width
- **Write a document** in the menus that add a document is now **Write a note**, and **Add a document** is now **Add a file**, because it takes images too
- On a small phone with large text, the button that removes a document from a list no longer sticks out of the screen

## 0.11.0

- The page of a scheduled task lists the past services of its schedule
- With reduced motion turned on in the system, a quick key in a menu that just opened no longer takes the page to its top and closes the menu

## 0.10.0

- Documents can be linked to one piece of equipment: a photo of its label, a certificate, a note about a quirk. Its page lists the manuals of its model first, then its own documents and those of its work, and says why each is there. Files, texts and existing documents can be added right there, also for equipment without a model. A replaced unit keeps its documents, and a unit can't be deleted while it has any
- A text can also be written in the Documents section of a task, a service or an incident
- Agents link a document to a unit with the owner kind `component`, and see in lists and searches which units a document is about. In the setup toolkit, a component in `setup.json` takes `documents`
- The dashboard has what there is to do in its first column, with critical issues on top. Incidents and recent activity are in the second, and upcoming maintenance, schedules missing information and meters in the third, which goes under the second on a narrower screen
- The guide for AI agents says when a line belongs in the notes of a unit and when in a note document, and how to split an owner's own file of notes by subject
- The setup guides say that later changes are best made on the boat once the setup is done
- A sandbox of the setup toolkit runs the ShipKeeper that the toolkit came with, also after an update that put it in another folder
- The database moves to schema version 11 when ShipKeeper starts, and keeps every link. Version 0.9.0 can't open it afterwards, so keep a copy if you may want to go back

## 0.9.0

First version.

- Equipment with models, assemblies, systems and locations in one tree, including retirement and replacement
- Sections that list records can be closed on the page of any record, which the browser remembers. What adds to a section is in its heading, also while it is closed. The retired subcomponents of a unit are listed when asked for
- Notes on equipment, for settings, normal values and quirks, and links to Signal K paths and resources. When a unit is replaced, the notes stay with the old one and the links are offered for the new one
- Maintenance schedules by date, usage or both, inherited from models or your own
- Meters read from Signal K or by hand, kept on the equipment they measure, with support for replaced counters. Schedules find their equipment's meter themselves, and a replaced unit's meters move to its replacement
- Tasks that ask for the reading of any meter, and reminders to read a meter by hand
- Schedules listed by rule, with a model's recommendation once and every unit beneath it
- Automatic tasks are switched on, previewed and run in Settings, which also lists the past runs. **Run now** also works while they are off, and then says first how many tasks it creates
- Scheduled tasks that are critical or major go from Normal to High priority once they have been overdue for more than 30 days, or as many as you set. The task says so, and you can set it back
- Work list with jobs, steps and automatic scheduled tasks, scheduled and one-off work each under a heading of its own
- Service history with jobs and their steps, documents, costs and exports to CSV, PDF and ZIP, of everything, what the filters find or the services you pick. Documents can be found by text, type and who they are from. Markdown documents, images and PDFs can be viewed in the app, and a Markdown document can link to records and show uploaded images
- Finished one-off work can be corrected to the equipment it was done on, also a retired unit. Its costs, documents and history go with it
- Incidents, for what goes wrong: where each stands, the cause and how certain it is, the equipment involved, notes that are kept up to date, and the tasks and repairs that came of it, the newest first. An agent can keep one while it helps to look for a fault, and reads all its notes at once. One that enters a boat's papers is told when something is an incident, a task or a service
- A panel for chart plotters such as Freeboard-SK, with the open tasks and incidents beside the chart. Tasks and incidents can be added, completed and closed there, with notes, and the full app opens in a window over the chart
- Markdown documents that can be written and edited in the app, formatted or as source, with every version, what each changed and who saved it. An uploaded one is read only until that is turned off. Agents can change a passage over MCP
- People and organizations with the services they did and the documents that are from them
- One search for everything on record, by words in any order, also in descriptions and notes and, over REST and MCP, inside text files, and an overview of one unit with its history, work, meters and documents. Over REST and MCP, work and history can be listed by system and by location
- The text of stored PDFs and text files over REST and MCP, by page, with a search inside one document. Stored photos and drawings can be looked at too, whole or one part in more detail
- REST API, Signal K resources and an MCP endpoint with short, paged results, a skill for setup and one for looking into a problem. A record that an agent reads says what the IDs in it stand for. Its tool list has the everyday tools, and an agent looks up the others when it needs them
- Schedules can be listed by severity, also those that have none yet. The setup skill helps the owner to decide on it
- Units can be found by what they link to, several at once over REST and MCP, such as the devices of a circuit that was traced in a wiring plugin. ShipKeeper recommends signalk-wiring for that, and works in full without it or any other wiring records
- A command-line toolkit to prepare the records in a private copy and transfer them after review, from equipment and past service to incidents with their notes
