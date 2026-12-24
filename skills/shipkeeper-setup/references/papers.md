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

## What a survey found

A survey also lists faults to correct, and dates for the life raft, EPIRB battery, fire extinguishers and flares.

- Look for each fault in later invoices, then ask the owner about the rest: fixed, not fixed or unknown?
- Enter what is still open with `put_task`.
- Ask for today's expiry dates. Use `put_schedule` for what comes back regularly, and a task with a due date for the rest.
- A letter saying that every survey item was met is a lead. It gives no date for any one job.
