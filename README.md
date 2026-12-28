# ShipKeeper

ShipKeeper keeps your boat's equipment list, maintenance schedules and service history on your own Signal K server. It tells you what needs doing, what is coming up, and what was done, by whom and when.

Everything works aboard without internet access. Your records stay on your server.

![The dashboard, with open incidents, upcoming maintenance and recent activity](docs/screenshots/1_dashboard.jpg)

## What it does

- **Equipment.** Record each unit with its model, serial number, location and systems. Nest subcomponents inside assemblies, and keep the history of a unit after you replace it. Each unit's page shows where it is, its subcomponents, its meters and its maintenance. It also has room for notes, such as settings and normal values, and for links to its data in Signal K.
- **Schedules.** Enter a manufacturer's recommendations once per equipment type, and every unit of that type gets its own schedule. Add your own for anything else. A task can be due by date, by hours or other usage, or whichever comes first. The schedules list groups them by type and recommendation, so you can fold away what you don't need to see.
- **Meters.** Each meter belongs to the unit it measures, with one meter of each kind per unit. Read engine hours from Signal K, enter them by hand, or both. A schedule that runs on hours uses its unit's meter by itself, and finishing a task asks for the reading, starting from the meter's current value. A task can also ask for the reading of any other meter, and a meter you read by hand can remind you to read it. Usage carries on when a counter is reset or replaced, and a replacement unit takes over the old one's meters.
- **Tasks.** Keep a list of repairs and jobs with steps, priorities and people. Scheduled tasks appear on it by themselves once you turn that on, and serious ones move up the list when they stay overdue. Add a photo of a problem to its task, and it stays with the work and the equipment's documents once the job is done.
- **Incidents.** Log what goes wrong when it happens, and keep what you found, measured and ruled out in notes that stay up to date. Each incident names the equipment involved, the cause and how sure you are of it, and leads to the tasks and repairs. An AI agent that helps you look for the fault can keep the notes.
- **Documents.** Keep manuals, invoices, photos and drawings with the equipment and work they belong to. A manual you attach to an equipment type shows for every unit of that type, and a photo or note you attach to one unit stays with that unit. Say who a document is from, and a yard's page shows both its work and its invoices. You can also write your own notes, and every earlier version is kept.
- **History.** Enter past service from your invoices, even if you don't know the exact date or hours, and attach the invoices to it. Export the log as CSV, PDF or a ZIP with the supporting files.
- **Plotter extension.** In Freeboard-SK, a side panel lets you create and review tasks and incidents directly from the helm. See [Extension side panel](#extension-side-panel).
- **AI assistants.** An assistant that supports MCP can help you enter a survey, manuals and a drawer full of invoices. Later it can look into a problem, using your boat's history and papers.

## Requirements

- Signal K server 2.31 or later
- Node.js 22.13 or later
- For the webapp, Safari or iPadOS 16.4, Chrome or Edge 111, Firefox 114, or anything newer

## Getting started

1. Install ShipKeeper from the Signal K App Store and restart the server.
2. Open **Webapps**, then **ShipKeeper**.
3. Load ShipKeeper with your data. See [Setting up](#setting-up).
4. In **Settings**, under **Automatic tasks**, choose **Preview** to see what would be created. When it looks right, turn on automatic tasks.

Until you turn automatic tasks on, ShipKeeper shows what is due but creates nothing by itself. **Run now** creates what is due at that moment.

## Key concepts

These terms build on each other, so read them in order.

**Equipment model** (on the **Equipment types** tab). A make and model of equipment, the way the manufacturer names it. A model is not one particular piece of equipment on your boat (like your port engine). It is the kind of equipment, and it holds what is true of every piece of that kind, such as the operator's manual and the parts list.
*Example:* Caterpillar 3406E, with its operation and maintenance manual attached.

**Maintenance recommendation.** A job the manufacturer says to do on every unit of a model, and how often. How often can be by time, by use, or whichever comes first.
*Example:* On the Caterpillar 3406E, "Change engine oil and filter every 250 hours or 12 months."

**System.** A group of equipment that works together for one purpose. Systems can sit inside other systems.
*Example:* "Propulsion," with "Cooling" inside it.

**Location.** A named place on your boat. It is a second way to find equipment: by where it is, rather than what it does.
*Example:* "Engine room."

**Component.** One real piece of equipment aboard, the one with a serial number. The **Equipment list** is a list of components. Each one can have a model, a location and systems. A component can also be part of another component, and is then its subcomponent.
*Example:* The port engine, a Caterpillar 3406E, serial 8TJ01234, in the engine room, in Propulsion. Its raw-water pump is a component that is part of it.

**Meter.** A counter that measures how much a component has been used, such as running hours. Each meter belongs to one component, with at most one meter for each type of measurement. Its readings can come from Signal K, from you, or both. ShipKeeper reads Signal K once a day. It also does so when you turn on automatic tasks, choose **Run now** in **Settings**, or complete work. It takes the last value in your server's history if you have a history plugin, or else the last value received. A subcomponent without its own meter uses the meter of the component it is part of.
*Example:* "Port engine hours," read from Signal K. The raw-water pump uses it too.

**Schedule.** Keeps track of when a job is next due on one component. When a component has a model, it gets a schedule for each of the model's recommendations by itself. You can also make your own schedule for one component, a system, a location or the whole boat. A schedule works out the next due date or meter reading from the last time the job was done.
*Example:* The port engine's oil change was last done at 4,750 hours, so it is next due at 5,000 hours.

**Task.** One piece of work to do: a list item you finish, with the date, the meter reading and who did it. When a schedule comes due, it creates a task. You can also add one-off tasks yourself, such as a repair. Once it is finished, a task is called a service.
*Example:* "Change engine oil and filter on the port engine, due at 5,000 hours." When it is done, you record 4,995 hours and the oil you used.

**Service.** A finished task. It is the same record, now with the date it was done, the meter reading, who did it and what it cost. All services together are the boat's **History**. You get one by completing a task. For work that was never on your task list, such as a repair from before you used ShipKeeper, enter it with **Record past service** on the **History** tab.
*Example:* "Change engine oil and filter," done on May 12 at 4,995 hours by Harbor Yard for $310.50.

**Incident.** Something that went wrong, and how you worked it out. A task is something to do, and an incident is something that happened. Use one when something has gone wrong and you don't know yet what needs to be fixed. It names the components, systems and locations involved, and can hold one or more timestamped notes: what you measured, what you ruled out, and the cause once you know it. The repairs are tasks linked to it, so one incident can lead to several tasks, or to none. It stays open until you close it, and you can keep watching it for a while to see whether the repair holds.
*Example:* "Port engine overheated under way." The notes may say the thermostat tested good and the raw-water flow was weak. The cause was a worn impeller, and "Replace the raw-water impeller" is the task that fixed it.

## Setting up

The most effective way to get ShipKeeper set up is to use an AI agent and have it help you load your data. The provided MCP server allows agents not only to help you configure ShipKeeper, but also to use it to diagnose problems and manage ongoing maintenance.

### Creating data manually

Set up in this order, since each step uses what the one before it made:

1. **Models**, on the **Equipment -> Equipment types** tab. Attach each manual, and add the maintenance recommendations it gives.
2. **Systems and locations**, on the **Equipment -> Equipment list** tab under **Add**.
3. **Components**, with **Equipment -> Equipment list -> Add -> New component**. Give each its model, location and systems. Add its subcomponents from the component's own page, with **Add component**.
4. **Meters**, on each component's page under **Meters -> Add**. Schedules that count use find them by themselves.
5. **Your own schedules**, for anything no manual covers, under **Schedules -> Add**.
6. **Past service**, using **History -> Record past service**. It tells each schedule when the job was last done, so the next due point is right. If you have no record, a schedule asks you for a starting point.

### Using an AI agent to configure

An AI agent can do most of the work for you: read your manuals and invoices, connect to your server and enter the records. You answer its questions and check the result.

1. Gather everything you have about the boat's maintenance in electronic form, and put it in one folder on your computer:
   - Manuals, invoices, surveys and spreadsheets.
   - Text messages and emails with the people who work on your boat, such as your mechanic or yard. They often show when a job was really done, and what was agreed but never finished. Leave out personal conversations. The agent can help you find and save them.
   - Photos of nameplates, equipment and past work.
2. Set your agent's working directory to the folder you created in step 1, then paste this prompt into Claude Code or ChatGPT Codex:

   ```markdown
   Read https://raw.githubusercontent.com/joelkoz/signalk-shipkeeper/main/docs/ai-setup.md
   and follow it to set up ShipKeeper for my boat.
   ```

Don't worry if you have only some of these, or none. The agent asks where else your boat's history might be and offers to help gather it. It asks for your Signal K server's address and your documents folder. It asks you to approve its access in the Signal K admin page, under **Security → Access Requests**; give it **Read/Write**. By default it builds your records on your own computer first, so you can look them over before anything is sent to the boat.

## Asking an AI agent about a problem

An agent that supports MCP can look things up for you: what was done to a pump, by whom, what is still open and which papers there are. If you keep records of your boat's wiring, it can also trace a circuit for an electrical fault. A wiring diagram among your documents helps, and so does a plugin such as [signalk-wiring](https://github.com/BoatHacks/signalk-wiring): link your equipment to its devices there, and the agent finds the history of everything on the circuit. ShipKeeper needs neither. Connect it to this address on your own Signal K server:

```
http://<your server>:3000/plugins/signalk-shipkeeper/mcp
```

If security is on, the agent needs a Signal K access token. Without one, the server only answers `Unauthorized`.

1. Ask the agent to request access from your Signal K server. [docs/ai-setup.md](https://github.com/joelkoz/signalk-shipkeeper/blob/main/docs/ai-setup.md#2-get-an-access-token) tells it how.
2. In the Signal K admin page, open **Security → Access Requests** and approve it. **Read Only** is enough to look things up. With **Read/Write** it can also record work.
3. The agent sends the token with every request, in the header `Authorization: Bearer <token>`. In Claude Code, for example:

   ```bash
   claude mcp add --transport http shipkeeper http://<your server>:3000/plugins/signalk-shipkeeper/mcp --header "Authorization: Bearer $(cat ~/.config/shipkeeper-token)"
   ```

Treat the token like a password, and don't paste it into a chat. You can take it back at any time under **Security → Devices**.

Then describe the problem, such as "The port engine runs hot above 2,000 rpm". Check what the agent tells you against the papers it names before you act on it.

## Extension side panel

If you use Freeboard-SK as your chart plotter, there is a wrench on its toolbar as soon as ShipKeeper is installed. It opens a panel beside the chart with your open tasks and incidents. The number on the wrench says how many critical tasks are open.

From the panel you can add a task or log an incident, complete a task, close an incident, or write down what you just found. **Open ShipKeeper** shows the full app in a window over the chart. Downloads and PDFs don't open in that window. Use ShipKeeper in a browser tab for those.

The panel works in any chart plotter that supports the Plotter Extensions API. It was tested with Freeboard-SK 3.6. Without one, nothing changes.

## Who can use it

ShipKeeper uses your Signal K accounts. Anyone with read/write access can change records, and read-only accounts can look. If security is turned off on your server, anyone who can reach it can do everything.

## Backups

ShipKeeper keeps its database and uploaded files in its own folder under `plugin-config-data` in the Signal K configuration directory. Include that folder in your backups. Copy it while the server is stopped, or take a snapshot of the whole folder at once.

## For developers

The REST API is described in [docs/reference/rest.md](https://github.com/joelkoz/signalk-shipkeeper/blob/main/docs/reference/rest.md) and the MCP tools in [docs/reference/mcp.md](https://github.com/joelkoz/signalk-shipkeeper/blob/main/docs/reference/mcp.md). See [AGENTS.md](https://github.com/joelkoz/signalk-shipkeeper/blob/main/AGENTS.md) to work on ShipKeeper itself.

## License

Apache-2.0. The PDF export includes the DejaVu fonts, under [their own license](https://github.com/joelkoz/signalk-shipkeeper/blob/main/fonts/LICENSE.txt).

The package also has parts of PDF.js (Apache-2.0) to read PDFs, and the picture decoders of Squoosh as packaged by jSquash (Apache-2.0), with libjpeg-turbo and MozJPEG (IJG, BSD and zlib licenses) and libwebp (BSD) inside them. Their licenses are beside them in `dist/files`. This software is based in part on the work of the Independent JPEG Group.
