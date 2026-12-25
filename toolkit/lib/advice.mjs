// What to do about a difference between setup.json and the sandbox. `populate`
// takes no answers, so each of these has to be settled in one of the two.
const AGREE = "Make the two agree, in setup.json or in the sandbox's webapp."
/** Every entry has to give these. */
const REQUIRED = new Set(['name', 'title', 'kind', 'documentType', 'locator', 'manufacturer', 'modelNumber', 'quantity', 'source', 'location', 'systems', 'target', 'serviceDate', 'recurrence'])
const agree = (c) => (REQUIRED.has(c.group) ? AGREE : `${AGREE} Leaving the field out of setup.json keeps the sandbox's.`)
const WEBAPP = "Make this change in the sandbox's webapp instead. It asks what to do about the open tasks. Then run populate again."
const rebuild = (isCopy) =>
  `run sandbox rebuild, ${isCopy ? 'populate --baseline, ' : ''}then populate, which enters everything from setup.json again. Edits you made only in the webapp have to be made again.`

const links = (isCopy) => ({
  definitionId: "Delete this service in the sandbox's webapp and give its entry a new key.",
  followUpOf: "Delete this service in the sandbox's webapp and give its entry a new key.",
  replacesId: `To correct it, ${rebuild(isCopy)}`,
  modelId: `To correct it, ${rebuild(isCopy)}`,
  target: `To correct it, ${rebuild(isCopy)}`
})
/** Once the vessel has the record, the sandbox alone can't correct it. */
const LINKS_ABOARD = {
  definitionId: 'The vessel has this service already. Delete it there, give its entry a new key, and start a new round with pull.',
  followUpOf: 'The vessel has this service already. Delete it there, give its entry a new key, and start a new round with pull.',
  replacesId: 'The vessel has this unit already. Leave replaces out to keep it as it is.',
  modelId: 'The vessel has this recommendation already. Put the old model back in setup.json, and add another recommendation with a new key.',
  target: 'The vessel has this schedule already. Put the old target back in setup.json, and add another schedule with a new key.'
}

/** How to go on with a copy of a private document. `twin` is the key of a private entry with the same file as this public one. */
export const adviceOnPrivate = ({ type, id }, twin) =>
  type === 'shipkeeperIncidentNotes' ? "The text of this note is that of a document that setup.json marked as private. Delete the note in the sandbox's webapp, and take it out of setup.json. If the document isn't private any more, list it without private."
  : twin
    ? `Its entry has the same file as ${twin}, which setup.json marked as private. If this one is private too, mark it so and delete the copy in the sandbox's webapp. If neither is, list ${twin} without private.`
    : `Delete it in the sandbox's webapp. If that says it is linked to something, unlink it there first. It stays private when its entry is taken out of setup.json. If it isn't private any more, or is another document, list it there without private, with "id": "${id}".`

/**
 * @param c a conflict, or a sandbox value that was kept
 * @param {{isAboard: (type: string, id: string, reading?: object) => boolean, isCopy: boolean}} where
 */
