# ShipKeeper web application

## Frontend architecture (D54)

Build a single React webapp with strict TypeScript, Vite and the React plugin for Vite. Keep the browser source in `web/` and emit production assets to the package’s `public/` directory. Bundle the UI, icons, styles and any fonts locally. Ship the built assets with the Signal K plugin. No separate web server is required aboard.

| Concern | Design |
|---|---|
| Production hosting | Use `/signalk-shipkeeper/` as the Vite build base and Signal K launcher location. Register the package as both `signalk-webapp` and `signalk-node-server-plugin`. |
| Development | Serve at `/` and proxy `/signalk`, `/plugins` and `/skServer` to the configured development Signal K origin. Forward WebSocket upgrades on the stream path. Use the same application requests and session behavior in development and production. |
| Navigation | Use hash routing beneath the package URL so reloading a record or filtered view requires only the static index page. For example, `/signalk-shipkeeper/#/tasks?severity=critical` opens the filtered work list. |
| Data access | Use one browser client with TypeScript request and response types derived from the OpenAPI contract. Resolve API URLs from the server origin. Share record identities and cache invalidation across all layouts. Keep scheduling and domain validation authoritative on the provider. |
| Change handling | Own one Signal K resource stream per app instance. Start reading once it is open, so that nothing has to be read twice. If it takes longer than a second, start without it, and read everything again once it is open. Refresh affected records and lists after notifications. Keep unsaved form state separate from server data. If an edited record changes remotely, retain the draft and require reconciliation before overwriting newer data. |

### Build acceptance

- Run the webapp TypeScript check independently of Vite bundling. Fail the build on type errors.
- Verify the packaged output on Signal K from a fresh browser with no internet connection. Open a filtered work list, reload a task link and verify that scripts, styles and lazy-loaded views resolve under the package URL.
- Repeat a login, a write and a second-client notification through the development proxy. Confirm that production assets contain no development server address or credentials.

## Component library (D55)

Use Mantine for all three layouts. Share one MantineProvider theme for spacing, typography, focus indicators, action sizes and status colors. Use CSS Modules for application-specific layout. Take every color from the variables in `web/src/app/theme.ts`, so that it fits both themes (D92): the `accent` color for what can be pressed or is selected, `--line` between things, and `--mantine-color-default-border` around a control, which needs 3:1. Text needs 4.5:1. Include the required styles in the production bundle. Keep form and selection state above layout-specific components so a width change preserves edits.

