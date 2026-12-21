# ShipKeeper contributor guide

Read REQUIREMENTS.md first, then docs/decisions.md. Consult docs/domain-model.md for relationships, docs/data-dictionary.md for individual properties and constraints, docs/storage.md for persistence, docs/signal-k-integration.md for the API boundary, docs/webapp.md for user workflows, docs/mcp.md for MCP and docs/setup-toolkit.md for initial population and handoff. The product interview and design review are complete. Read docs/design-review.md for the remaining verification work and docs/implementation-plan.md for technical choices and milestones. docs/acceptance.md names the tests that prove each acceptance scenario. Update it when you add or rename one. The original docs/SignalK-Maintenance-Design-Brief.md provides examples and rationale. Its proposals are provisional.

Keep maintenance rules in the provider. All clients must see the same service history and scheduling decisions. Keep vessel names, equipment brands, trip types and local network details out of production defaults. Use simulated data for integration tests.

## Layout

| Path | Contents |
|---|---|
| `src/domain` | Record types and pure scheduling rules. No clock, database or transport. |
| `src/storage` | The SQLite schema, migrations and transactions |
| `src/service` | Every business rule, and the only code that writes. `services.ts` wires it together. |
| `src/api` | The contract, HTTP routes, resource providers and live meter feeds |
| `src/export`, `src/files` | History exports and stored uploads |
| `src/mcp`, `skills` | The MCP endpoint and the setup skill it serves |
| `web` | The webapp |
| `toolkit` | The setup and update toolkit. An ordinary client of the public API that never imports `src`. |
| `docs/reference` | Generated from the contract. Never edit it by hand. |

## Rules that must hold

- Declare an operation once, in `src/api/operations.ts`. Routes, validation, OpenAPI, client types, references and MCP tools follow from it. Then run `npm run docs:api`.
- Writes run inside `core.write`. Announce changes with `bump` or `touch`, never directly. Evaluation runs after commit and never inside a transaction.
- Never edit a released migration. Add another.
- Evidence a person entered is never dropped silently. Refuse the action, or keep the evidence.
- Unknown stays unknown. No date, reading or cost is ever inferred from when something was entered.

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

The integration tests, browser tests, sandbox and toolkit need `SIGNALK_SERVER_DIR` set to a built `signalk-server` directory. Each creates its own configuration directory and never touches another server.

`test/integration/toolkit-random.test.ts` builds up a random but repeatable `setup.json`, with corrections and webapp edits in between, and compares the result with a fresh start. After a change to the toolkit, run it with other seeds too, for example `TOOLKIT_SEEDS=1000-2999 npx vitest run --project integration test/integration/toolkit-random.test.ts`. It needs `npm run build`, but no server directory. A failure shows its seed and the shortest sequence that still fails.

## Webapp

`web/src` is split by job: `api` (typed client, queries and saving), `session` (login state and the change stream), `app` (router, shell and theme), `lib` (pure logic), `components` (shared pieces) and `views`.

To add a view:

1. Write `views/<area>/<Name>View.tsx` with a default export, and change its route's line in `app/views.ts`. Addresses and their filters are declared in `app/router.ts`.
2. Read with `useOperation`, `useRecords` or `useRecord`, and show the result through `QueryState`.
3. Write with `useSave`, and go on only when it returns a result. Null means stay put. For a form, combine `useDraft` with `SaveForm`, inside `FormDialog` if it is a dialog. Its Cancel action is `useDialogClose()`. A form that decides something about a record, instead of editing it, gives `useDraft` the `subject` it shows, so a change to the record asks again. A newer revision that changes nothing in the subject is taken over silently, so name everything the form shows.
4. Add a test in `test/browser` that uses `startApp`.

A view stays mounted between addresses it serves, so key anything that belongs to one record by its ID. While several queries are needed, show `PendingState`, which also reports a failure. A form that takes a meter reading uses `useFormMeters`, which fixes each unit for the life of the form. If the server stores something other than what was sent, pass `matches` to `save.record`, or a lost answer looks like a conflict.

Put a list and its records in `ListDetail`, its search box in `LateInput` and its filters in `ActiveFilters`. One view serves the list's route and those of its records, including the routes that add and edit them. The list calls `useFirstOpen`, so that something is open beside it. `ListDetail` replaces the address when someone chooses an entry, so a list uses plain links. A form leaves with `back(home)`: back to the page it was opened from, or to `home` when it took the place of an entry chosen in the list. Lists build their filtered addresses with `here`, so a form beside them stays open. An add form's starting values are listed in `PREFILL` in `app/router.ts`, so that one add form is never replaced by another without asking. Say why a typed number was not accepted with `numberProblem`, which also asks about one that could be read two ways.

"Not saved" is a promise that nothing was stored. `outcomeOf` says whether an error may be called that. Every way a save can end is listed in `web/test/saving.test.ts` and `test/browser/outcomes.test.ts`.

The README names the oldest supported browsers. `test/unit/webapp-source.test.ts` rejects newer features.

Never call `fetch` from a view, show success before `useSave` confirms it, take today's date from the browser (`useVessel` has it) or use `crypto.randomUUID`, which is missing over plain HTTP.
