# ShipKeeper contributor guide

Read REQUIREMENTS.md first, then docs/decisions.md. Consult docs/domain-model.md for relationships, src/api/schema.ts for individual fields (the API contract, printed in docs/reference/rest.md), src/domain/types.ts for the decisions behind each record, docs/storage.md for persistence, docs/signal-k-integration.md for the API boundary, docs/webapp.md for user workflows, docs/mcp.md for MCP and docs/setup-toolkit.md for initial population and handoff. docs/acceptance.md names the tests that prove each acceptance scenario. Update it when you add or rename one. docs/SignalK-Maintenance-Design-Brief.md is the first brainstorm, kept for history. Where it differs from REQUIREMENTS.md or the decision log, they win.

Keep maintenance rules in the provider. All clients must see the same service history and scheduling decisions. Keep vessel names, equipment brands, trip types and local network details out of production defaults. Use simulated data for integration tests.

## Technical choices

| Area | Choice |
|---|---|
| Runtime | Node 22.13 or later, Signal K server 2.31 or later (the first with per-route plugin access) |
| Storage | Node's built-in `node:sqlite`, so nothing has to compile on a Raspberry Pi. Kept behind one database module. |
| Provider | Strict TypeScript. `src/domain` is pure scheduling logic with no clock, database or transport. `src/service` holds every mutation and is the only writer. |
| Contract | One OpenAPI 3.0.3 document, the source for request validation, client types, REST and MCP references. |
| Webapp | React, Vite and Mantine in `web/`, built to `public/`, hash routed, no remote assets. |
| MCP | `@modelcontextprotocol/server` 2.x inside the plugin, calling the same operations as REST. |
| PDF text | PDF.js in a worker thread with limits on time and memory (`src/files/pdf.ts`). `scripts/copy-file-readers.mjs` copies the parts it needs into `dist`, so `pdfjs-dist` stays a development dependency. |
| Markdown editor | MDXEditor in `web/src/views/documents/editor`, loaded on first use, with rules of our own so that it writes what the viewer shows (D114). The texts are memos (`src/service/memos.ts`, D112). |
| Pictures | The WebAssembly decoders of `@jsquash`, guarded in the same way (`src/files/images.ts`) and copied by the same script. PDFs and pictures share one queue (`src/files/turns.ts`). |
| Toolkit | Node utilities in `toolkit/` that use only the public API. |

## Layout

| Path | Contents |
|---|---|
| `src/domain` | Record types and pure scheduling rules. No clock, database or transport. |
| `src/storage` | The SQLite schema, migrations and transactions |
| `src/service` | Every business rule, and the only code that writes. `services.ts` wires it together. |
| `src/api` | The contract, HTTP routes, resource providers and the daily reading of connected meters |
| `src/export`, `src/files` | History exports and stored uploads |
| `src/mcp`, `skills` | The MCP endpoint and the skills it serves, for setup and for looking into a problem |
| `web` | The webapp, and in `web/src/panel` the panel beside a chart, with pages of its own (D126) |
| `toolkit` | The setup and update toolkit. An ordinary client of the public API that never imports `src`. |
| `docs/reference` | Generated from the contract. Never edit it by hand. |

## Rules that must hold

