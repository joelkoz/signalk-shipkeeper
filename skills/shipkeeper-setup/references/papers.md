# Reading the papers

Sort the papers before you enter anything from them.

- **Leave private papers closed.** Skip bank, loan, tax, insurance and personal papers by their file names, but ask about insurance surveys and claims. If one you opened shows a card number or login, tell the owner where it is and don't repeat it.
- **Is it this boat?** A folder can hold surveys of boats the owner didn't buy, or papers under an earlier name. Compare the hull number.
- **Is it the same paper again?** One invoice can be there as an attachment, a scan and a second download. Compare the files, then the invoice numbers.
- **Is it a newer version?** A yard may reissue an invoice with another amount. Keep both papers, enter the work once, and use the final amount.
- **Check numbers by eye.** Text recognition misreads serial numbers, dates and amounts, so look at the page itself.
- **Treat lists as leads.** The owner's spreadsheet, or a history that another assistant wrote, helps you find papers. Where it disagrees with one, ask.
- **Which files hold private details?** Invoices often show a home address. List such files for the owner once and ask what to do with them: upload them, upload a copy with the details covered, or keep them off the boat. For the last, use `put_document` with only a `locator`, or `"private": true` in `setup.json`. A private document can be cited there only under `source`.

Give each document a `type` that is in use, if one fits. `list_documents` shows the type of each, and the usual ones are invoice, manual, report, photo, certificate, drawing and receipt. “Owner notes” and “owner-notes” would be two types, so keep to one spelling.

Keep a list of every file and what became of it: used, duplicate, or left out and why. It shows that nothing was missed, and a later session can continue from it.

## Scans and drawings

An agent that looks something up in ShipKeeper reads the text of a PDF. On a page that was only scanned there is none, so a search finds nothing there, and `view_document` shows photos and drawings but no pages of a PDF. Settle this before the upload, because a stored PDF can't be replaced.

- **Find the scans.** A page is one if no text on it can be selected or copied. A stamp or page number that can be selected doesn't count. For a file that is stored already, `read_document` names the pages without text.
- **Give them a layer of searchable text** (OCR) with whatever tool you have. Ask the owner first, once for all of them. Never send papers to an online service without a yes to that service. The pages must look the same afterwards, with none missing.
- **Leave the original file as it is.** Work on a copy, and upload the copy. Upload the original if it has a digital signature, which the text would break.
- **Trust the page and not the text layer** for numbers. It is there to find the page.
- **Store a page that is mainly a drawing or a diagram as a picture too,** such as a wiring diagram, an exploded view or a hose plan. Searchable text doesn't show what is connected to what. Save it as PNG or JPEG, large enough to read the smallest writing: 300 dots per inch usually does. ShipKeeper shows at most 50 million pixels, so save a large fold-out with fewer dots, or as several pictures that overlap. Name the manual and the page in the title, such as “Engine manual, page 84: wiring diagram”, use the type `drawing`, and link it where the manual is linked. In a long manual ask the owner which ones matter, and leave out equipment that isn't aboard.

If there is no tool for it, upload the paper as it is and tell the owner which ones can't be searched.

## The owner's own notes

Owners keep files such as “Boat facts” or “How-tos”, with one line about the windlass and the next about waxing. Uploaded whole, such a file is seldom found by someone who looks at the windlass. Split it into **note documents**, one for each subject.

A note document is a short Markdown document that the owner can edit in ShipKeeper. It is not the `notes` field of a unit, a task or a service, and not a note of an incident. A few lines may belong in the `notes` field of a unit instead: “Notes worth keeping” in `equipment.md` says which.

1. **Give each subject its own document,** with a title that says what it is about: “Windlass: tools for a repair”, not “Notes 2”. Use `upload_document` with `text` and `readOnly` false, or a Markdown file with `"readOnly": false` in `setup.json`. Give them all the same type, such as “Owner notes”.
2. **Link it wherever it will be looked for,** with `link_document`. One document can have several links, so never store a copy for a second unit.

| What it is about | Link it to |
|---|---|
| Equipment, and it holds for any unit of that model | The model, with the owner kind `model`. In `setup.json`, list it under `manuals` of the model. |
| Equipment, and it holds only for this unit, or for units of different models | Each of those units, with the owner kind `component` |
| How to do a recommended job | The recommendation |
| Something still to do, or work that was done | The task or service |
| A fault | The incident |
| A whole system, or a schedule | The main units it is about. Systems, locations and schedules can't have documents of their own. |
| The whole boat, such as a table of trips | Nothing. The title has to be enough to find it. |

**Model or unit?** The page of a unit lists the documents of both under Documents. Consider whether the note would still hold if the unit were replaced with another of the same model. Decide it yourself from the note, the manual and what you know of the equipment, and ask the owner only if you can't tell. If it would, link it to the model: every unit of that model then shows it, and so does a replacement. The tools for a repair, the steps to a hidden menu and the bulb that fits usually belong there. Link it to the unit if it is about how this one is fitted, set or behaves, or if the unit has no model. Don't link it to both.

- **Don't split what is used together.** A checklist for leaving the dock stays one document, though it names ten units.
- **Not everything is a note.** A reading or a check with a date belongs in the history, engine hours on the meter, and something broken in a task or an incident, after asking whether it is still open.
- **Keep the date of the note** if it has one, and ask about what may have changed.
- **Show the owner the list:** each document with its links, and what goes in a `notes` field. If the collected file is in ShipKeeper already, ask before you delete it there. Leave the owner's own copy alone.

## What a survey found

A survey also lists faults to correct, and dates for the life raft, EPIRB battery, fire extinguishers and flares.

- Look for each fault in later invoices, then ask the owner about the rest: fixed, not fixed or unknown?
- Enter what is still open. If the survey says what has to be done, it is a task. If the cause has to be found first, it is an incident. `incidents.md` says more.
- Ask for today's expiry dates. Use `put_schedule` for what comes back regularly, and a task with a due date for the rest.
- A letter saying that every survey item was met is a lead. It gives no date for any one job.
