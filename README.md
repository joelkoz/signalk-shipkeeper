# ShipKeeper

ShipKeeper keeps your boat's equipment list, maintenance schedules and service history on your own Signal K server. It tells you what needs doing, what is coming up, and what was done, by whom and when.

Everything works aboard without internet access. Your records stay on your server.

![The dashboard, with overdue tasks, upcoming maintenance and recent activity](docs/screenshots/1_dashboard.png)

## What it does

- **Equipment.** Record each unit with its model, serial number, location and systems. Nest parts inside assemblies, and keep the history of a unit after you replace it. Each unit's page shows where it is, its parts, its meters and its maintenance.
- **Schedules.** Enter a manufacturer's recommendations once per equipment type, and every unit of that type gets its own schedule. Add your own for anything else. A task can be due by date, by hours or other usage, or whichever comes first. The schedules list groups them by type and recommendation, so you can fold away what you don't need to see.
- **Meters.** Each meter belongs to the unit it measures, with one meter of each kind per unit. Read engine hours from Signal K, enter them by hand, or both. A schedule that runs on hours uses its unit's meter by itself, and finishing a task asks for the reading, starting from the meter's current value. Usage carries on when a counter is reset or replaced, and a replacement unit takes over the old one's meters.
- **Tasks.** Keep a list of repairs and jobs with steps, priorities and people. Scheduled tasks appear on it by themselves once you turn that on.
- **History.** Enter past service from your invoices, even if you don't know the exact date or hours. Attach documents, and export the log as CSV, PDF or a ZIP with the supporting files.
- **AI assistants.** An assistant that supports MCP can help you enter a survey, manuals and a drawer full of invoices.

## Requirements

- Signal K server 2.31 or later
- Node.js 22.13 or later
- For the webapp, Safari or iPadOS 16.4, Chrome or Edge 111, Firefox 114, or anything newer

## Getting started

1. Install ShipKeeper from the Signal K App Store and restart the server.
2. Open **Webapps**, then **ShipKeeper**.
3. Add your systems and locations, then your equipment.
4. Add meters to the equipment they measure, add schedules, and enter the past service you have records of.
5. In **Settings**, choose **Preview** to see what would be created. When it looks right, turn on automatic tasks.

Until you turn automatic tasks on, ShipKeeper shows what is due but creates nothing.

## Who can use it

ShipKeeper uses your Signal K accounts. Anyone with read/write access can change records, and read-only accounts can look. If security is turned off on your server, anyone who can reach it can do everything.

## Setting up with an AI assistant

Connect an MCP client on your boat's network, or through your own VPN, to:

```
http://<your-server>:3000/plugins/signalk-shipkeeper/mcp
```

Send a Signal K access token as a bearer token. The `shipkeeper-setup` skill guides the assistant through the interview, equipment, manuals and invoices. It is served with the tools and is also in this package under `skills/`.

Don't expose this address to the internet. If your server can be reached from outside, block the path there. You can turn MCP off in ShipKeeper's settings.

## Preparing everything ashore

If you have years of invoices, you can build the records in a private copy on your own computer, look them over in the webapp, and send them to the boat only when you approve. The same tool later updates a boat that is in use. See the [setup toolkit](toolkit/README.md).

## Backups

ShipKeeper keeps its database and uploaded files in its own folder under `plugin-config-data` in the Signal K configuration directory. Include that folder in your backups. Copy it while the server is stopped, or take a snapshot of the whole folder at once.

## For developers

The REST API is described in [docs/reference/rest.md](docs/reference/rest.md) and the MCP tools in [docs/reference/mcp.md](docs/reference/mcp.md). See [AGENTS.md](AGENTS.md) to work on ShipKeeper itself.

## License

Apache-2.0. The PDF export includes the DejaVu fonts, under [their own license](fonts/LICENSE.txt).