export function adviceOn(c, { isAboard, isCopy }) {
  if (c.type === 'shipkeeperIncidentNotes' && c.group === 'text' && c.original === null) return 'The note has another text in the sandbox, which was kept. To go on from it, read it there and put it in setup.json, or in the file that setup.json names. Then change it as you like. To have yours instead, put it in the note in the webapp.'
  if (c.type === 'shipkeeperIncidentNotes' && c.group === 'text') return `${c.kind === 'kept' ? 'The text was edited in the webapp, and was kept.' : 'The text was edited both in the webapp and in setup.json. The one in the sandbox was kept.'} To go on from it, read it there and put it in place of the text or the file that setup.json gives.`
  if (c.type === 'shipkeeperIncidentNotes' && c.group === 'incident') return `The note was moved to another incident in the webapp. Move its entry there too, with "id": "${c.recordId}".`
  if (c.kind === 'kept' && c.group === 'text') return 'The text was edited in the webapp, and was kept. To go on from it, download it there and put it in place of the file that setup.json names.'
  if (c.kind === 'kept' && c.group) return `Changed in the webapp. The sandbox value was kept. ${agree(c)}`
  if (c.kind === 'kept' || c.group === 'removed') return 'It was removed in the sandbox. Take its entry out of setup.json, or give it a new key to enter it again.'
  if (c.kind === 'link') {
    const field = c.group.slice('link-'.length)
    if (field === 'replacesId' && !isAboard(c.type, c.recordId)) {
      // The succession is recorded by retiring the old unit, which has happened.
      return isCopy && isAboard(c.type, c.linkedId)
        ? 'The vessel retired the old unit already, so this link can no longer be recorded. Leave replaces out to enter the unit without it.'
        : `The old unit is retired in the sandbox already, so this link can't be recorded there. To correct it, ${rebuild(isCopy)}`
    }
    return `This can't be changed once the record exists. ${(isAboard(c.type, c.recordId) ? LINKS_ABOARD : links(isCopy))[field]}`
  }
  if (c.kind === 'private') return `It would be sent to the vessel. ${adviceOnPrivate({ type: c.type, id: c.recordId }, c.twin)}${isAboard(c.type, c.recordId) ? ' The vessel has it already, so delete it there too.' : ''}`
  if (c.kind === 'finished' || c.kind === 'entered') {
    const undo = c.kind === 'finished' ? "undo its completion in the sandbox's webapp, then run populate again."
      : isAboard(c.type, c.recordId) ? 'delete it on the vessel, which has it already, give this entry a new key, and start a new round with pull.'
      : "delete that service in the sandbox's webapp and give this entry a new key."
    return `It was entered as a finished service before. If it was not done, ${undo} If this is another job, give this entry a new key.`
  }
  if (c.kind === 'closed') {
    return c.group === 'deadline'
      ? "This job is finished or canceled in the sandbox, so its deadline can't change. Leave due out of setup.json. If the job was not done, undo its completion in the sandbox's webapp, then run populate again."
      : `This job is closed in the sandbox, so this can't change. Put it back in setup.json. ${isAboard(c.type, c.recordId) ? 'Or, if it is wrong, delete the job on the vessel, give its entry a new key, and start a new round with pull.' : "Or delete the job in the sandbox's webapp, and give its entry a new key."}`
  }
  if (c.kind === 'retired') {
    return `This unit is retired in the sandbox, so this can't change. ${isAboard(c.type, c.recordId) ? `Leave ${c.group} out of setup.json to keep it as it is.` : `Leave ${c.group} out of setup.json, or ${rebuild(isCopy)}`}`
  }
  if (c.kind === 'unitRetired' && c.type === 'shipkeeperComponents') return `Its parent is retired in the sandbox, even if setup.json no longer says so, and a retired unit takes no new parts. ${c.soft ? 'Leave parent out to keep the one it has, or give it' : 'Give it'} another parent, or null for none.`
  if (c.kind === 'unitRetired' && c.type === 'shipkeeperTasks') return 'The unit is retired in the sandbox, so it needs no tasks. Give this task another target, or take it out of setup.json.'
  if (c.kind === 'unitRetired') return `The unit is retired in the sandbox already, and a retired unit gets no new schedules. Take this schedule out of setup.json, and give its services a target and title instead.${isAboard('shipkeeperComponents', c.recordId.split(':')[1]) ? '' : ` Or ${rebuild(isCopy)}`}`
  if (c.kind === 'cycle') return 'Together with the parents that the sandbox has, this would put a record inside itself. Leave this field out to keep the one in the sandbox, or give every record in that circle its parent, or null for none.'
  if (c.kind === 'history') return 'Its services set the starting point already, so this one would change no due date. Correct the service instead, or leave baseline out of setup.json.'
  if (c.group === 'match' && c.type === 'shipkeeperIncidentNotes') return `The sandbox has a note like this already, under another ID. If it is the same, or was moved to another incident, add "id": "${c.vessel.id}" to the entry. If not, give it another title, so that the two can be told apart.`
  if (c.group === 'match') return `The sandbox has a record like this already, under another ID. If it is the same, add "id": "${c.vessel.id}" to the entry. If not, give it another name or title, so that the two can be told apart.`
  if (c.group === 'mediaType') {
    return `The type of a stored file can't be changed. Leave mediaType out to keep it.${isAboard(c.type, c.recordId) ? '' : ` Or ${rebuild(isCopy)}`}`
  }
  if (c.kind === 'protected') return 'This text is read only in ShipKeeper. If it is meant to be edited, set readOnly to false in its entry. Otherwise give the entry a new key and another title or edition, which adds the new text as another document.'
  if (c.group === 'file') return "A stored file can't be replaced. Give the entry a new key and another title or edition, which adds the new file as another document."
  if (c.group.startsWith('needs-')) return 'It refers to a record that was removed in the sandbox. Take that reference out of setup.json, or give the removed record a new key there.'
  if (c.group === 'retired') {
    const change = "This schedule is retired in the sandbox, so it can't change."
    return isAboard('shipkeeperComponents', c.recordId.split(':')[1]) || isAboard(c.type, c.recordId)
      ? `${change} Take the change out of setup.json.`
      : `${change} To keep it, ${rebuild(isCopy)} Or take the change out of setup.json.`
  }
  if (c.group === 'underReview') return "Service evidence for this schedule waits for a decision. Settle that in the sandbox's webapp, then run populate again."
  if (c.group === 'outstanding') return "This service may change when the open task is due. Enter it in the sandbox's webapp, which asks what to do about that task, and take it out of setup.json."
  if (c.type === 'shipkeeperMeters') {
    if (c.kind === 'meterHome') return "A meter stays with the equipment it measures, and only a replacement moves it. Put its component back in setup.json. To move it, delete it in the sandbox's webapp, and enter it again with a new key on the other unit."
    if (c.kind === 'quantity') return `What a meter measures can't change once it is used. ${isAboard(c.type, c.recordId) ? 'Put it back in setup.json, or enter the right one as another meter with a new key.' : `To correct it, ${rebuild(isCopy)}`}`
    if (c.kind === 'waiting') return "A reading waits for review in the sandbox. Settle it in the webapp, then run populate again."
    if (c.kind === 'lower' || c.kind === 'overtaken') {
      const what = c.kind === 'lower' ? 'It is lower than the current reading. If the counter was replaced, list that under changes. Otherwise correct it, or leave currentReading out.' : "The sandbox has another reading from then, or from later, and a reading can't be taken back. Leave currentReading out to keep the sandbox's."
      if (!c.vessel?.observedAt) return what
      if (!isAboard(c.type, c.recordId, c.vessel)) return `${what} If the one in the sandbox is wrong, ${rebuild(isCopy)}`
      return `${what} If the one in the sandbox is wrong, the vessel has it too. Give the next reading with its own later time. If the counter shows less than the wrong one, also list two changes from between the two: a reset with the wrong total as finalCumulative and the right reading as initialPhysical, then an adjustment with the offset that the counter had before, usually 0.`
    }
    if (c.kind === 'beyond') return 'It is more than the total of the counter change after it in the sandbox. Correct it, or leave currentReading out.'
    if (c.kind === 'withdrawn') {
      return `A counter change can't be taken back. Put it back under changes, or leave changes out to keep the sandbox's.${isAboard(c.type, c.recordId) ? '' : ` If it is wrong, ${rebuild(isCopy)}`}`
    }
    if (c.kind === 'late') {
      return `${c.vessel && c.sandbox.some((o) => o.effectiveAt < c.vessel.observedAt) ? "The sandbox has a later reading, and a counter change can't go in before it." : 'The sandbox counts more already than the finalCumulative of this change. Correct it.'} ${c.vessel && isAboard(c.type, c.recordId, c.vessel) ? 'The vessel has that reading too, so give the change a later time and the total that the meter had by then.' : `If the change is right, ${rebuild(isCopy)}`}`
    }
    if (c.kind === 'counter') return "The sandbox has a counter change that setup.json doesn't list, so it is not certain which counter this reading is from. List that change under changes, or leave changes out."
    if (c.group === 'offsets') return "The sandbox has other counter changes, and they can only be added in order. Leave changes out to keep the sandbox's."
  }
  if (c.kind === 'review' && ['meter', 'start'].includes(c.group)) return "This can't change while a task of the schedule is open. Finish or cancel that task in the sandbox's webapp, then run populate again."
  if (c.group === 'reading' && c.vessel?.cumulative === null) return "The reading in the sandbox has no total, because it waits for review or was discarded. Settle it in the webapp, or leave the reading out of setup.json."
  if (c.kind === 'meterBinding') return 'The schedule has another meter in the sandbox. Use that meter for it in setup.json too, or make the change in the webapp.'
  return c.kind === 'review' || c.kind === 'retiring' ? WEBAPP : agree(c)
}
