# Incident, task or service

Decide this for everything that a paper, a message or the owner tells you, before you enter it.

| What the papers or the owner say | Enter it as |
|---|---|
| Work was done | A service |
| It's known what has to be done | A task |
| Something went wrong, and nobody knows the cause or the fix yet | An open incident, plus a task if there's a next step |
| Something went wrong and was solved, but it took some working out, came back or was serious | A closed incident, linked to the repairs |
| A fault was put right, but nobody knows why it happened, such as a seized part that was freed | An incident that is `watching`, linked to the repair |
| A simple fault with a known cause, fixed in one go | Just the service |
| Someone found or reported a problem, but did no work | Never a finished service: an incident or a task |
| A paid visit that didn't solve it | A service for the visit, plus an open incident |

A service is a finished task: the same record, with the date, the reading, who did it and the cost. So before you enter one, name the work and who did it. “The mechanic says the pump leaks” names none, whatever its date.

- **A fault with a known fix** is a task, such as a cracked fitting to replace.
- **An inspection is work only if someone came to do it.** Then the visit is a service, and what it found is a task or an incident. A survey is a document, and its visit a service only if the owner wants it in the history. A fault that someone saw in passing, or that the owner noticed, was not an inspection.
- **Quotes, orders, plans and recommendations are not work.** They are a task if the owner still wants it done.
- **No news is not a repair.** If the papers stop after a problem, ask how it ended. If nobody knows, leave it open and say so in what happened.
- **One incident for one fault,** with all its messages and visits. If two turn out to have one cause, ask the owner whether they are one.

## Entering incidents

1. **Show the owner the whole list first,** before you enter any of it: for each incident its title, when it started, open or closed, the cause and how sure anyone is, what is involved, and the services and tasks that belong to it. You can propose a next step that no paper names, and say that it is yours.
2. **Then enter what they agree to:** the services and tasks, and after them the incident with `put_incident`, which names them in `taskIds`. Papers and photos go in `documentIds`, and what is involved in `targets`.

- **Start.** The day it was first seen. If a message tells of something older, leave the start unknown, and give the date of the message in what happened.
- **Cause.** An unknown one stays unknown. A guess is `suspected`, also a mechanic's. `confirmed` needs the owner's word, or a paper that says what was found or measured.
- **Status.** `closed` needs the owner's word or a paper that shows the repair. If the owner wants to see first whether the repair holds, it is `watching`.
- **What was tried and measured** goes into notes with `add_incident_note`, under the date it is about. Copy words and numbers as they are, with their source.
- **A log of faults** becomes one incident for each fault. Keep the log itself as a document, read only. If it is private, keep it off the boat, as in `papers.md`.

With the toolkit, list them under `incidents` in `setup.json`. `involved`, `tasks` and `documents` take keys, and `tasks` those of finished services too. Give each dated section of a log a note with a key, a title and `notedOn`. Keep those of one day in the order of the log, because one that is put between them later counts as entered after them. A long one, or one with tables, can be a `file` of its own.

## Before you finish

Go through these once more, also on a boat whose records someone else entered:

1. **Problems that were never solved.** For each fault in the messages, the survey and the notes on services, find the service that solved it. If there is none, ask, and enter an incident or a task.
2. **Services in which nothing was done.** Read `list_service_history` with `full`. A title or note such as “leak reported”, “alarm” or “needs replacing” with no work in it is a sign. Show the owner the list, with what each should be.

`corrections.md` says how to put such an entry right without losing what it holds.