- Declare an operation once, in `src/api/operations.ts`. Routes, validation, OpenAPI, client types, references and MCP tools follow from it. Then run `npm run docs:api`.
- An operation whose result can grow long says in `agent` how MCP pages and shortens it (D102). REST always sends all of it. One that agents need in most sessions says `everyday`, which puts its tool in the list. All others are reached on demand (D105). See [What an agent is sent](docs/mcp.md#what-an-agent-is-sent).
- Describe every shape in `src/api/schema.ts`, every operation in `src/api/operations.ts`, and every field in them, for whoever calls the API: what it means, when it is required, what null means and who sets it. That is where fields are defined, and `test/unit/contract-descriptions.test.ts` fails without it. A field that is only stored is described in docs/storage.md.
- Writes run inside `core.write`. Announce changes with `bump` or `touch`, never directly. Evaluation runs after commit and never inside a transaction.
- Never edit a released migration. Add another.
- Evidence a person entered is never dropped silently. Refuse the action, or keep the evidence.
- Unknown stays unknown. No date, reading or cost is ever inferred from when something was entered.
- ShipKeeper works in full without the signalk-wiring plugin. Code may detect the plugin and use it, but nothing may require it, or assume that it is installed, that it ever will be, or that the owner has wiring records of any kind (D119). An answer or a message never says that something is missing because of that. The skills may recommend the plugin, as an option.
- Test only on isolated servers with their own configuration directory and port, using synthetic data. No vessel data, credentials or local network details go in this repository.
- Never put credentials or private content in an error message. A run stores its error and shows it to every reader.
- Publishing, npm releases and installation on a vessel are the owner's decisions.

## Commands

| Command | Purpose |
|---|---|
| `npm run build` | Compile the plugin to `dist/` and the webapp to `public/` |
| `npm test` | Type-check everything and run the unit tests |
| `npm run test:browser` | Test the built webapp in an installed Chrome against real Signal K servers |
| `npm run docs:api` | Rewrite docs/reference and the webapp's client types after an API change |
| `npm run test:integration` | Test against a real Signal K server. Build the webapp first. |
| `npm run sandbox -- --port 3010` | Run a throwaway Signal K server with this plugin |
| `node toolkit/bin/shipkeeper-setup.mjs` | Run the setup toolkit from source. See toolkit/README.md. |

### Which tests to run

Keep the development cycle short.

- During development, run only the tests that the change can affect, by file or by name: `npx vitest run --project browser test/browser/<file> -t "<name>"`. A change to the webapp alone does not need the integration tests.
- Run a whole suite only when the change affects what that suite is there to test, such as a layout that every screen shares, or a rule that many operations use. Wait until just before a pull request is opened or the repository is pushed.
- A suite that still has to run never holds up a local code review, or a build and deployment for a person to try. Say which suites are still to run.

The integration tests, browser tests, sandbox and toolkit need `SIGNALK_SERVER_DIR` set to a built `signalk-server` directory. Each creates its own configuration directory and never touches another server.

`test/integration/toolkit-random.test.ts` builds up a random but repeatable `setup.json`, with corrections and webapp edits in between, and compares the result with a fresh start. A change to the toolkit needs only its usual seeds. Run it with more of them when asked to, for example `TOOLKIT_SEEDS=1000-2999 npx vitest run --project integration test/integration/toolkit-random.test.ts`. It needs `npm run build`, but no server directory. A failure shows its seed and the shortest sequence that still fails.

## Webapp

`web/src` is split by job: `api` (typed client, queries and saving), `session` (login state and the change stream), `app` (router, shell and theme), `lib` (pure logic), `components` (shared pieces) and `views`.

To add a view:

1. Write `views/<area>/<Name>View.tsx` with a default export, and change its route's line in `app/views.ts`. Addresses and their filters are declared in `app/router.ts`.
2. Read with `useOperation`, `useRecords` or `useRecord`, and show the result through `QueryState`.
3. Write with `useSave`, and go on only when it returns a result. Null means stay put. Only `readMeters` is a plain `call`, since it stores nothing that a person entered. For a form, combine `useDraft` with `SaveForm`, inside `FormDialog` if it is a dialog. Its Cancel action is `useDialogClose()`. A form that decides something about a record, instead of editing it, gives `useDraft` the `subject` it shows, so a change to the record asks again. A newer revision that changes nothing in the subject is taken over silently, so name everything the form shows.
4. Add a test in `test/browser` that uses `startApp`.

The breadcrumb needs nothing from a view, as long as every page draws a `PageHeader`. Give `QueryState` and `Lookups` a `header` for while the page's own cannot be shown, so that a stand-in never replaces a name that is known. Every move goes through `app/router.ts`: a plain link or `navigate` adds the page before it, and a link that works like the menu calls `chooseScreen`. `test/browser/trail.test.ts` follows the links in the details of the screens it lists, so add a new screen there. Test a button or dialog that opens another page on its own. A title that says what is being done to a record, such as "Edit …", gives `PageHeader` a `name` for the breadcrumb. A form that stays open once it is saved calls `finish`, which keeps its result for coming back and leaves it out of the breadcrumb.

A view stays mounted between addresses it serves, so key anything that belongs to one record by its ID. While several queries are needed, show `PendingState`, which also reports a failure. A form that takes a meter reading uses `useFormMeters`, which fixes each unit for the life of the form. If the server stores something other than what was sent, pass `matches` to `save.record`, or a lost answer looks like a conflict.

Put a list and its records in `ListDetail`, its entries in `ListBody` inside a `Panel` that is `flush` and `fill`, its search box in `LateInput` and its filters in `ActiveFilters`. A list that can grow long reads with `useGrowing` and puts its entries in `GrowingList` inside the `ListBody` (D94), as History does. There are no page buttons, and nothing comes after such a list. Outside a `ListDetail`, `GrowingList` works by itself at the end of a page. Where something does come after it, as after the past runs in Settings, make it `byHand` (D124). One view serves the list's route and those of its records, including the routes that add and edit them. The list calls `useFirstOpen`, so that something is open beside it. `ListDetail` replaces the address when someone chooses an entry, so a list uses plain links. A form leaves with `back(home)`: back to the page it was opened from, or to `home` when it took the place of an entry chosen in the list. Lists build their filtered addresses with `here`, so a form beside them stays open. An add form's starting values are listed in `PREFILL` in `app/router.ts`, so that one add form is never replaced by another without asking. Say why a typed number was not accepted with `numberProblem`, which also asks about one that could be read two ways.

A `Panel` with a `fold` can be closed (D118). Give it a `QueryProblem` for its query as `problem`, and the `SaveNotice` of what is changed in it as `notice`, so that neither is hidden then. A `SaveForm` shows its own notice, so that one goes in `problem` as well. Every section that lists records on a detail page has one. Its name starts with the kind of page, such as `task/documents`, and never changes, because browsers have stored it. One that is the last part of another `Panel`, as the past runs are in Settings, is a `part`. It starts open unless its name is in `START_CLOSED` in `lib/closed-sections.ts` (D124). The content stays in the page while it is hidden, with whatever someone typed or opened there. If something in it has to be seen, such as what Back returns to, call `useOpenSection` in it, as `OpenDocument` does. What adds to it is a `SectionAction` in its `actions`, or a `SectionMenu` if there are several ways, and never a button in its content. A form or picker within the section uses `useSectionEntry`, which opens the section and moves the keyboard there and back. A section that links documents to a unit, a task, a service or an incident uses `useLinking` in `views/documents`, so that adding one works the same on all of them (D128). A dialog that is only there while it is open uses `useBackToButton`. Add a new section to `test/browser/sections.test.ts`, with its button in `ADDS`. Where the length of a text decides on the layout, use `shorten` or `useFits` and no fixed width, and try it with a wide font: Linux, as on a Raspberry Pi, can have one that takes a fifth more room than that of a Mac.

The panel in `web/src/panel` is a guest in a chart plotter (D126). It shares the forms, the saving and the queries with the app, but not the router: nothing in it may change the address or the browser's history, so it keeps its place in memory. What it shares may ask `inPanel` for a difference in looks, and never for one in rules. What the plotter can do is in `host.ts`, and each capability may be missing. Never store the theme there. A sandbox around it, or around the app in a plotter's window, blocks downloads, new tabs, PDFs and the browser's own questions. `lib/embedded.ts` knows that, so ask it before you rely on one of these. `test/browser/plotter.ts` stands in for a plotter.

"Not saved" is a promise that nothing was stored. `outcomeOf` says whether an error may be called that. Every way a save can end is listed in `web/test/saving.test.ts` and `test/browser/outcomes.test.ts`.

The README names the oldest supported browsers. `test/unit/webapp-source.test.ts` rejects newer features.

Never call `fetch` from a view, show success before `useSave` confirms it, take today's date from the browser (`useVessel` has it) or use `crypto.randomUUID`, which is missing over plain HTTP.
