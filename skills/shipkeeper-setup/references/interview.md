# Interview

Start with the purchase survey if there is one. Otherwise ask for equipment lists, photos of nameplates, manuals and invoices, and walk through the vessel space by space.

Ask whether another Signal K plugin or a spreadsheet already lists the equipment. Read that before you ask the owner to list it again. For the wiring, look on the server yourself: `SKILL.md` says how.

Settle these early, because many records depend on them:

1. **Names.** What does the owner call the systems and spaces? Use their words, also where an invoice has another name. A yard may use the same name for another space, so note what each one means by it. If an invoice doesn't say which of two engines or cabins it means, ask.
2. **Changes since the survey.** What has been replaced, removed, moved or added?
3. **Meters.** Which hour meters exist, and what drives each schedule? For each one: does the reading come from Signal K, is it read by hand, or from Signal K with entry by hand as a fallback? A feed that is offline today is not a reason to choose the fallback. For a meter read by hand, ask whether the owner wants a reminder to read it, and how often. That is a schedule for its equipment with `readingMeterId`, `completedByReading` and a set time after each service. Any other task can name a `readingMeterId` too, if the meter should be read whenever it is done.
4. **Replaced counters.** Has any hour meter been changed or reset? Old readings belong to the old counter.
5. **Service habits.** Who does the work, and what does the owner do on their own schedule, whatever the manual says?
6. **Problems.** What has gone wrong on this boat, and what still does? For each, ask what was done about it and whether that held. `incidents.md` says how to enter the answers.

Later, as you go through the units, ask what only the owner knows: settings, normal values and quirks. “Notes worth keeping” in `equipment.md` says what is worth asking, and which answers go in the `notes` of the unit or in a note document.

Record the answers as you get them. Keep a short list of open questions. Ask about safety first, such as a bypassed switch or an expired life raft, then bring up the one that unblocks the most.

**Ask them all before you finish.** A doubt that you wrote into a note is a question too: which side a part was for, or whether a part on an invoice was fitted. “Still missing” in your report is for what the owner didn't know or chose to skip, and not for what you never asked.

## Go through the boat

Papers show what broke or was paid for. They leave out whatever has worked quietly, and often the safety gear. So when their equipment is in, go through the boat with the owner, one system at a time. Leave out what a boat like this doesn't have:

- **Main machinery:** engines, transmissions and generator, each with make, model and serial number. A photo of the nameplate is the easiest answer.
- **Electrical:** batteries, chargers, inverters, alternators, shore power, solar
- **Water in and out:** bilge pumps and their alarms, seacocks, fresh water, toilets and holding tank
- **Fuel:** tanks, filters, shut-off valves
- **Steering, thrusters, anchor windlass, trim tabs, rigging and sails**
- **Safety gear:** life raft, EPIRB, flares, fire extinguishers and life jackets, each with the date it expires or is due for inspection
- **Comfort:** air conditioning, galley, watermaker
- **Navigation and radio, dinghy and outboard**

For each system, say what you have and what a boat like this usually has besides, and ask what else is aboard. Rough answers are fine, and the owner can skip a system. But an empty system is no answer. If the owner asks you to add a system, ask what is in it.

**Enter a unit only when you know what it is.** “We have all of that” confirms your list, but not what is on it. Ask which of two it is, such as a stove or a grill, and how many there are. A unit called “Stove or Grill” helps nobody. What the owner can't say now goes into one task to look up aboard, and the unit is entered after that.

## Asking well

- **Look it up first.** The answer may be in the papers or messages.
- **Bring the evidence.** Say what the papers show, your best guess and what the answer changes. An old repair is easier to remember with its invoice and date.
- **Accept "don't know" and "skip".** Leave the point unknown, note that you asked, and don't ask again.
- **Take an answer for what it says.** "Yes, replaced" gives no date, part or performer.
- **Memory is evidence too, but weak.** Write "as the owner remembers". If it disagrees with a paper, show both and ask.
- **Collect what needs someone aboard,** such as nameplates, meter readings and hours written on filters, in one task for the next visit.
- **Set billing doubts aside.** Give them to the owner as one list at the end.