| Surface | Implementation |
|---|---|
| Navigation | [AppShell](https://mantine.dev/core/app-shell/) with the D53 navigation regions. Select the destination from the route and preserve browser history. |
| Equipment | One tree of nested links with fold buttons at every width. Use a distinct node key for each appearance of a component. Open the canonical component ID from every appearance. |
| Tasks and history | Rows beside the open record, with the same query, selection and sort at every width, and the same place in the list. |
| Record editors | [useForm](https://mantine.dev/form/use-form/) for draft state, validation messages and dirty tracking. Preserve entered data on provider validation errors. Show field errors beside the relevant inputs and focus the first invalid field. |
| Status and confirmation | Pair status text with color. Use persistent alerts for blocked operations and inline confirmation or a dialog for destructive actions. Restore focus to the initiating control on dismissal. |

Test that editing a component from either of two system memberships changes one record and refreshes both appearances. On a failed save, verify the draft survives a layout change and can be corrected without reentry.

## Dashboard (D52)

Open the dashboard at the webapp root. Preserve direct links to records and filtered views. The dashboard answers what needs attention, what is coming up and how current the underlying data is. Use the same provider queries for previews, counts and destination lists. The webapp never runs its own scheduler.

| Section | Include | Selecting the heading opens |
|---|---|---|
| Critical issues | Pending tasks with critical severity, including those without a due point | Task list filtered by critical severity |
| Overdue | Pending tasks past at least one known due point | Task list filtered to overdue tasks |
| Due now | Pending tasks at a known threshold, excluding those already overdue on another threshold | Task list filtered to due now |
| Due, with no task yet | Schedules that are due while no task was created for them. Only while there are any | Upcoming view filtered to what is ready |
| Incidents | Open ones, then those being watched (D115) | Incidents |
| Recent activity | Completions by service date, newest first, in the order of Flat in History. Undated ones come last. Show the service date | History in Flat, by service date |
| Needs your decision | Schedules that a past service changes, to be reviewed. Only while there are any | |
| Upcoming maintenance | Next future occurrences, including advance tasks and work returned to forecast | Upcoming view with the same selection |
| Schedules missing information | Schedules whose next due point is unknown. Only while there are any | Upcoming view filtered to these |
| Meter status | Latest observation per meter with source, time, freshness and unresolved decreases | That meter's page, under its equipment |

They are in this order, in columns that each answer one question:

| Column | Question | Sections |
|---|---|---|
| First | What is there to do? | Critical issues; Overdue; Due now; Due, with no task yet |
| Second | What went wrong, and what was done? | Incidents; Recent activity |
| Third | What comes next, and is what we know current? | Needs your decision; Upcoming maintenance; Schedules missing information; Meters |

Where there is room for two columns, the third goes under the second. On a phone all are in one, first to last. A section keeps its column whatever the others hold, so that people find it in the same place.

**Overdue**, **Due now** and **Critical issues** count tasks, so that each count matches the list it opens. Beneath the tasks, a link says what belongs to the same question without being such a task (D121). It leads there, and is left out when there is none:

| Section | Also says |
|---|---|
| Overdue, Due now | How many schedules are overdue, or due, with no task yet |
| Critical issues | How many critical schedules are due with no task yet, how many of the open tasks have no severity, and how many due schedules have none |

While any of these is there, an empty section says **No task is overdue.**, **No task is due now.** or **No task is marked critical.** Otherwise it says **Nothing is overdue.**, **Nothing is due now.** or **No critical issues.** **Due, with no task yet** says how many are overdue and how many due now, unless none is overdue. In every list, a schedule that is due is marked if it is critical or **Unassessed**, and one that is missing information if it is critical.

### Navigation and counts

- Lead with overdue, due and critical work. Each row shows the task or procedure, target and relevant due or service information. Open the underlying record on selection. Provide direct actions for adding a task and recording completed work.
- Count distinct task IDs before pagination. One critical overdue task belongs to both views. Never add overlapping counts to produce a total. A monthly task with three missed dates counts once. Show its original due date and missed count.
- For upcoming work, show an existing advance task in place of its forecast for the same cycle. Keep dates and remaining usage visible separately. Do not predict a calendar date from a meter reading. Keep incomparable units in separate groups. Show estimated and stale values explicitly.
- Show uncertain schedules separately from confirmed overdue work. If a due forecast has no pending task, link to the forecast and show why generation has not occurred. Keep unresolved conflicts and missing baselines visible with links to the affected definitions.
- Preserve destination filters in navigation. Back returns to the prior dashboard position. Reconcile both summaries and underlying lists after a change notification or reconnect. Compare counts using the same evaluation time and data revision.

### Setup and failure states

On a new vessel, provide entry points for equipment setup and historical service entry. While automatic generation is off, explain that forecasts remain available, that nothing is created by itself, and link to Settings. Opening the dashboard never enables generation.

Show loading, unavailable and empty states separately. A failed query must not display zero as a successful count. Identify loss of connection, stop writes and refetch on reconnect under D01.

### Acceptance

1. Create a critical overdue repair, a critical undated task, a task due today and a canceled overdue task. Expect one overdue, two critical and one due now. Verify each destination contains exactly the expected IDs.
2. Generate an advance task, then return it to forecast. Expect a single upcoming row throughout. At its due point, verify it appears once in due work after evaluation.
3. Backfill an older service today. Verify recent activity shows its original service date, and puts it below a newer service that was entered earlier. An undated completion comes last and must remain distinguishable.
4. Disable generation with a threshold already reached. Confirm the due forecast and the disabled state are visible without creating work. Disconnect the server and verify the UI does not report a clean bill of health.

## Adaptive layouts (D53)

Use one application with shared routes, form state and provider operations. Choose a layout by available CSS width, including split-screen and zoomed windows. Every webapp workflow must be available at every width. The local setup utilities in D49 remain separate from the browser UI.

| Layout | Navigation and lists | Detail and editing |
|---|---|---|
| Compact, below 768 px | Bottom navigation for Dashboard, Tasks, Equipment, History and More. Use a single column, labeled rows and a full-screen filter panel. | Navigate from the list to a full-width detail or edit view. Keep the primary action reachable above the safe area. |
| Medium, 768–1199 px | Collapsible navigation rail and two-column dashboard. Use a list beside the selected item when each pane has sufficient width. | If either pane would fall below 320 px, use the compact detail flow. |
| Wide, 1200 px and above | Persistent sidebar and multi-column dashboard. Use a list beside the selected item. | Keep the list or equipment tree beside the selected record. Use the full content area for replacements and conflict comparisons. |

More and its larger-layout equivalents must expose all remaining views, including forecasts, definitions, incidents, parties, documents and settings. Meters are reached through their equipment. Use the same record URLs and filter parameters at all widths. Preserve selected IDs, scroll position, form edits and filters when rotating or resizing. A layout change never submits a form or discards work.

Settings starts with the theme: Auto, Light or Dark (D92). It needs nothing from the server's settings, so show it while those load and when they cannot be loaded. The browser remembers what someone chooses, and shows Dark until then. `index.html` sets the theme and the page's background before the app loads, so that the wrong one never flashes. A page prints in the light theme. In Light the name at the top of the sidebar is on a dark banner. At the foot of the sidebar is the name of who is signed in, or **Account** when nobody is or Signal K security is off. It opens what that allows, with **Sign in** or **Switch user** when security is on. **Switch user** signs out, then opens the login page of Signal K, in another tab while a form has entries. On the medium layout the button that expands or collapses the sidebar is below it. On a phone, More shows the account and the theme.

### List and details (D82)

Tasks, Canceled tasks, Schedules, History, Documents, People, Models and Equipment share one layout wherever two panes of at least 320 px fit. The list is on the left and the selected record is on the right. Below that width they are separate pages.

- Keep the list's title, **Add** action, search, filters and sort in the list pane. Adding or editing a record happens on the right, except for short forms such as a system or a person, which are added in a dialog.
- Only the entries scroll. The title, the buttons and the filters stay in view above them (D91), with the total. The entries start at the top again when a filter or the sort changes, except that the equipment tree goes to the open unit. This also holds where the list has the page to itself, from 768 px up, and Back returns to its place there. Beside a record, the list goes to the entry of one that a link opens, and keeps it in sight while the rest arrives, such as when each schedule is due. It stops once someone uses the list, and does not move under anyone who already does. In a window with room for fewer than about three entries, the whole pane scrolls. A list that reaches its end does not go on to scroll the page beside it, unless the page is pinched larger. Over the heading, or a list too short to scroll, the page scrolls. A new list puts its entries in `ListBody`. Dashboard, Upcoming and Settings keep their heading, and Upcoming its choices, at the top of the page with `PageTop`. A phone scrolls the whole page.
- Choosing an entry, changing a filter or editing the open record replaces the current address. Back then leaves the screen. A link inside a record to another record, or to another screen, adds to the browser history.
- Opening a screen without a selection shows the entry viewed there last, or the first one listed. Remember it for the browser session, and never reopen a deleted record. On a compact layout, show the list.
- Choosing an entry with the keyboard keeps focus in the list. Choosing the open one again moves it to the record. Ask before leaving unsaved entries.
- Above the title of every page, show a breadcrumb: the pages that led to it, the first one first. Each goes straight back to its page and takes the later ones off. The arrow before them goes back one page. Every link that opens another page adds one, also within a tab. The menu adds one while there is a breadcrumb, but never starts one. A form that was saved, a page that only changed its filters and the link up to a page's list or equipment add none. When a page in the breadcrumb has the same name as another one or as the open page, say what kind of page it is, as in **Schedule: Change engine oil and filter**.
- There is one breadcrumb for the whole app. Choosing an entry in the list clears it everywhere, also on earlier pages in the browser history, when the owner went to that list in the menu, and so does choosing the open tab in the menu. **Equipment list** and **Equipment types** count as such tabs, and so do **Tasks** and **Canceled tasks**. Another page or filter of the same list changes nothing. When a link led to the list, the breadcrumb stays, because the entry is still part of what the link was followed for.
- Show the last three pages, or the last one on a compact layout, on one line. A button shows the earlier ones. On a compact layout the list an entry was chosen from is one of them. Without a breadcrumb, as from a bookmark, show a link to the list there.
- The breadcrumb belongs to each entry of the browser history, so it survives a reload and agrees with the browser's own Back and Forward.

### Sections that can be closed (D118)

On the page of a record, every section that can list any number of records can be closed with the arrow before its heading:

| Page | Sections |
|---|---|
| Unit | All below **Details** |
| System or location | Outstanding tasks, Equipment, Incidents, Documents |
| Equipment type | Recommended maintenance, Manuals, Units |
| Recommendation, also under Schedules | Where this comes from, and under Schedules also Units and Retired |
| Meter | Reminder to read it, Schedules that use it, Schedules that ask for a reading, Recent readings, Counter changes |
| Task, also a canceled one | Incidents, Documents, Steps, Past services |
| Service | Incidents, Documents |
| Schedule | Past services |
| Schedules of a model, or of a unit or place | Recommended maintenance, or Schedules and Retired |
| Incident | Still to do, Notes and repairs, Documents |
| Document | Used by |
| Person or organization | Assigned tasks, Services done, Documents |
| Settings | Past runs, within Automatic tasks |

- All start open, except **Past runs** (D124). The browser remembers which are closed, for each kind of page: closing **Documents** on a task closes it on every task, and not on a unit. A system and a location count as one kind.
- A closed section keeps its heading, its count, the link in its heading and the action beside it. It still says what could not be loaded, and how a change made in it ended.
- What adds to a section is a button in its heading, never in its content, so it is there while the section is closed too. See the next table.
- Closing a section loses nothing. An entry that was begun, a note that was opened and a choice of what to list are there when it is opened again, and an upload goes on.
- Coming back to a document that was open over the page opens the section it is listed in.
- The heading does not move when its section opens or closes, unless the page becomes too short for that.
- **Past services** of a task lists what was done for its schedule, as the page of the schedule does. It comes last, because it can be long. A one-off task doesn't have it. There it has no button, because **Record** would be taken for **Complete**.
- An empty section can be closed too. **Steps** and **Reminder to read it** have an arrow only if there are any.

The button is short and says in full, to a screen reader, what it adds:

| Button | Sections |
|---|---|
| **Add** | Meters, Outstanding tasks, Upcoming maintenance, Equipment, Recommended maintenance, Schedules, Steps, Notes and repairs, and Reminder to read it while there is none |
| **Add component**, or **Add** where that does not fit | Subcomponents |
| **Add**, with a menu | Documents of a unit, a task, a service or an incident: **Add a file**, **Write a note** or **Link an existing one**. Still to do: **Add a task** or **Link an existing one** |
| **Link** | Manuals, Where this comes from. They only take a document that is there already |
| **Log** | Incidents of a unit, a system or a location |
| **Record** | Service history, and Past services of a schedule |

- What is filled in within the section opens it first and takes the keyboard to its first field. If it had been begun, it is as it was. What opens another page or a dialog leaves the section as it is.
- When the field or the dialog is gone, the keyboard goes on from the button.
- An empty section says that it is, without a word about the button. The other sections in the first table have no button. What they list comes from other records or, as readings do, from a button of the page itself.
- Where the button has no room beside the heading, it goes beneath it.

Facts, descriptions, previews, forms and the ways to change or remove a record always stay open. So does a lower reading that waits for a decision.

### A list that loads as it is scrolled (D94)

No list has pages. History, Tasks and Canceled tasks can grow long, so they load as they are scrolled. The next 50 entries load when the end of the list is less than 800 px away, whether the entries scroll or the whole page does, as on a phone.

- Show the totals of every match above the list, however much of it has loaded. Say at the end of a long list that all of it is loaded, because some can be inside closed jobs.
- Back and a reload return to the same place, however far down. The history entry remembers how much had loaded, and that is read in one request. The address does not say it. A `page` or `size` in an older address is ignored, and the list starts at the top.
- A service or task opened by a link shows beside the list even if the list has not come that far. The list does not jump to it when it loads later.
- When a record changes, read again what had loaded, in one request for up to 500 entries, or 200 past runs. A longer list takes several of equal size, which can add up to one block for each. So nothing appears twice or goes missing. What is being read stays where it is on the screen. At the top of the list, a new entry shows at once.
- If more cannot be loaded, keep what is there and say so at the end, with **Try again**. It does not go on trying by itself, except when the connection returns.
- The end of what has loaded has a **Show more** button, which the keyboard and screen readers reach after the last entry. From there the focus goes to the first new entry. If the entry with the focus is removed, the next one gets it. Announce how many have loaded once for each part, and nothing while it loads.
- Beside a record, the first stop in the list is **Skip to the open record**, because with Tab the way past the entries is as long as the list. It shows only while it has the focus.
- In the hierarchy of Tasks and of History (D97), the server repeats a job with every part that has steps of it. Show the job once, with all its loaded steps under it. A job shown only for context is in no count, so 50 matches can take more than 50 rows. The steps of a closed job load as well, and stay hidden. If that leaves the list short, the next entries load by themselves.
- Nothing comes below such a list on its page, because it would be out of reach. The past runs in Settings are a list of this kind with other settings after it. So they start with the newest 10, and more load only with **Show more** (D124).

A list like this reads with `useGrowing` and puts its entries in `GrowingList`, inside `ListBody` if it has a record beside it. One that has something after it is `byHand`.

### Interaction rules

- Keep touch targets at least 44 by 44 CSS pixels. All actions must work with keyboard and touch. Provide visible focus, text for status indicators and alternatives to drag, hover and swipe.
- In narrow lists, place secondary fields on the detail view. Preserve filter and sort options. Show comparisons as stacked, labeled original, vessel and sandbox values when side-by-side presentation would clip content.
- For manual readings and completion costs, display units or currency beside the input and use a decimal-friendly keyboard where appropriate. Let the user attach an existing file or choose a camera image where supported. Keep file selection available without camera access.
- Ensure the on-screen keyboard and fixed navigation do not cover required fields, errors or actions. Long equipment names, serial numbers and document titles must remain readable.

### Acceptance across layouts

1. At 390 × 844, 820 × 1180 and 1440 × 900, open an overdue task from the dashboard, record service with a reading and invoice, then retrieve the same record in history. Check the same field values, task ID and next due point at every size.
2. Rotate during an unsaved edit and resize across both breakpoints. Retain input and selected target without an extra write. On a compact layout, Back restores the original filters and list position. Beside a list, Back leaves the screen however many entries were selected.
3. At 320 CSS pixels wide, complete a guided replacement and inspect a schedule conflict without page-level horizontal scrolling or unavailable actions. Repeat with keyboard alone at desktop width.

## Equipment explorer (D56, D83)

The list pane starts with two buttons, **Equipment list** and **Equipment types**, the second for models. Equipment shows one tree, arranged **By System** or **By Location**. The tree selects what the details show.

| Row | Its details |
|---|---|
| System or location | Its name and the place it is in, its own outstanding tasks, and every installed unit in it or beneath it, each once |
| Unit, at any depth of an assembly | The component detail (D57) |

List a unit under the unit it belongs to. List it also under each of its own systems, or its own location, unless a unit it is part of is already listed there. Every appearance opens the same record by stable ID. Arriving at a unit from elsewhere opens the rows above its first appearance. Units without a place, which only retired units can be, go last under **No system** or **No location**.

Search and the **Installed**, **Retired** and **All** filter apply to the tree. Search finds units with every word of the text in their display name, manufacturer, model number, variant, serial number or notes, and systems and locations with every word in their name (D100, D110). Punctuation around a word does not count, here, in every other search box and in the boxes to choose a record from (D111). A field to type a value in, such as a document's type, suggests values that contain the text as it is. Quote the notes in the row when nothing else about the unit has one of the words. Keep the rows that lead to a match, dimmed, and hide places with nothing to show. State how many units match, counting each once.

A unit row shows the current reading of each meter that measures the unit, for example **Port Engine · 1,234 h**, so metered equipment stands out from the rest. Mark the most pressing known state of a unit: overdue, critical, due or uncertain. A folded row also counts overdue, critical and due work of the units in it. The unit rows in the details link each count to the corresponding work or schedule view. All of these counts include schedules that are due without a task (D121), and lead to the unit itself when neither list has everything counted, or while that is not known. Nothing marks work without a severity here.

**Add** offers a system or a location, depending on the tree, and equipment. New equipment starts with the system or location of the selected row. Show **Edit** on the details of every kind of row.

The provider applies branch expansion, search, intersection and deduplication by component ID before counting, sorting or paging. REST, MCP and the toolkit can combine a system, a location and an assembly. The webapp browses one tree at a time. They must agree on which units belong to a system or a location.

### Explorer acceptance

1. Put two identical inverters in Salon under both AC Systems and DC Systems. Place two DC converters in Engine Room → Forward and two DC batteries directly in Engine Room. With AC and DC under Electrical, expect six units under Electrical, six under DC, two under AC, four in Engine Room and two in Forward. Verify six unique IDs in the details of Electrical. Through the API, verify them across three pages of two results.
2. Through the API, select DC and Forward together. Move one of the two matching converters to Salon. Expect one remaining match and unchanged membership and service history for the moved unit. Search by serial number in the webapp and confirm the moved unit under Salon.
3. Register Port Engine → Raw Water Pump → Impeller and a second engine with the same model. The impeller is found beneath the pump, beneath the engine. When the pump has its own system, it is found there too. Filtering by the impeller's serial number leaves the impeller and the rows above it. Opening it by system and by location resolves to the same detail record.

## Component detail (D57)

Show the component name, manufacturer, model, serial number, installation status, location, systems and physical parent when available. Provide links to its model and child units. Its manuals and its own documents are under [Documents](#documents-of-tasks-and-equipment-d89).

Show the notes of the unit whole beneath these, and its links by their name with the kind and the target (D110). Leave both headings out when there is nothing. A link is text and is not opened. In the form each link has a row of its own, where a problem with it is shown, and a row that was never filled in is not saved. The form for a replacement starts with the links of the old unit and says that its notes stay with it, and how many documents (D128).

A **Meters** panel lists the meters that measure the unit (D17), with their current readings, and the meters it uses from a unit it is part of. There is no separate Meters destination: every meter is reached through its equipment. **Add** opens the meter form in a dialog. The form shows the unit it measures without letting it change. To put a meter on another unit, delete it and add it there. Each of the unit's own meters has **Enter reading**, unless Signal K alone supplies it, **Edit meter** and **Delete**, also in dialogs over the unit. A second meter of a kind the unit already has is refused. Deleting is refused while a service, a due point or a starting point holds one of its readings. Choosing a meter opens its own page beside the tree, with the unit selected, for its readings, counter changes and readings waiting for review. Back returns to the unit. Keep the selected unit visible while navigating its work and history.

Place one **Include subcomponents** toggle above the related views. Default it on when the detail URL has no explicit scope. Preserve the selection across tabs, pagination, back navigation and resizing. Send the same `includeSubcomponents` boolean to every scoped query. The provider computes counts and costs over the complete filtered result before pagination.

Every section below **Details** [can be closed](#sections-that-can-be-closed-d118), also **Costs**. The **Include subcomponents** toggle always stays.

**Subcomponents** lists the installed units that are part of this one. If some were retired, **Show removed/retired** after the count lists those too, marked as retired. Where the heading is too narrow for it, it goes on a line beneath, and **Add component** is shortened to **Add**, also while the section is closed. Without that choice, it is shortened only where it does not fit beside the name. What fits is measured (`web/src/components/useFits.ts`), because every device has its own font, and some are a fifth wider than others. A screen reader always says it in full. On the smallest phones and in large text the button can go beneath the name. A closed section leaves the choice out. The count is that of the units listed. If all of them are hidden, say how many there are, and not that no subcomponents are recorded. The choice is in the address, like that of the toggle, so Back from a retired one finds it as it was. Another unit starts without them.

| View | Scope behavior |
|---|---|
| Outstanding tasks | Show pending tasks targeted to the selected unit and, when enabled, its physical descendants. |
| Upcoming maintenance | Include forecasts and advance tasks in scope. Represent each occurrence once under D23–D24. |
| Service history | Show completed instances in scope with actual component names and links. Preserve date quality and performer information. |
| Costs | Sum the same filtered completions once per task ID, separately by currency. Show the number of missing costs separately. Below that, show jobs with a cost that are for something else but have steps here, as [not included](#costs-of-shared-jobs-d121). |
| Documents | Show the manuals of the units in scope, [the documents](#documents-of-tasks-and-equipment-d89) that are linked to these units themselves (D128), and those of the work in scope. |

Disabling the toggle restricts all five views to the selected component ID. Shared models, locations, systems, meters, invoices and task parentage do not extend this scope. Aggregation never changes ownership, stored cost or service credit. Choosing a child task opens that task with its actual target.

When **Include subcomponents** is on, label history and cost totals as covering the current assembly (D58). Date filters select services within that assembly. After a transfer, refresh both affected branches, including views filtered to periods before the move.

### Costs of shared jobs (D121)

A yard visit to a whole system can have the only price for work on both engines. In the costs of one engine, say **Not included**, with the amount, how many of its services are part of the job, and that it can also cover other work. Link up to five such jobs, each with what it was for, its date and its cost, and say how many more there are. History gives the amount and the number of services in its summary, for any filter that leaves a job out, and so does the export dialog. Say nothing where there is no such job.

### Component detail acceptance

For Port Engine → Raw Water Pump → Impeller, record USD 300 on the engine and USD 40 on the impeller, with a shared invoice. Add a pending pump repair and a future impeller service. With the toggle on, show both completions, USD 340, the repair and the forecast. With it off, show only the engine completion and USD 300. Switching back must restore the same task IDs without creating work. Exclude a separate engine of the same model.

## Schedules by rule (D85)

The Schedules list has two parts. **From models** groups each model that has recommendations. Under the model, each recommendation shows its title and terms once. Beneath it, one row per unit that inherits it shows that unit's schedule and when it is due. **Your own** groups the schedules the owner made by what they are for: a unit, a system, a location or the vessel. What a heading holds is set in beneath it. Search and the status filter apply to these rows. A recommendation or group with no row left is hidden.

Every row, headings included, selects what the details show:

| Row | Its details |
|---|---|
| Model | Its recommendations, each with its terms, how many units it covers and how many are overdue or due, and a link to the model |
| Recommendation | Its terms and description, every unit it covers with when that unit is due, and its sources. **Edit** changes or removes it for the model, and so for all of them (D33, D34). |
| Unit under a recommendation, or one of your own schedules | That schedule |
| What your own schedules are for | Every schedule of it, including those recommended for its model, and a link to it |

The details always show the schedules in use, whatever the list's filters, and any retired ones apart from them. A retired schedule whose recommendation was removed is listed by what it is for.

An arrow beside each heading folds and unfolds it, and changes nothing else. Headings start folded, except those above the selected row, and stay as left until the browser tab is closed. A heading says how many it holds and how many of them are overdue or due. A search or a filter unfolds everything it found.

A schedule of a unit with a meter of its kind shows that meter as its default and offers no empty choice, because the rule would bind it again (D84).

**Add** asks first: **For every unit of a model** chooses the model and adds a recommendation to it, which every installed unit of that model inherits (D32). **For one thing** adds a schedule of your own.

### Schedules acceptance

Give two engines the same model with an oil-change recommendation, and add an owner-made schedule for the vessel. The oil change is listed once, under the model, with both engines beneath it. Selecting the oil change shows its terms and both engines. Selecting an engine shows its own schedule. The vessel schedule is listed under the vessel.

## Task list sorting (D59)

Show the active sort on every layout. Offer priority first, due status first and severity first. Remember the last explicit selection across visits. Opening a dashboard link applies its filters without replacing the saved sort.

- **Priority first** is the initial order. Sort urgent, high, normal, low. Within each priority, sort by due status.
- **Due status first** groups overdue, due now, uncertain, upcoming and undated work in that order. Within each group, sort by priority. Use the same status rules as the dashboard. A known reached threshold takes precedence over uncertainty on another meter or date.
- **Severity first** sorts critical through cosmetic, followed by unassessed work. Break ties by priority and then due status.

The provider applies the selected keys to the filtered list, breaking remaining ties by stable task ID before it gives any part of the list. Do not compare hours against dates. Changing the sort returns to the top of the list and preserves active filters.

### Sorting acceptance

Open Tasks with two urgent tasks (one due now, one upcoming) and one normal overdue task. Expect that order initially. Select due status first and verify overdue, due now, upcoming. Reopen Tasks, visit a filtered dashboard link and return. Verify the chosen order persists and each task appears exactly once in the unfiltered list.

## Canceled tasks (D07, D11)

Offer **Canceled tasks** from the Tasks view. List canceled tasks only, newest first, with the date, the reason and what became of the schedule. Search the title, the target, the reason, the description and the notes (D100), and offer the task filters other than due status. Keep canceled tasks out of the Task list, its counts and the service history.

## Severity and priority (D90)

Put a small (i) beside the label wherever either one is shown with a label or edited: the page and form of a task, the page and forms of a schedule, and the task filters. It opens on a tap, a click, the keyboard or a mouse resting on it, and closes on Escape without closing the dialog it is in. Only one is open at a time, and a screen reader reads it with the icon. Rows of a list show only the value and are links, so they have none. Neither has the notice that a task changed while its dialog was open.

| Severity | What could happen if this is left undone? |
|---|---|
| Critical | Don't leave the dock until it's fixed. |
| Major | Fine for a day trip near home. Fix it before a long cruise. |
| Minor | A nuisance, but it wouldn't change your plans. |
| Cosmetic | Only affects how it looks. |

Priority asks "How soon do you want to do it?" It is the owner's choice, whatever the severity. A major problem can wait while the boat is laid up. The explanation ends with the one exception (D125): a scheduled task that is critical or major and long overdue goes from Normal to High, once.

On the page of a task that was raised, a line below the priority says that ShipKeeper did it, on which day, and after how many days. It goes as soon as someone chooses another priority, and does not come back if they choose High later. A task can be raised while its form is open. What was typed stays, and the form asks first, as for any change from elsewhere.

## Saved task filters (D60)

Let users save the current filter combination under a name, apply it, rename it, update its criteria or delete it. Store the filters, and the search text only if asked to. Show the active filters and make temporary changes without overwriting the saved view. Require an explicit save to update it.

- Opening Tasks from the main navigation applies the designated default, or shows all outstanding tasks if none is set. Choosing a new default replaces the previous one. Clearing the designation or deleting the default leaves no default.
- Dashboard links and other explicitly filtered links use exactly the requested filters. Back navigation restores the previous view. Neither action changes the default.
- Provide **Clear filters** to see all outstanding tasks immediately while leaving the default intact. It clears the search text too. Keep the D59 sort when switching views.

The search box looks for its words in the title, the target, the description and the notes (D100), on top of the filters. A row says where the words were found if it does not show them. The text is one of the active filters, with a label that removes it. Changing the filters, the sort or the view keeps it, and so does opening a task and coming back.

- With text in the box, the dialog that saves a filter offers **Include the search text**, checked at first. Text can be saved without any filter. It is then all there is to save, so the box stays checked.
- Applying a filter that has text fills the search box. Applying one without leaves text that someone typed, and removes text that came with the filter applied before.
- The text counts for **(changed)** and **Update** only if the saved filter has text itself. Updating another one never adds it. Nothing can be saved or updated to an empty filter.
- An address with only search text is explicitly filtered, so the default does not replace it. Emptying the box does not bring the default back.

### Saved filter acceptance

Save Critical Repairs with category repair and severity critical. Make it the default, switch to due status first and reopen Tasks. Verify both criteria and the sort. Clear filters and verify all outstanding tasks appears. Add a new critical repair and reopen Tasks. Verify the new task appears in the default view. Delete that view and reopen Tasks. Verify all outstanding tasks appear, still sorted by due status first.

Search for a word on top of a filter. Save it once without the text and once with it. Change the text and verify that only the second is called changed. Apply each and check the search box. Save text alone, make it the default and reopen Tasks. Empty the box and verify all outstanding tasks appear.

## Task list preferences (D61)

Load saved filters, the optional default and the remembered sort together for the active Signal K account. A person can use one login across devices. A shared helm can use a dedicated login so its preferences stay with the station. ShipKeeper needs no device registration.

Use browser-local storage scoped to ShipKeeper on this server for anonymous sessions, including servers with security disabled. On login, logout or account change, clear the previous preference state, ignore stale responses and load the new scope. Keep anonymous settings separate from each account. A failed account read must never cause anonymous settings or defaults to overwrite server preferences. If a save fails, indicate that the change was not saved.

### Preference acceptance

Save different filters and sorts under two accounts and in anonymous mode on the same browser. Switch between them, including a delayed response from the previous account. Confirm each selection is restored in its own scope. Open a second browser and verify it retrieves the signed-in account’s preferences while retaining independent anonymous settings.

## Multi-step jobs in Tasks (D62)

Offer **Hierarchy** and **Flat** on every layout. Start in Hierarchy. Use the task parent links from D10, independently of the physical equipment tree. Keep the active filters and sort choice when switching views.

- **Hierarchy** groups children beneath expandable parent rows. The jobs are under two roots (D123). Apply the D59 sort to the top-level tasks under each root and separately to each set of siblings. Collapsing a branch hides rows without changing the matching task count.
- **Flat** shows each matching task once in the selected order across the entire result. Link each child to its parent job.

In both views, show progress on each parent row, such as **3 of 5 completed**. Count all direct children regardless of filtering, expansion or how much of the list has loaded. Show cancellations separately and never credit them as completions. A child returned to forecast still blocks closure. When every child is completed or canceled, the parent remains pending until explicitly closed.

### Multi-step job acceptance

Create Annual Engine Service with five pending children. Expand the parent and compare the six task IDs with Flat. Collapse the branch and verify the count stays six. Complete three children and cancel one. Expect two outstanding tasks, with parent progress showing **3 of 5 completed** and **1 canceled**. Complete the last child and verify the parent can now be closed explicitly without duplicating service credit.

## Scheduled and one-off tasks (D123)

The hierarchy of Tasks has two roots, and every job is under one of them:

- **Scheduled** has the tasks that come from a schedule, and **One-off** has all others. The top task of a job decides, and its steps stay with it. A step that comes from a schedule is under **One-off** if its job is.
- **Scheduled** comes first. The D59 sort applies to the jobs under each root by itself.
- Each root counts the tasks under it that match, as the total above the list does (D63), so the two add up to that total. A job shown only for context is not counted.
- Both start open. The whole row opens and closes a root, with the same arrow as a job. What was opened or closed is kept as for a job: for each set of filters, until the browser tab is closed. So a search shows what it finds, also if the root was closed before.
- A root without tasks says **0 tasks** and has no arrow. If nothing matches at all, there are no roots, only the message that says so. If the last task of a root goes while its button has the focus, the focus stays on that row.
- While a new filter loads, the old tasks stay open and closed as they were, and the roots have no counts.
- A closed root says **Open task inside** if the task beside the list is among those read so far. The list scrolls to it as to the task itself, but does not open it. If nothing has been viewed yet, the first task in an open root opens beside the list.

The list still loads as it is scrolled (D94). **One-off** appears once every scheduled task above it has loaded, so that it never moves down. With **Scheduled** closed it is there at once, and its tasks follow when the hidden ones have been read, in one request for up to 500. With **One-off** closed, loading stops after the last scheduled task. With both closed it stops at once, and there is no **Show more**.

Flat, History and the canceled tasks have no roots.

## Filtered task hierarchy (D63)

When applying a filter, expand the paths to matching tasks so the results are visible. Show nonmatching ancestors in a subdued but readable style with a **Context only** label. Omit branches without matches. A matching parent appears as a normal result and does not cause its other children to match.

Count and page distinct matching task IDs. The API adds the ancestor paths needed on each page, with each shared ancestor once per page. The webapp joins the pages into one list that shows each ancestor once (D94). An ancestor included only for context consumes no result slot. Keep D62 progress based on all direct children. Flat shows only the matches.

### Filtered hierarchy acceptance

Under Annual Engine Service, put two overdue tasks and one upcoming task beneath a non-overdue Port Engine Service job. Neither parent is overdue. Filter by Overdue. Expect two matches in both views. Hierarchy shows both ancestors once, with only the two overdue tasks beneath them. At one match per page, the API gives the same ancestor path on each page and a different overdue task on each, and the webapp shows that path once. Make the intermediate job overdue and verify it now counts once as a third match.

## Meter source selection (D19)

Select **Manual**, **Signal K (read-only)** or **Signal K with manual fallback** when configuring each meter. Show the path selector for the two connected modes. A vessel can mix all three modes. A meter without engine telemetry can be set up and used entirely by hand.

For a read-only feed, show the physical value, source, observation time and freshness. Omit manual current entry and **Update current meter reading** from every workflow. In meter settings, offer **Adjust offset** with a preview of cumulative usage. An outage leaves the source mode unchanged. Readings come once a day (D19), so show when the number was last reported. When it is old, add that equipment that has not run reports nothing. If the age limit is a day or less, say that it is too short. With manual fallback enabled, identify manual observations separately and keep the configured path.

### Source selection acceptance

Select read-only Signal K on one engine and Manual on another. Confirm that only the second engine allows manual current readings. On the first, apply a +100 h offset to a 920 h reading. Expect 920 h physical and 1,020 h cumulative. Receive 921 h from the path and expect 1,021 h cumulative. Backfill a prior service and verify the live value stays unchanged.

## Reminders to read a meter (D87)

Adding or editing a meter that is entered by hand, and has no reminder yet, offers **Remind me to read this meter**, every month unless changed. It adds a schedule named after the meter, for the equipment it measures. If the meter is saved but its reminder is not, say so and keep the reminder's form open.

The meter's page has **Reminder to read it**, with the schedule and when it is due. While there is none, its heading has **Add**. **Enter reading** says that a newer reading also completes the reminder. A reminder is changed, suspended or deleted on its schedule's page like any other. Its meter, and that it repeats a set time after each reading, stay as they are.

## Completion dialog (D64)

**Complete** opens a compact dialog showing the task, target and editable service date. Default to the server’s vessel date under D68. For a metered task, show the bound meter, reading, units and observation time. Prefill the [current value](#the-current-value-d88) of a meter with a Signal K path. Otherwise prefill its latest accepted physical reading when current and free of unresolved meter issues. Show cumulative usage alongside under D66. In read-only mode, present the current observation as a fixed value. Historical service entry remains available without changing the meter. Keep the displayed value stable during editing. A task on equipment whose due point no meter sets, such as a one-off repair, shows the meter the equipment uses (D84). Choose among them with **Meter** when it has several, hours first. Its reading starts at that meter's current value by the same rules, and choosing another meter starts again at that one's. Omit the meter field for work with no meter.

- If the reading is stale or under review, show the last accepted observation for reference only. Leave the service reading blank when no usable reading exists. Allow an actual reading, an explicit estimate or unknown under D15.
- Clear the automatic meter suggestion if the user changes the service date to an earlier, estimated or unknown date. Preserve manually entered values. Never infer historical service data from today's observations.
- Expand **More details** for cost and currency, performer, notes and documents. Preserve edits when collapsing or expanding. Leave the performer unset until selected. Allow linking an existing document or adding new evidence.
- **Confirm completion** submits the reviewed values and evidence links through the existing completion action. Keep D10 closure checks in force. Show success only after confirmation from the provider. **Cancel** exits without completing the task.

### A meter to read (D86)

A task or schedule can name a **Meter to read**. Its picker lists the meters that the chosen equipment uses first, under **Its own**, then all others. The task then can't be completed without the reading, so its box offers no estimate or unknown and no **Update current meter reading**.

| Meter to read | What the dialog shows |
|---|---|
| None | The meter of the equipment, as above, and optional |
| The meter that is shown anyway | That one box, required |
| Another meter | Its box in place of the one for the equipment |
| Another meter, on a schedule that counts by its own | Both boxes, each with the name of its meter |

A meter with a Signal K path starts with its current value. One read by hand starts empty, with the last accepted reading and its time beside it. For an earlier service date, ask for the time it was read. The service shows a second reading as **Also read**.

### The current value (D88)

A box for a meter with a Signal K path starts with what Signal K shows when the dialog opens, and says **From Signal K** with the time. This holds for the meter of the equipment, for a meter to read and for both boxes when there are two. It applies to today's service only. **Enter reading** starts the same way. Choosing an earlier day empties it.

- While the value is fetched, the dialog shows that it is loading, for a few seconds at most. Without an answer it opens with the stored reading and its time, as above.
- The number stays as it is while the dialog is open. Confirmed unchanged, it goes into both the service and the meter's history. The dialog says so in place of **Update current meter reading**. A number typed over it is one entered by hand (D65).
- If Signal K shows a lower number than the last reading, leave the box empty and say what Signal K shows. Ignore a difference that is rounded away on screen. While any reading waits for review, leave the box empty as well.
- If the server no longer knows the value, or the meter has a newer one that contradicts it, read the meter again. Show what changes before anything is saved.

### Completion acceptance

Open a metered task, change the date to last week and verify the automatic reading clears. Enter an estimated reading and add a performer and invoice. Collapse and reopen the details, then save. Verify the same task ID, estimated reading, selected performer and a single invoice link in history. Repeat on another task with a stale reading. Confirm without a reading and verify the usage forecast remains unknown.

## Meter update at completion (D65)

Only show this control for Manual and Signal K with manual fallback. Start the editable service field with the existing physical reading under D64. For example, if the task was due at 900 h and the meter reads 920 h, show **920 h**. Place **Update current meter reading** beside the field. Check it by default when the user enters a new actual observation for today's service. Keep it off when the value is unchanged, including when the user edits it and restores the original value. Respect an explicit opt-out while editing the form. Explain that updating the meter also affects other schedules using it.

Clear and disable the checkbox if the service date differs from the server’s vessel date, or if either the date or reading is estimated or unknown. Keep the service reading editable. Submit the choice with the completion. Report any observation held for review without presenting it as the current reading.

### Meter update acceptance

1. Test Manual and Signal K with manual fallback. Verify the field initially shows the existing reading. Accept it unchanged, then repeat on a separate task after editing and restoring the original value. Verify neither action creates a meter observation entered by hand, and that the stored reading keeps its timestamp and source. A value new from Signal K is added as such (D88).
2. Manually enter an actual reading for today. Verify the box starts checked. Change the date to yesterday or mark the reading estimated. Verify the box clears and is disabled in each case. Saving preserves the current meter.
3. With the box checked, receive a newer observation before submission. Verify the older manual observation cannot replace it. Canceling the dialog must never submit a meter update.

## Physical meter input (D66)

Where D19 allows entry, label the editable field **Meter reading** and the read-only value **Cumulative usage**. Update the calculated value as the user types. Use the same display units for both. Submit the physical reading to the provider. The preview is never an input to the offset calculation.

### Physical input acceptance

1. On a manual meter with a 2,450 h offset, enter 150 h. Verify 2,600 h cumulative. Reopen the completion dialog and verify the input still shows 150 h. Change it to 155 h with the meter update checked. Expect 2,605 h for both the current cumulative usage and the service baseline, including after a retry.
2. Backfill a service at 2,400 h before that replacement, when the offset was zero. Expect a 2,400 h historical baseline for that service and no change to the live meter.

## Service thresholds (D67)

Lead with the reading the owner can compare to the physical meter. Use the same presentation on the dashboard, Task list, forecasts and component detail. Apply the meter’s preferred display unit to all three quantities. For a combined schedule show the calendar deadline separately.

| Current physical reading | Offset | Cumulative due | Display |
|---|---|---|---|
| 150 h | 2,450 h | 2,700 h | Due at 250 h (2,700 h cumulative) · 100 h remaining |
| 150 h | 0 h | 250 h | Due at 250 h · 100 h remaining |
| 250 h | 2,450 h | 2,700 h | Due at 250 h (2,700 h cumulative) · Due now |
| 255 h | 2,450 h | 2,700 h | Due at 250 h (2,700 h cumulative) · 5 h overdue |

If the threshold predates the current counter’s range, show the cumulative threshold and overdue amount without inventing a physical reading. Keep estimated and stale indicators visible. When the current reading is missing, show a known threshold with remaining usage marked unknown.

## Vessel dates (D68)

Use the date supplied by the provider for **Today**, dashboard filters and completion defaults. Display date-only values as recorded, without converting them through browser-local midnight. Show the server time zone beside the default service date when the browser and server dates differ.

If the server date changes during editing, preserve the selected service date and recheck whether the current meter may be updated. Refresh date-sensitive views on the server’s date change and after reconnecting.

## Automatic tasks in Settings (D124)

Settings has, in this order, **Appearance**, **Automatic tasks**, **AI agents (MCP)** and **About**. Automatic tasks has the warning about a failure (D72), the switch with what it does, the last successful check, **Preview**, **Run now**, **Raise the priority of overdue tasks** (D125) and, as its last part, **Past runs**. There is no other page for it. Its old address, `#/settings/generation`, leads to Settings.

What a preview found, and what a run did, opens in a dialog that is titled **Preview** or **Result**. So does the run that turning the switch on starts. On a phone the dialog fills the screen. It scrolls inside, closes with Escape and its button, and gives the focus back to what opened it. Its links lead to schedules and tasks, and Back from there returns to Settings.

**Past runs** looks like a part of that group, with a heading one level below it, and not like a section of the page. It starts closed, and the browser remembers when someone opened it (D118). While it is closed only the number of runs is read. **See past runs** on the dashboard, and the way up from a run that was opened from a bookmark, lead to `#/settings?show=runs`, which opens the section and scrolls to it. Whoever looked at a run and goes back finds Settings as they left it.

**Raise the priority of overdue tasks** takes a number of days, and is saved like how long runs are kept. An empty field shows **Never**. Refuse 0 with a message beside the field, and never turn it into 1. Say in one sentence which tasks it is about. An account that may only read sees the number.

## Nightly reconciliation (D69)

Show the fixed schedule as **12:05 AM** with the server time zone beside the automatic generation switch. Provide no time picker. Say that the meters connected to Signal K are read first, and while generation is off, that they are read every night either way. When a forecast becomes due before the nightly run, keep it visible under D52 until the corresponding task appears.

## Manual reconciliation (D70)

Place **Preview** and **Run Now** below the generation switch. Both work whether generation is on or off (D124), and neither changes the switch. An account that may only read has Preview and no Run Now.

While generation is off, Run Now first reads the meters and counts, as turning it on does. If the run would create tasks or bring some back, ask: say how many, that past service should be entered first, and that automatic tasks stay off, so that nothing is created by itself afterwards. If there would be none, run without asking and say so. Ask all the same if some meters are missing, because their readings can arrive during the run. While generation is on, never ask. If the meters cannot be read, say that no tasks were created. Someone who leaves before the question appears is told the same, and is not asked elsewhere. **Run now** in the warning on the dashboard asks in the same way.

Say that Run Now reads the meters connected to Signal K first. While it does, which takes up to 20 seconds, show that instead, with the button busy. If some meters could not be read, or not in time, or have never had a reading, say so with the result. While generation is on, add that their schedules are checked again if a new reading arrives. While it is off that holds only for a meter that is still being read. For any other, such as one that never had a reading, say to choose Run now again once it has one. Someone who leaves the page meanwhile gets a brief message with the outcome. The warning on the dashboard also shows that the meters are being read, and a brief message when the run succeeded. After another failure the warning stays.

Turning automatic tasks on reads the meters twice, in the same way and with the same message. It first reads them before counting, so that the confirmation shows what the run will do, and says there if some are missing. After **Turn on** it reads them again, since the question may have been open for a while, and shows the result of the run. If the request to read the meters fails, say that automatic tasks are still off. Someone who leaves before the question appears is told that automatic tasks are still off, and is not asked elsewhere. Someone who leaves after it gets a brief message with the outcome.

Show the evaluation time and distinguish proposed actions from committed results. Group tasks by create, reactivate, raise to High (D125) or reuse. Show future forecasts and skipped definitions with reasons. Link to affected definitions and existing tasks. A preview must leave the last actual run summary intact.

### Manual reconciliation acceptance

With generation enabled, preview a due service before the nightly run. Record that service from another client, moving its next deadline into the future. Select Run Now and verify the result reflects the new forecast with no obsolete task created.

## Reconciliation history (D71)

In **Past runs** in Settings (D124), show the vessel-wide retention period in days. Below it, list actual runs newest first with their trigger, time, outcome and task counts. Show the newest 10 at first, and more with **Show more**. Open a run to inspect the tasks affected, skipped definitions and reasons, and any errors. Distinguish a successful run with no work due from a failed run. One that only raised priorities is **Succeeded**, without **no new tasks**.

When shortening retention, explain that older summaries will expire and that service history is unaffected. Keep the last successful evaluation time visible even if the associated summary has expired.

## Generation warning (D72)

Show **Task generation failed** on the dashboard with the time of the latest failure, a short explanation and a link to generation history. Explain that outstanding tasks may be incomplete. Keep the warning visible across reloads and reconnects until the provider reports recovery. If the underlying summary has expired, retain the warning without a broken record link. Keep ordinary skipped definitions in the setup and data quality views.

## Retry progress (D73)

Show the next retry time and attempt number in the generation warning, for example **Retry 2 of 3 at 12:35 AM**. After the final failure, show that automatic retries are exhausted. Keep **Run Now** available. Remove the retry time when no retry is pending. While generation is off, say that nothing is checked again until someone chooses Run now or turns it on (D124).

## Service history exports (D74)

Offer **Export CSV** and **Export PDF** from History. Use the same selection across formats and include matching records that have not loaded yet.

- CSV provides one row per completed task with a stable task ID and labeled columns. Preserve commas, quotes, line breaks and non-ASCII text in notes and names.
- PDF provides a printable maintenance log with the vessel name when available, service dates, equipment and work performed. Keep undated services in a separate group. Show any cost totals separately by currency.

Verify that a multi-page export contains every matching task once, including a service linked to several documents.

## Supporting documents (D75)

Offer **Include supporting documents (ZIP)** when exporting CSV or PDF. Leave the report available as a standalone download. When ZIP is selected, show how many distinct files will be included and identify external references and unavailable uploads separately. Make clear that shared invoices are included in full and can describe other work.

Include a readable index with the service IDs, document titles and relative file paths inside the archive. Distinguish reference-only documents from missing uploads. Verify that the report and included files open without a connection to the vessel.

## Documents of tasks and equipment (D89)

The page of a task has a **Documents** panel, and so does that of a completed service, an incident and a unit. **Add** in its heading has three ways. **Add a file** uploads one, such as a PDF or an image, or takes a photo on a phone or tablet, and links it at once. **Write a note** does the same with a text that is written there. **Link an existing one** picks from the index. Each document can be viewed or opened there, with a button that [says what it opens](#reading-documents-d29). The buttons of a list are all as wide as the longest of their names, in any font, so that they line up and a short name alone never keeps one beside its document while others go below theirs. On a small phone with large text a name can take two lines, so that the button to remove a document stays on the screen. Removing a link asks first and keeps the document. If a document was stored but its link was not, as when its dialog was closed during the save, say so for each and offer to link it or leave it out. A canceled task shows its documents without changing them.

**Add task** has the same choices under **Documents**, saved together with the task. The completion dialog names what the task has already and does not offer it again.

The details of a unit list its **Documents** below its service history:

1. The manuals of its model
2. The documents that are linked to the unit itself (D128)
3. Documents of open work, then of work back in the forecast
4. Those of completed work, the latest service first and undated ones last
5. Those of canceled work
6. The manuals of its subcomponents, and the documents linked to them

Each document is one row, however many reasons it has to be there. It names up to three and counts the rest: **Manual for this model**, **Linked to this unit**, the same for its subcomponents by name, or the work it is linked to with the date and, for a subcomponent, which one. Show ten at first, then all. If one that was just added is beyond the tenth, show all at once. **Include subcomponents** applies as elsewhere (D57). A system or location lists the documents of its own work.

**Add** links to the unit itself, with or without a model, installed or retired. Only a row that is linked to the unit itself has a button to remove that link. The row stays if there is another reason for it. The page of the document lists its units under **Used by**, says if one is retired, and can remove each link. A unit with documents of its own can't be deleted until their links are removed.

### Task document acceptance

Take a photo of a leak and add it to an open task on the port engine. Find it under **Documents** of the engine. Complete the task with an invoice. Expect both documents in the history and on the engine. Undo the completion and expect only the photo on both.

### Unit document acceptance

On a unit without a model, add a photo of its label, write a note and link a document that is there already. On a unit whose model has a manual, link that manual to the unit too, and one paper to a subcomponent. Expect the manual first, once and with both reasons, then the unit's own documents, those of its services, and last that of the subcomponent. Remove the unit's link to the manual and expect it to stay. Replace the unit and expect its documents on the old one.

## Adding a document (D29, D113)

**Add document** on the Documents screen opens a menu: **Upload a document**, **Write a note** and **Add an external reference**. The first and the last open one form, with **Upload a file** or **Kept elsewhere** chosen, and it can still be switched there. Elsewhere, as on a task, a button opens that form at once.

**Type** is a list of the usual types and all that are in use, in every form that describes a document. **New type…** at its end opens a box for the name. If that is in the list already, in any capitals, that type is used. Any other spelling is another type. A text written here starts as **Owner notes**.

## Finding a document (D96)

The search box of Documents looks in the title, type, file name, location and edition. **Types** adds a choice of one or more types. A document is listed if it matches the text and has any of the chosen types.

- Offer only types that a document has, each once however it is capitalized, with the number of documents that the search text finds. A chosen type that finds nothing stays in the choice, so that it can be taken back.
- Show each chosen type above the list, removable by itself. **Clear filters** clears the search text too. The focus goes to **Types** when a filter is removed or the choice is closed.
- The address names each type in a `type` of its own, so a type can hold any character. If no document has it, say **not in use** beside its name.
- When nothing matches, say so and offer **Show all**.
- A document that the filters leave out still opens from a link. Beside it, the list says that the open one has another type, names someone else or does not match the search.
- When the form that adds a document finishes, the new one is in the list. If the search text, the types or the person would hide it, clear that one. When a change to a document takes it out of the list, say so when it is saved.
- Removing a document keeps the filters as long as they find another one.
- **Person** beside **Types** chooses one person or organization (D98). It offers those that a document names, with how many the text and the types find, and **Nobody named** for the documents that still need someone. The address has the ID in `person`, or `none`. The counts of **Types** are then of that person's documents.

## Who a document is from (D98)

A document can name one person or organization in **From or with**: who it is from, or who the emails in it are with. The form that adds a document and the one that edits it have the same choice as **Done by**, which can also add someone new. The page of the document shows the name as a link to that person. Leave the line out when nobody is named.

The page of a person has a **Documents** panel under **Services done**, with the number, the first ten by title with their type, and **See all** to the Documents tab with that person chosen. It lists only documents that name them. A document of their work can be from someone else, so do not add it here or hint at it. The list of people counts documents too. **Remove** says how many documents name them.

| Where a document is added | **From or with** starts as |
|---|---|
| Documents, or an open task | Blank |
| A completed service | Who did it |
| **Complete**, **Record past service** and **Correct details** | Who did it, as the form has it now |

Say under the field that it is who did the work. If **Done by** changes before the service is saved, every document added in that form follows, unless someone chose its person or changed it elsewhere meanwhile. The list in the form shows at once who each will be from. The documents themselves change only with the service, as part of the same save, and not at all if the form is cancelled or the service refused. A message that stays until closed names and links every document that could not be changed, also when the form is gone by then. Linking one that exists leaves its person alone.

## Reading documents (D29)

An uploaded Markdown document, image or PDF has a button to view it wherever another file has **Open file**. Its name says what there is to see (D129):

| Button | Opens |
|---|---|
| **View Image** | An image that this browser can show |
| **View Note** | A Markdown document whose text ShipKeeper keeps (D113), whether it was written here or uploaded, also a read-only one |
| **View Document** | A PDF, or a Markdown file that is too large to be kept as a text or is not UTF-8 |

It opens in a dialog with a link to download the original. The file's media type decides what it is, or else the end of its name, because browsers often upload Markdown and less common images as plain text or without a type. Web links keep **Open link**, whatever they lead to.

The dialog fills the screen on a compact layout. Treat every file as untrusted, and never fetch anything it refers to except images uploaded to ShipKeeper ([below](#links-and-images-in-a-document-d93)). Print the whole document, not only the part in view.

Markdown:

- Read it in UTF-8, in UTF-16 with its mark, or else in the encoding of old Windows programs, as the server does. The browser alone would take everything for UTF-8.
- Long documents scroll inside the dialog. Wide tables and code scroll by themselves.
- HTML is shown as text, except that line breaks work. Comments are hidden, except in code or when they never end. Web, email and telephone addresses become links that open in a new tab. Links to headings and footnotes move within the dialog, and links to ShipKeeper's own pages open in the app.
- Show the description of any image that is not in ShipKeeper instead of the image.
- Offer only the original when the file is larger than 1 MB.
- The text can change while it is open, so its digest is part of what the app remembers it by.

The formatter is `markdown-to-jsx`. It makes React elements, never HTML strings, has no dependencies of its own, and is fast enough for long manuals on a phone. It loads when the first text or its preview is shown, so it adds nothing to the start of the app.

Images:

- Fit the image to the dialog, the right way up. The **Zoom** slider enlarges it from there, by the same factor at each step, and shows the level. 100% is full size, where each pixel shows, and has a mark on the slider that no step skips. It goes on to 400%, to read a serial number in a small photo. **Fit to window** and **Full size** each take one press.
- Choosing a spot in the image shows it at full size with that spot in the middle. Choosing the image again fits it. Move around by dragging, scrolling or with the arrow keys. What is in the middle stays there while the zoom changes and when a tablet is turned.
- An image that fits at full size is not enlarged until someone asks. It then has **Enlarge**, to 300%, instead of **Full size**.
- An SVG drawing stays sharp, so it always fills the dialog. It has no pixels to count, so 100% is what fits. **Enlarge** makes it three times as large, or shows it at its own size if that is larger, also after a tablet is turned. The slider goes to three times that.
- Pinching with two fingers or on a trackpad changes the same zoom, around the fingers or the pointer (`pinch.ts`). Over the image it replaces the browser's own zoom, also with Ctrl and a mouse wheel. Elsewhere in the dialog the browser's zoom still works, and once the page itself is zoomed it works everywhere, so that there is always a way back. Two fingers have to start together: once one is moving the image, a second does nothing until both are lifted. The browser does not allow more, unless the app gives up its smooth scrolling.
- The title is the image's description for a screen reader. The image has a white background, because a drawing may be black lines on nothing.
- Show what can be read of a damaged image, and say that part may be missing. Safari cannot tell, so there it only looks incomplete. An image of which nothing can be read gets a message instead.
- A download that brings nothing for 30 seconds has failed. A slow one may take as long as it needs.
- An image only ever goes into an `<img>`, which runs no scripts and loads nothing else. It gets one of the types in `lib/files.ts`, never the one the file claims. An SVG gets a `data:` address, because from a `blob:` address it could run scripts as ShipKeeper when someone opens it in a tab of its own.
- HEIC and TIFF open in the dialog only if the browser says it can show them, as Safari does. Elsewhere they keep **Open file**, and the document and the upload form say why. They are not converted, because a converter is large.
- Offer only the original above 60 MB or 120 megapixels. A browser needs four bytes for each pixel, so a small file can still exhaust a tablet.

PDFs (D95):

- The browser's own viewer shows the PDF in a frame, which takes all the room in the dialog. Turning pages, zooming and searching belong to the viewer. **Open in new tab** gives it the whole window.
- Only a browser that shows all of a PDF inside a page gets the dialog (`showsPdf`). Elsewhere **Open file** opens a new tab. Chrome on Android says that it cannot. An iPhone or iPad says that it can, but shows only the first page, so it is recognized by a style that only its browsers know. A small window on a computer still gets the dialog.
- Only a file stored as exactly `application/pdf` goes into the frame, because the server sends nothing else as a PDF. It puts anything else in a sandbox. A name that ends in `.pdf` is not enough. The server sends the type along and forbids guessing, so a web page that claims to be a PDF only gives an error in the viewer.
- Before the frame opens, the app asks for the file and reads only the start of the answer. Without that, a missing file would show the server's bare JSON.
- The app cannot see keys that are pressed inside the viewer. Escape there does nothing, so **Close** always stays in view. Tab leaves the viewer for **Close**.
- A link inside a PDF belongs to the browser. In Chrome it leaves ShipKeeper in the same tab, and Back opens the PDF again. Unlike a link in a Markdown document, it can lead to a form.
- A browser cannot print a frame as part of the page, so a printout of the dialog says to use a new tab.

### Previews (D117)

The page of a document starts with its description. A Markdown document, an image or any other text file has a **Preview** panel next. **View** at the lower right opens the viewer, as the [button at the top](#reading-documents-d29) does. There is one viewer, and closing it gives the focus back to the button that was used, which is **View** after a click on a thumbnail. PDFs, videos, all other files and external references have no such panel.

Markdown (`MarkdownStart`):

- Show up to seven lines, as they wrap on the screen, formatted like in the viewer but closer together. Headings, lists, tables and code all take whole lines of one height, so the last line is never cut through. A row of a table is one line, unless a cell has line breaks of its own. What does not fit in it ends in an ellipsis or is left out on the right.
- An ellipsis at the end of the last line says that there is more.
- Links are plain words, and images are named and never loaded. Nothing in it takes the keyboard.
- Only the first 4,000 characters are formatted, without comments and with the addresses of its links, so a long manual costs no time (`startOf` in `lib/markdown.ts`).
- After an edit, the text before it stays until the new one has arrived.
- A Markdown document that is kept as a file has a preview too, without **Edit text** and **Versions**.

Other text files (`isPlainText` and `textStart` in `lib/files.ts`):

- Show up to seven lines exactly as written, as the text of a `<pre>`. Nothing in them is read as Markdown or HTML. A long line wraps.
- A text type or a usual name makes a file a text, such as `.txt`, `.csv`, `.log`, `.json`, `.xml` or `.yaml`. Images, sound, video and formatted text such as RTF are not, whatever their name is.
- Read only the first 16 kB, and then end the download. A log can have hundreds of megabytes.
- Read UTF-8, UTF-16 with its mark, or else the encoding of old Windows programs, as the server does. If the file turns out to hold no text, say so.
- These files have no viewer. The button at the lower right is **Open file**, the same as at the top.

Images: a thumbnail at most 125 px high and never wider than the panel, in its own proportions. Only a drawing is enlarged. It is the stored file, so it is downloaded as for the viewer, which then has it already. One above 30 MB or 50 megapixels, or a drawing above 2 MB, is shown only in the viewer, and the panel says so. Opening a page must not take that much memory by itself. A click or tap on the thumbnail presses **View**, and the second click of a double click does nothing. The thumbnail is no button of its own, because **View** is right below it for the keyboard and screen readers.

Both keep their place free while they load, so that the page does not move. How many lines a short text needs is only known once it is here, so below one the page can still move a little.

If a text is empty or blank, or has nothing but comments and link addresses, or if a file is above the limits of the viewer, damaged beyond reading or cannot be loaded, say so in the panel and leave out its button. Offer to try again where that can help. Leave out the panel if the page says already why the document cannot be shown: its file is missing, or this browser cannot show such an image.

### Editing a document (D114)

For a Markdown document whose text ShipKeeper keeps (D113), the **Preview** panel also says when the text was saved last and by whom, or that it is read only. **Edit text** is there only while the document can be edited. **Versions** is there for everyone. The **Read only** switch is in the form for the description, and in the one that adds a Markdown file, where it is on. **Write a note** under **Add document** starts a new one, which can be edited.

- The editor fills a phone's screen. The text scrolls by itself, so that its buttons and **Save** stay in reach. Every button is at least 44 px high.
- It opens formatted. **View source** shows the Markdown, and **View formatted** goes back. There are never two panes.
- Before the formatted view is shown, `looksAlike` compares the text with what the editor would write, as the viewer would show both. If they differ, open the source and say why. Do the same when someone returns from the source.
- Save the text only if somebody changed it. Taking a change back is no change.
- **Photo** offers the pictures in ShipKeeper and adds a new one. Any other image is a grey box, and nothing is fetched for it.
- Escape closes a menu of the editor and never the dialog. A link closed that way stays closed until the caret leaves it, its form is opened or someone presses on the text.
- The pop-ups of the editor lie over the dialog, and all of each stays on the screen. The ones for a link stay by the part of the selection that can be seen (`popups.tsx`). A `FormDialog` ends its opening without a transform, because one would cut them off at its edges.
- If someone else saves meanwhile, show what they changed, and let the person keep their own text or take the newer one. Both stay in **Versions**.
- An optional line says what was changed. It is shown in the list of versions.

**Versions** lists them with the latest first: when, who, “an agent” if it came over MCP, and the comment. One opens with what it changed, by word within a changed paragraph, or with its whole text. **Restore this version** asks first and saves the old text as a new version.

The editor and its styles load when someone edits. That is about 250 kB to download, which is more than the rest of a page.

### Links and images in a document (D93)

A Markdown document can link to ShipKeeper's own pages, and show images that were uploaded to it:

```markdown
[Shaft leak](#/documents/<id>)
![Shaft leak](#/documents/<id>)
[Repack the gland](#/tasks/<id>)
```

**Copy link** on a document's page copies the first form for any document, or the second for an image, with the title as its text. Over plain HTTP, where browsers have no clipboard API, it copies the older way. If the browser refuses that too, a dialog shows the link to copy by hand.

Addresses:

- `#/` starts an address in the app, as the address bar shows it after `/signalk-shipkeeper/`. `#name` is still a heading in the document. The full address counts too if it opens ShipKeeper on the server the browser is using, in whichever way it is written. An address on that server that ends in one of ShipKeeper's forms, such as `#/tasks/new`, stays text whatever comes before the `#`. ShipKeeper can't recognize the same server under another name, such as its IP address, so there it is an ordinary web link that opens in a new tab, even to a form. A form still saves nothing until someone does.
- Only pages that show something can be linked to. Forms cannot, such as those that add, edit, retire or replace something. An unknown address, or an ID in another form than ShipKeeper's, stays text. The address is built anew from the page, the ID and the filters that were understood (`shownPage` in `app/router.ts`).

Following a link:

- It goes to the page as any other link does, so the breadcrumb and Back work. Choosing an image does the same for its document. If the document can be viewed in the app, the viewer opens over its page at once, with **Back to** the text it came from. That is for screens without a browser's own buttons.
- Going back opens the text again at the same place, with the focus on the link. The open document is kept with the page in the browser's history (`Reading` in `app/router.ts`), so a reload opens it again too. Closing the viewer forgets it.
- A link to the page right beneath the dialog closes the dialog. A link to the document itself goes to its top.

Images in the text:

- Each has a frame of a fixed shape, four wide and three high, with the whole image inside. The size of an image is not known before it has loaded, so this keeps the text from moving. Nothing but a drawing is enlarged.
- An image loads when it is less than half a screen away. Its download stops if it is passed before it arrives. Once loaded, it stays until the dialog closes. No more than two download at a time, here and in the viewer, because a browser opens few connections to one server.
- The limits, the formats and the way an image is shown are those of an image opened by itself, as below.
- Show the description and the reason if the document is gone, is kept elsewhere, is not an image, is too large or damaged, has lost its file or cannot be loaded, or if this browser cannot show its format. Link to the document if there is one, and offer to try again where that can help. The frame keeps its size, and a long text scrolls inside it. After **Try again**, the outcome is announced and the keyboard keeps its place.
- The description is the image's name for a screen reader. Without one, use the document's title.
- An image inside a link follows that link.
- Print the images that have loaded, and the description of the others.

## Incidents (D115)

**Incidents** in the menu lists what went wrong, beside one of them. Open ones come first, then those being watched, then closed ones, the latest first in each. The search box looks in titles, what is involved, what happened, causes and notes. **Filters** has the status and one unit, system or location, with everything beneath it. On a phone it is under **More**.

**Log incident** is there, on the dashboard and on the page of a unit, system or location, which it then names. It is for the moment something happens, so only the title is needed. The date and time aboard are filled in and can be changed, but not to a time that is still to come. An empty time means that only the day is known. It has a plain text box, so that nothing large has to load.

The page of an incident has, from the top:

1. **What happened**: status, when it started, what is involved, and the short text
2. **Cause**, with how certain it is
3. **Still to do**: its tasks that are not done. **Add** in its heading has **Add a task** and **Link an existing one**. A task that is added here starts with the unit, if only one is involved, and leads back to the incident
4. **Notes and repairs**: its notes and completed tasks in one list, the newest first. They go by the day they are about. On one day the work is above its notes, and what was entered last is on top. Undated ones come last. Choosing a note opens its text in place, with **Edit**, **Versions** and **Title and date**. The last one can also move the note to another incident, or delete it
5. **Documents**, as on a task (D89)

- A note opens in the [editor](#editing-a-document-d114) of documents, and has the same versions. Links and pictures in it work as in a document (D93).
- Closing an incident with open tasks says how many there are, and goes on. Choosing **Unknown** says that the text of the cause goes, because it has no versions.
- A completed task or service that was linked by mistake can be taken off, like an open one.
- What is being written in a note stays open if someone else moves or deletes the note or the incident meanwhile.
- After **Add task**, the task and its link are saved one after the other. If the link fails, the page says that the task is there and offers to link it again.
- Deleting one says how many notes go with it.
- The dashboard starts with the open and watched incidents. Without any it shows only the heading with **Log incident**.
- A unit, system or location lists its incidents above its documents. **Include subcomponents** applies. A task or service lists those it belongs to, and shows nothing if there are none.

## Beside the chart (D126)

A chart plotter such as Freeboard-SK can show ShipKeeper in a panel. The wrench on its toolbar opens it, with the number of critical open tasks on it. The panel is made for one thumb at 359 px, the width of the drawer of Freeboard-SK on a phone. On larger screens the drawer has 390 px. It is no smaller copy of the app. What it leaves out is in the full app, which **Open ShipKeeper** shows in a window over the chart.

| Tab | Its list | Its rows |
|---|---|---|
| **Tasks** | Outstanding tasks by priority, severity or due. The order is the one that Tasks remembers (D59, D61) | What it is for, what matters about its due point, severity and priority. The round button completes it. A job has one row, which says how many steps are done and whether one is overdue or due. Its button leads to the steps |
| **Incidents** | Open and watched ones, the latest activity first. **Show closed incidents** adds the others | Status, what is involved and the latest activity. The round button closes it, and **Note** adds a note |

- At the top of each tab, **Add new task** or **Add new incident** and **Open ShipKeeper** have half of the width each. An account that can't write has only the second, and a plotter without windows only the first.
- **Search** takes the place of the order. It finds steps too, and shows their job. In Incidents it finds closed ones as well.
- A row opens the details over the list, with **Back** at the top and what can be done at the bottom. The list keeps its place. The details link to the same record in the full app.
- The page of an incident lists **Notes and repairs** in the same order as [the full app](#incidents-d115). Only the newest note starts open.
- The panel opens on the tab that was used last.

Forms fill the panel and ask before entries are lost:

| Form | At first | Under **More details** |
|---|---|---|
| New task | What needs doing, what it is for, priority and severity. Only the first has to be filled in | Due date, description |
| New incident | What went wrong, date and time, what happened, equipment and places. Only the first has to be filled in | |
| Complete task | The service date and the readings, by the same rules as [everywhere](#completion-dialog-d64) | How well the date is known, performer, cost, notes |
| Close incident | Whether it is over or only watched, the cause, an optional note, and how many of its tasks are open | |
| Add note | The text, and a title that is filled in | |

There are no documents and photos in the panel. A task whose schedule waits for a review (D25) can't be completed there, and links to the review.

### The panel as a guest

- It follows the plotter's theme, and is dark while the plotter's night mode is on. Without word from the plotter it follows the device. It never changes the theme of the full app.
- What was typed stays while the panel is closed or another one is open. Meanwhile it has no connection to the server. It reads everything again when it is shown.
- Nobody signs in here. The panel uses the account of the plotter, says so if there is none, and says if that account may only look.
- The browser's history belongs to the plotter, so the panel adds nothing to it.
- If the window for the full app is open, **Open ShipKeeper** brings it to the front as it was left. A link to a record goes to that record there. If the panel leaves less than 340 px beside it, as on a phone, it closes to make room.
- The close button of that window only puts it away, because no page can ask about entries then. An app with entries stays as it is and comes back with the window. Any other is unloaded, and opens at the same page the next time.
- In a plotter's window the browser blocks downloads, new tabs and PDFs. The full app then says so when one is chosen, offers no viewer for PDFs, and asks in the page itself before someone leaves a form with entries.

### Panel acceptance

1. In a plotter, compare the order of the list with Tasks in all three orders. Complete a task with a reading, one that asks for a reading, and a job after its last step. Compare the records with the same work done in the full app.
2. Log an incident with only a title, add a note to an older one and close it with a cause and a note. Expect the last one touched at the top each time. Lose the answer to the closing, and expect one note.
3. Type into a form, hide the panel, change something elsewhere and show it again. Expect the entries, the change and one connection.
4. Type into a form of the full app in its window, close the window and open it again. Expect the entries. Send the window to another record, and expect to be asked.
5. Repeat with a plotter that has only panels and buttons, with a read-only account, signed out and without a connection.

## Document selection (D76)

Show one checked row per distinct eligible document, with or without a ZIP, because the report names them too. Identify the linked services so that the effect of excluding a shared invoice is clear. Recalculate file and reference counts as the selection changes. Keep the selection for this export only.

Exclude unchecked document references from the report and index as well as the files. Explain that this leaves service notes and costs unchanged. Selecting no documents must never restore the default selection on submission.

## Export privacy (D77)

Provide four independent checkboxes for **Costs**, **Notes**, **Assignees** and **Performers**. The ZIP index says who each document is from only while both **Assignees** and **Performers** are selected (D98). Start each export with all four selected. Preserve the choices when switching formats or adding a ZIP within that export. With **Costs**, the PDF says what jobs cost that these services are part of but that are not in the export, without naming them, and the last column of the CSV says which services are part of a job with a cost, and whether that job is in the file (D121). The dialog says what the chosen format does.

Explain that excluding a field does not redact mentions in other text, document titles or attachments. When exporting a ZIP, remind the user to review the original documents and deselect any sensitive files under D76.

## Export scope (D78)

Show the number of distinct completed services beside each choice before export.

| Scope | Included records |
|---|---|
| Entire history | All completed services, including undated entries and work on retired equipment |
| Filtered results | Every match for the active History filters, including those not loaded yet |
| Selected records | Only the services checked by the user, identified by task ID. [Picking them](#picking-services-for-an-export-d99) comes first. |

Keep the selection while the list is scrolled, sorted or filtered. While services are picked, **Select all** has the number of matches beside it, and selects every one of them. It loads those that have not loaded yet first, and if that fails it selects nothing and says so. A service added afterwards is not selected, and the box shows that not all are. Allow users to review or clear the selection. With nothing selected, offer **Select services in the list** in place of **Selected records**. Recalculate eligible documents when the scope changes. Preserve explicit exclusions for documents that remain eligible.

### Picking services for an export (D99)

The history has no check boxes while someone reads it, and the entries use that room.

- **Export** opens the dialog. **Select services in the list** closes it and starts picking. Each match then has a box, and **Select all** is above them.
- While picking, a bar shows how many are selected, with **Export selected**, **Review**, **Clear** and **Cancel**. It stays when nothing is ticked, when no service matches and when the list cannot be loaded. On a phone it stays at the top of the screen, unless it would take more than a third of it, as with very large text. With nothing ticked only **Cancel** works. The others can still be reached with the keyboard, and say what is missing.
- **Cancel** hides the boxes and clears the selection. With more than three selected it asks first.
- An export keeps the selection and the boxes, whether it worked, failed or was canceled. Once all that is selected has been exported, **Cancel** is called **Done** and does not ask.
- Keep the format and what was left out in the dialog before picking, until an export works or picking stops. If a file left something out, the dialog says next time that everything is included again.
- Filters, the order, the view, an open service and other screens change nothing about picking. A reload or another account ends it.
- What is being read stays where it is on the screen when the boxes come or go, although titles can wrap differently beside a box. That includes a reload. At the start of the list, the entries move down for the bar and **Select all**.
- **Clear** also calls off a **Select all** that is still loading.
- The focus goes to the bar when picking starts, and back to **Export** when it stops. Closing the export dialog or the review returns it to the button that opened it. What has the focus is never beneath the bar. Both are announced. On a phone, the page scrolls until the bar is at the top, with the list below it.

## Service history

List completed instances by service date, newest first, followed by the Undated group. Break ties by recorded time and task ID, with each step after its job (D97). The dashboard’s Recent activity shows the first services of Flat in this order, and its link opens Flat. To find what was entered last, such as an old invoice, order by **Newest entry first**. Keep the service date distinct from the recording timestamp. A row that was found by its description or notes shows that text around the words, because nothing else in the row would say why it is listed (D100). Support searching by title, target, description and notes, filtering by component scope, category, party role and service dates, and opening the original task and evidence.

Offer separate actions for correcting details, undoing a mistaken completion and creating a follow-up. Show the revised due points before resolving a D25 conflict. Correcting a service never creates a second service. A historical entry starts with unknown date and reading, independent of today's completion defaults.

### Correcting what work was for (D122)

**Correct details** starts with **For**, the same choice of units, systems, locations and the vessel as when a task is added. Retired units are among them and marked.

- The unit that replaced another often has its name. When the chosen unit is retired, or shares its name, its model, serial number and place are below the field. The page of a service says whether its unit is retired.
- For work from a schedule, a sentence takes the place of the field. It names the schedule and what the work stays with. The text beside the button names only what can be corrected.
- The reading stays when the equipment changes. If its meter is not one that the new equipment uses, the form says whose meter it is, and nothing is changed for the owner. A retired unit counts as using what its replacement uses, because the meters moved there. Without a schedule any meter can be chosen, with those of the equipment first, or none.
- The message after saving says what the service is for now. The list beside it can be filtered by the old unit, and then no longer has the service, which stays open.
- If someone else corrects the service meanwhile, **Keep my edits** keeps the equipment that they chose, unless both changed it. What was typed also stays while the counters of another meter load. Only a reading that was typed for one meter is cleared when the service has another one now, and the form says so.

The edit form of a finished task has its title, priority, severity, category, assignee, description and notes. It leads to the service for the rest. Work from a schedule has no title there. If a task is finished while its form is open, every field stays with what was typed, and saving says what can no longer change.

## Jobs with steps in History (D97)

Offer **Hierarchy** and **Flat** on every layout, as in [Tasks](#multi-step-jobs-in-tasks-d62). Start in Hierarchy. The address keeps the view. Changing it keeps the filters, the order, the selection and the totals.

- **Hierarchy** puts steps beneath their job, whatever their dates. Apply the order to the jobs and separately to the steps of each. A job is where its own date or entry puts it, and with no date it is under **Undated**. Every job starts closed, at every level, and can be opened. With a search or a filter every job starts open, so that whatever was found is in sight. What someone opens or closes stays that way, also after a reload. Each set of filters has its own, so the list is as it was left once a search is cleared.
- **Flat** shows each service once in the chosen order. By service date, a step comes right after its job when they have the same date, or both have none. By entry, the order is strictly that of the entries, so a job entered before its steps comes below them. If its job has another date, was canceled or is still open, the nearest job above that one with the same date counts. Name the job on each step.
- A job is shown for context when it does not match the filters, or has no service because it is open or was canceled. It is subdued and labeled **Context only**, with its date or state but no cost. It is in no total and has no box. If it was selected before the filters changed, it says **Selected**. An open or canceled job is where its first listed step is, and its link leads to the task. While it is closed, it says **Services inside**.
- While services are picked (D99), each box selects the service beside it and nothing else. **Select all** takes every match, also in closed jobs. A closed job says how many are selected inside it.
- When the service that is open beside the list is in a closed job, mark that job and say **Open service inside**. Scroll to it as to the service itself, but do not open it.
- Exports are always in the order of Flat.

Show progress on each job in both views, as in Tasks. A step names its job for screen readers in the hierarchy too, where others see it from the indentation.

## History date filters (D79)

Offer **From** and **Through** for the service date. With either date set, show **Include undated records**, initially unchecked. Preserve the selection while scrolling, sorting or opening a service and returning. Clearing both dates restores all otherwise matching services and resets the checkbox for the next date filter.

Show qualifying undated services under **Undated**. Keep estimated dates labeled in their calendar position. Use the same result for the count, cost totals, filtered export and list of supporting documents. Changing the date filter never edits a record.
