# ShipKeeper setup toolkit

Build your vessel's maintenance records in a private copy of ShipKeeper on your own computer, the **sandbox**. Look them over there in the real webapp, change what you like, and run the setup again as often as you need. Then send the records to the boat. Usually that is done once, and the setup has done its job.

It is made for an owner working with an AI agent. The agent reads your surveys, manuals and invoices and fills in one file. You answer its questions and review the result. The interview itself is described in the setup skill, in [skills/shipkeeper-setup](../skills/shipkeeper-setup/SKILL.md).

Nothing is written to the boat until you approve a plan that names it.

## Install

You need Node.js 22.13 or later on macOS or Linux. Install the toolkit and a Signal K server for its sandbox on your own computer:

```sh
npm install -g signalk-server signalk-shipkeeper
shipkeeper-setup --help
```

Use the same version of ShipKeeper as the boat. To get a particular one, add it to the name, as in `signalk-shipkeeper@0.10.0`. If you already have a Signal K server somewhere else, set `SIGNALK_SERVER_DIR` to its directory instead.

To run the toolkit without installing it, always name the package:

```sh
npx --package=signalk-shipkeeper shipkeeper-setup --help
```

Plain `npx shipkeeper-setup` would look for a package of that name, which is not this one.

## Try the example

Everything about your boat lives in a private folder of your own, the **workspace**. Keep it out of any shared or public repository. The [example](example/) shows how one fits together:

```sh
cp -R "$(npm root -g)/signalk-shipkeeper/toolkit/example" ~/my-boat
cd ~/my-boat
shipkeeper-setup sandbox start
shipkeeper-setup validate
shipkeeper-setup populate
```

Open the address it prints to see the example in the webapp. `shipkeeper-setup sandbox stop` stops it.

## Set up a new installation

1. `sandbox start` runs a Signal K server that only this computer can reach. It has its own port and records, no sensors and no automatic task generation.
2. Fill in `setup.json`. See [below](#setupjson).
3. `validate` lists every problem at once. It writes nothing.
4. `populate` applies the file to the sandbox. Run it again after every change. It writes only what changed.
5. `gaps` lists what is missing or doubtful.
6. Look through the webapp and correct anything there if you like. `populate` reports your corrections and never overwrites them.
   Some corrections to `setup.json` can't be made in records that exist already, such as a typing mistake in `currentReading`. `populate` then says what to do. Usually that is `sandbox rebuild` and `populate`, which enter the whole file again. Edits made only in the webapp have to be made again.
7. `plan --to <address>` compares the sandbox with the boat and writes a plan you can read. It changes neither. It sends what the sandbox has, not `setup.json` itself. So it also names what the last `populate` refused, held back or left out, and says if you changed the file since.
8. `apply --to <address> --plan <id> --confirm <installation>` carries out that plan, then checks the result. `plan` prints the exact command. Leave the sandbox running, so it can check that nothing changed since you approved.

That usually finishes the setup. From then on the boat has the authoritative records, and **later changes are best made there**: in the webapp, or with an AI agent over MCP. If you have only just started using ShipKeeper and find a major mistake, you can run the setup against the boat again. The next section says how.

Turn on automatic task generation aboard when you are ready. The toolkit never does.

## If the boat already has records

This is for a boat whose owner entered records in ShipKeeper before the setup, or for a major mistake that you find soon after it. It isn't the usual way to make changes later on: those are easier to make on the boat.

1. `pull --from <address>` copies the records and files, and checks that the copy is complete.
2. `sandbox rebuild`, then `populate --baseline`, loads that copy into an empty sandbox.
3. Make changes in the webapp, or with `setup.json` and `populate`. To change a record that `setup.json` didn't create, give it the record's `id`.
4. `plan`, then `apply`, as above. The boat stays in use meanwhile.

| What happened since the pull | Result |
|---|---|
| Only the boat changed | Kept |
| Only the sandbox changed | Sent |
| Each changed different details of one record | Both kept, and shown as a merge |
| Both changed the same detail differently | You decide |
| A record was deleted in the sandbox | Kept aboard. Delete it there if you mean to. |

The plan lists everything that would change aboard, including what follows from a change: tasks that get canceled, parts that are detached and schedules that lose their meter. `apply` writes that and nothing else.

Start each new round of changes with a new pull. A plan is good for one round: once a newer one was started, or the sandbox was rebuilt, the older plan is refused.

If a value in `setup.json` was corrected aboard since, `populate` reports it and keeps the boat's. Make the two agree, either in the file or in the sandbox's webapp.

The sandbox keeps the calendar of the boat it was pulled from. For a first installation, or if `plan` warns that the two differ, name the boat's time zone: `sandbox stop`, then `sandbox start --time-zone Etc/UTC`. Near midnight the two could otherwise disagree about the date of a service, or about which hour meter was in use.

## Settling conflicts

Questions are added to `decisions.json`, each with the original, boat and sandbox values. Set `choose` to one of its `choices`:

- `vessel` keeps what the boat has.
- `sandbox` uses your change.
- `value` uses the `value` you add next to it, in the same form as `original`, `vessel` and `sandbox`. Copy one of those and change it.

Other questions have choices of their own, such as `match` or `add` for a possible duplicate. Run `plan` again afterwards. An answer counts only for the values you saw. If they change, you are asked again. If an answer can't be used, `problem` says why, and nothing is changed until it is corrected.

Until a conflict is settled, that record and everything that depends on it is held back. `apply --partial` sends the rest.

## setup.json

Every record has a `key` that you choose once and never change. Names can change freely. Records refer to each other by key. [setup.schema.json](setup.schema.json) describes every field, and many editors use it for completion.

| List | Contents |
|---|---|
| `systems`, `locations`, `parties` | Groups, places aboard, people and companies |
| `documents` | A `file` in the workspace to upload, or a `locator` saying where it is kept. `party` is who it is from, or who emails are with. `"readOnly": false` lets the text of a Markdown file be edited in ShipKeeper |
| `models`, `recommendations` | Equipment models and what their manuals recommend |
| `meters` | Hour meters and other counters, the `component` each measures (required), their current reading and any counter `changes`. A component has one meter of each kind at most. A schedule of that component or of its parts that names no meter uses it. A meter of a unit that `replaces` others is created on the first of them and moves with each replacement. Once added, a meter's `component` can't change: to move it, delete it in the webapp and enter it again with a new key. |
| `components` | Each physical unit, including those `retired` since. `notes` are for settings, normal values and quirks. `links` lead to Signal K paths and resources, such as its live values. `documents` are about this very unit. See [below](#documents-of-one-unit) |
| `schedules` | Settings for a unit's inherited schedule, or a schedule of your own. `readMeter` names a meter to read whenever it is done. With `reminder`, reading that meter is all there is to do. |
| `services` | Work that was done, one entry per job. A service is a finished task. A fault that someone only found or reported goes under `incidents` or `tasks` |
| `tasks` | Tasks still to do. One with a `readMeter` can only be completed in the webapp, which asks for the reading. |
| `incidents` | What went wrong, with its cause, what is `involved`, the `tasks` and services that came of it, and `notes` about how it was worked out. See [below](#incidents) |
| `observations`, `questions` | Notes for you and the agent. Never sent anywhere. |

- **Left out means no opinion.** Removing a field, part of one or a whole record changes nothing in ShipKeeper. Use `null` to clear a field.
- **Unknown stays unknown.** Dates and readings have a quality: `actual`, `estimated` or `unknown`.
- **Amounts carry their unit**, such as `{ "value": 100, "unit": "h" }`.
- **A survey shows what was aboard that day.** Put its hour readings under `observations`. They are neither a service nor a current reading.
- **`"private": true`** keeps a document in the workspace. You can still cite it under `source`, which is private too. If the sandbox has a copy from before, delete that in the webapp. `plan` and `apply` refuse to go on while it is there, and also while `setup.json` can't be read. Once marked, a document stays private, even if you take its entry out or change its key, until `setup.json` lists it without the mark.
- **The text of a Markdown file with `"readOnly": false`** can be edited in the webapp or by an agent. `populate` then keeps the newer text and says so. To go on from it, download it and put it in place of your file. A changed file is saved as a new version. If the document is read only, its text is never replaced. Older versions are not copied to the boat.
- **A `currentReading` counts as real**, also after you leave it out later. One that you enter only in the sandbox's webapp is a trial. `plan` lists it and sends it only if you confirm it in `decisions.json`.
- **A job keeps its `key`** when you move it from `tasks` to `services`. To move one back, undo its completion in the webapp, or delete it there and use a new key. `populate` says which.
- **A replaced unit** stays as a component with `retired`. The new unit points to it with `replaces`. Enter both in the same run of `populate`, because retiring the old unit is what records the link. A meter that served them all names the newest unit, and `populate` moves it along the chain.

### Documents of one unit

```json
{
  "documents": [
    { "key": "doc-windlass-bolts", "title": "Windlass: which bolt goes where", "type": "owner notes", "file": "notes/windlass-bolts.md", "readOnly": false }
  ],
  "components": [
    { "key": "windlass", "name": "Windlass", "location": "foredeck", "systems": ["ground-tackle"], "documents": ["doc-windlass-bolts"] }
  ]
}
```

- **`documents` of a component** holds the keys of what is about this very unit: a note on a quirk, a photo of its label, a certificate. The unit needs no model for it, and can be retired.
- **A manual goes under `manuals` of the model**, where every unit of that model shows it. The page of a unit lists both.
- **One document can be about several units.** List its key on each.
- **Left out, the list changes nothing.** `[]` unlinks what the list had before. What someone linked in ShipKeeper stays, also when you give the list for the first time, and `populate` says so. While there is such a document, one that you take off the list can stay as well. Remove its link in the webapp then.
- **A replacement gets only what its own entry lists.** The documents of the old unit stay with that one.
- **`gaps` says "Not linked to anything"** only about documents that no model, recommendation, component, service, task or incident lists.

### Incidents

```json
{
  "key": "inc-port-overheating",
  "title": "Port engine overheated under way",
  "status": "watching",
  "startedAt": "2026-05-23T14:05:00-04:00",
  "summary": "The coolant alarm came on at cruising speed. Normal since the raw water pump was replaced.",
  "cause": "A worn shaft seal let the raw water pump draw air.",
  "causeCertainty": "suspected",
  "involved": ["pump-original", "engine-port", "cooling"],
  "tasks": ["svc-pump-replacement-0117"],
  "documents": ["doc-invoice-0117"],
  "source": [{ "document": "doc-survey" }],
  "notes": [
    { "key": "what-happened", "title": "What happened", "notedOn": "2026-05-23", "text": "Alarm at 14:05." },
    { "key": "measurements", "title": "Testing and diagnosis", "notedOn": "2026-05-23", "file": "notes/alarm-measurements.md" }
  ]
}
```

Only `key` and `title` are required. The setup skill has a [table](../skills/shipkeeper-setup/references/incidents.md) for telling an incident, a task and a service apart.

- **`status`** is `open`, `watching` (a fix is in place but not proven) or `closed`. A new incident without one is open.
- **`startedAt`** is the moment, with a time zone. If only the day is known, give `startedOn` instead.
- **`cause` and `causeCertainty`** go together. The certainty is `suspected` or `confirmed`, and `unknown` only without a cause.
- **`involved`** has keys of components, systems and locations, also of units that are retired. Leave it out for the vessel as a whole. **`tasks`** has keys from `tasks` and from `services`.
- **`summary` and `cause`** hold up to 4,000 characters each. Everything longer belongs in a note.
- **A note** has a `key` of its own, which only has to be unique within its incident, a `title`, the day it is about (`notedOn`), and its Markdown as `text` or in a `file` of the workspace. Use a file for a long one, or one with tables. It has to be UTF-8 and at most 1 MB. Not a byte of it is changed.
- **The order of notes.** ShipKeeper keeps them by date, and those without a date last. Those of one day are kept in the order they were entered, which is the order of your list. Agents read them in this order, and the webapp shows the newest first. A note that you put between two others of the same day later counts as entered after them, and `populate` says so.
- **The text of a note** can be edited in the webapp or by an agent, like a Markdown document that isn't read only. `populate` keeps the newer text and says so. A changed text or file is saved as a new version. If both sides changed it, `populate` changes nothing, and `plan` asks you. Older versions are not copied to the boat.
- **A note that was written in ShipKeeper** can be taken into the file with its `id`. Give it the text that it has there. Another one is not entered over it, and `populate` says so. Once the two agree, change it as you like.
- **The text of a private document** can't be that of a note, whatever its file is called. Write what the note may say yourself.
- **A note that you take out** of the list stays in ShipKeeper. Delete it in the webapp. To move one to another incident, move its entry and give it the note's `id`, which `populate` names.
- An incident is sent after everything it names, and waits while any of that has an open question.

## Access to the boat

Use a Signal K access token with write permission. A read-only one is enough for `pull`, `plan` and `verify`. Put it in a file outside the workspace that only you can read:

```sh
chmod 600 ~/.config/shipkeeper-token
shipkeeper-setup plan --to https://signalk.local:3443 --token-file ~/.config/shipkeeper-token
```

`SHIPKEEPER_TOKEN_FILE` and `SHIPKEEPER_TOKEN` also work. A token is never accepted as an argument, printed or saved. Don't give it to the agent or paste it into a chat.

**With https**, Signal K usually makes its own certificate, which other computers don't know. Copy `ssl-cert.pem` from the Signal K configuration directory on the boat's server, for example with a USB stick or over SSH. Don't copy `ssl-key.pem`. Then name the copy:

```sh
shipkeeper-setup plan --to https://signalk.local:3443 --token-file ~/.config/shipkeeper-token --ca-file ~/.config/boat-cert.pem
```

That certificate, and no other, is then accepted for the boat. If the toolkit later says that the certificate is a different one, find out why before you trust the new one.

**With plain http**, anyone on the network could copy the token, so the toolkit refuses. If you trust every device on your boat's network, add `--trusted-network`.

## If something goes wrong

- **The connection dropped or the computer slept.** Run the same command again. It continues without entering anything twice. Until you do, `plan` and `verify` say that something was left over.
- **The boat changed after you approved.** If it matters, nothing more is written and you get a new plan to review. The same goes for tasks or parts added to a unit you are retiring.
- **`verify` says something changed aboard since.** Someone edited or removed what the plan wrote. The boat's version stands. If that was a mistake, put it right aboard.
- **Records of an earlier transfer are gone.** The crew may have deleted them, or someone restored a backup. Only you know, so the toolkit lists them and asks once, in `decisions.json` under `vessel/missing`. Choose `deleted` or `restored` and run the same command again.
- **The boat was restored from an older backup.** Pull the boat, rebuild the sandbox, run `populate --baseline` and then `populate`. `setup.json` is then applied again in full. Edits you made only in the old sandbox have to be made again.
- **`journal.jsonl` is damaged.** It records what was sent to the boat, so it can't be repaired by guessing. Rename it and start a new round with a pull.
- **The disk is full.** Nothing more is sent, and the toolkit's files stay as they were. Free some space and run the same command again.
- **A reading waits for review aboard.** The plan lists it. If the plan also confirms a counter change on that meter, it says what happens to each waiting reading. If someone enters another one meanwhile, nothing is decided about it and you get a new plan.
- **An hour meter was changed twice, and a reading waits aboard.** It isn't certain which change the reading belongs to, so nothing about that meter is sent. Settle the reading aboard and plan again.
- **A link can't be changed.** Some things are fixed once a record exists: the schedule a service counts toward, the service it follows, the unit another one replaced, the model of a recommendation and what a schedule is for. What a service without a schedule was for can be corrected at any time. If you change one of the others in `setup.json`, `populate` says so and leaves it. The message says how to correct it, which depends on whether the boat has the record already.
- **The connection keeps dropping.** Every request is tried a few times, and waits for the boat to come back. If a command still ends, run it again. It goes on where it stopped, also when it checks the files.
- **Evidence waits for a decision aboard.** Open the schedule in the boat's webapp and settle it there.
- **The counter of a meter was changed only aboard, or only in the sandbox.** A reading could end up on the wrong counter, so it isn't sent. Enter it aboard if it is missing there.
- **A step was begun and you made a new plan.** Only a rerun of the old plan could have finished it. The new plan names the step. Check that record aboard and correct what is missing.
- **A step was refused.** The message says why. The other steps still go ahead.
- **You want to start over.** `sandbox rebuild` starts empty and keeps the old sandbox on disk. Edits made only in its webapp stay behind with it.

However a command ends, it says how much was written by then.

`--json` gives output for an agent. The exit status is 0 when done, 1 when it failed and 2 when something is left for you to settle.

## What is not copied

- Credentials, server settings, and the settings of automatic tasks, such as the switch
- A priority that ShipKeeper raised by itself, because the work was overdue for a long time. The toolkit reads it as `normal`, which is what the owner chose, and leaves the task aboard as it is. To take it back, set the priority in the webapp. Any other priority that you set is sent.
- Live sensor readings, and readings you only entered in the sandbox's webapp. `plan` lists those, and you can confirm one in `decisions.json`.
- The reading of a service while it waits for review, or after it was discarded. It has no total yet. Settle the review in the sandbox and plan again, or enter the reading aboard.
- Scheduled tasks that were canceled, and skipped occurrences. They are not service history.
- The link between a service and its second meter reading. The latest reading of that meter is sent with the meter.
- The completion of a task aboard that asks for a meter reading. Complete it aboard. A newer reading of the meter completes a reminder too.
- An open reminder to read a meter, if the meter's latest reading aboard is newer than its last service, for example after you set it to **Due now**. The sandbox then shows it as done. The boat's stays open.
- Links from an incident to a task that isn't copied
- Earlier versions of notes and of Markdown documents
- A link to a record inside the text of a note or a Markdown document, if you matched that record to another one aboard. Texts are sent as they are, and that record has another ID there. Correct the link aboard.
- Who entered a record, and when. The boat records the account that applied the plan.
- A schedule whose recommendation was deleted. Its services are kept without it.
