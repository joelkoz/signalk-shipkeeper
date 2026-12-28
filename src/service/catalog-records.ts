// What each catalog record looks like in storage, and the rules a generic
// write to it must satisfy.
import {
  type ComponentInstance,
  type ComponentLink,
  type ComponentModel,
  type Document,
  LINK_KINDS,
  type Location,
  type Party,
  type System
} from '../domain/types.js'
import type { Row } from '../storage/database.js'
import {
  Collection,
  idList,
  oneOf,
  optionalDate,
  optionalFlag,
  optionalText,
  requireReference,
  requiredText
} from './catalog-collection.js'
import { type Core, RESOURCES } from './core.js'
import { invalid } from './errors.js'
import { type Field, fold, wordsOf } from './search.js'

export interface CatalogHooks {
  /** A component has its first model. Runs inside the write that assigned it. */
  modelAssigned(componentId: string): void
  /** Whether an upload's file is still on the server. */
  isStored?(fileKey: string): boolean
}

export type TreeType = 'shipkeeperSystems' | 'shipkeeperLocations' | 'shipkeeperComponents'

/** Selects the IDs of one record and everything beneath it. */
export const branch = (type: TreeType) => {
  const { table } = RESOURCES[type]
  return `WITH RECURSIVE tree(id) AS (
    SELECT id FROM ${table} WHERE id = ?
    UNION SELECT child.id FROM ${table} child JOIN tree ON child.parent_id = tree.id
  ) SELECT id FROM tree`
}

function checkParent(core: Core, type: TreeType, id: string, parentId: string | null, field: string) {
  if (parentId === null) return
  const { label } = RESOURCES[type]
  if (parentId === id) throw invalid(field, `A ${label} cannot be its own parent`, 'cycle')
  requireReference(core, type, parentId, field)
  if (core.db.get(`SELECT 1 AS found WHERE ? IN (${branch(type)})`, parentId, id)) {
    throw invalid(field, `This parent is already beneath the ${label}`, 'cycle')
  }
}

const text = (value: Row[string] | undefined) => value as string | null
const ids = (value: Row[string] | undefined) => JSON.parse(value as string) as string[]

export const systems = (core: Core) =>
  new Collection<System>(core, {
    type: 'shipkeeperSystems',
    select: 'SELECT * FROM systems r',
    order: 'r.name COLLATE NOCASE, r.id',
    toRecord: (row) => ({
      id: String(row.id),
      revision: Number(row.revision),
      name: String(row.name),
      parentSystemId: text(row.parent_id)
    }),
    fields: {
      name: { column: 'name', parse: requiredText },
      parentSystemId: { column: 'parent_id', parse: optionalText }
    },
    managed: {},
    check: (next) => checkParent(core, 'shipkeeperSystems', next.id, next.parentSystemId, 'parentSystemId')
  })

export const locations = (core: Core) =>
  new Collection<Location>(core, {
    type: 'shipkeeperLocations',
    select: 'SELECT * FROM locations r',
    order: 'r.name COLLATE NOCASE, r.id',
    toRecord: (row) => ({
      id: String(row.id),
      revision: Number(row.revision),
      name: String(row.name),
      parentLocationId: text(row.parent_id)
    }),
    fields: {
      name: { column: 'name', parse: requiredText },
      parentLocationId: { column: 'parent_id', parse: optionalText }
    },
    managed: {},
    check: (next) => checkParent(core, 'shipkeeperLocations', next.id, next.parentLocationId, 'parentLocationId')
  })

export const parties = (core: Core) =>
  new Collection<Party>(core, {
    type: 'shipkeeperParties',
    select: 'SELECT * FROM parties r',
    order: 'r.display_name COLLATE NOCASE, r.id',
    toRecord: (row) => ({
      id: String(row.id),
      revision: Number(row.revision),
      kind: row.kind as Party['kind'],
      displayName: String(row.display_name)
    }),
    fields: {
      kind: { column: 'kind', parse: oneOf('person', 'organization') },
      displayName: { column: 'display_name', parse: requiredText }
    },
    managed: {}
  })

export const models = (core: Core) =>
  new Collection<ComponentModel>(core, {
    type: 'shipkeeperModels',
    select: `SELECT r.*,
      (SELECT json_group_array(document_id ORDER BY document_id) FROM document_links WHERE model_id = r.id) AS manual_ids,
      (SELECT json_group_array(id ORDER BY id) FROM templates WHERE model_id = r.id AND removed = 0) AS template_ids
      FROM models r`,
    order: 'r.manufacturer COLLATE NOCASE, r.model_number COLLATE NOCASE, r.variant COLLATE NOCASE, r.id',
    toRecord: (row) => ({
      id: String(row.id),
      revision: Number(row.revision),
      manufacturer: String(row.manufacturer),
      modelNumber: String(row.model_number),
      variant: text(row.variant),
      manualIds: ids(row.manual_ids),
      templateIds: ids(row.template_ids)
    }),
    fields: {
      manufacturer: { column: 'manufacturer', parse: requiredText },
      modelNumber: { column: 'model_number', parse: requiredText },
      variant: { column: 'variant', parse: optionalText }
    },
    managed: { manualIds: [], templateIds: [] },
    derived: () => ['manualIds', 'templateIds'],
    saved(next, before) {
      if (
        !before ||
        (next.manufacturer === before.manufacturer &&
          next.modelNumber === before.modelNumber &&
          next.variant === before.variant)
      ) {
        return
      }
      // Components show their model's name.
      for (const { id } of core.db.all<{ id: string }>('SELECT id FROM components WHERE model_id = ?', next.id)) {
        core.touch('shipkeeperComponents', id)
      }
    }
  })

export const COMPONENT_SELECT = `SELECT r.*, m.manufacturer, m.model_number, m.variant,
  (SELECT json_group_array(system_id ORDER BY system_id) FROM memberships WHERE component_id = r.id) AS system_ids,
  (SELECT json_group_array(document_id ORDER BY document_id) FROM document_links WHERE component_id = r.id) AS document_ids
  FROM components r LEFT JOIN models m ON m.id = r.model_id`
export const COMPONENT_ORDER = 'r.display_name COLLATE NOCASE, r.id'
export const toComponent = (row: Row): ComponentInstance => ({
  id: String(row.id),
  revision: Number(row.revision),
  displayName: String(row.display_name),
  modelId: text(row.model_id),
  parentComponentId: text(row.parent_id),
  locationId: text(row.location_id),
  systemIds: ids(row.system_ids),
  serialNumber: text(row.serial_number),
  installedOn: text(row.installed_on),
  removedOn: text(row.removed_on),
  status: row.status as ComponentInstance['status'],
  replacesId: text(row.replaces_id),
  manufacturer: text(row.manufacturer),
  modelNumber: text(row.model_number),
  variant: text(row.variant),
  notes: text(row.notes),
  links: JSON.parse(row.links as string) as ComponentLink[],
  documentIds: ids(row.document_ids)
})

/** What each kind of target looks like, and what to say about one that does not. */
const TARGETS: Record<ComponentLink['kind'], [form: RegExp, help: string]> = {
  signalkPath: [/^(?!vessels\.)[^\s/.]+(\.[^\s/.]+)*$/, 'Write a Signal K path with dots and without the vessel, such as electrical.batteries.house.voltage'],
  signalkResource: [/^[^\s/]+\/\S(.*\S)?$/, 'Write a Signal K resource as its type and its ID with a slash between, such as waypoints/3f2a']
}
/** Checks the form of each link, and never whether its target exists: another plugin may have it, or have it later (D110). */
export function linkList(value: unknown, field: string): ComponentLink[] {
  if (value === null) return []
  if (!Array.isArray(value)) throw invalid(field, `${field} must be a list`)
  const links = value.map((link): ComponentLink => {
    if (typeof link !== 'object' || link === null) throw invalid(field, 'A link has a kind and a target')
    const { kind, target, label = null } = link as Record<string, unknown>
    if (!LINK_KINDS.includes(kind as never)) throw invalid(field, `The kind of a link must be ${LINK_KINDS.join(' or ')}`)
    const [form, help] = TARGETS[kind as ComponentLink['kind']]
    const wanted = requiredText(target, field) as string
    if (!form.test(wanted)) throw invalid(field, help)
    return { kind: kind as ComponentLink['kind'], target: wanted, label: optionalText(label, field) as string | null }
  })
  const seen = new Set<string>()
  for (const { kind, target } of links) {
    if (seen.has(`${kind} ${target}`)) throw invalid(field, `${target} is in the list twice`)
    seen.add(`${kind} ${target}`)
  }
  return links
}

/**
 * The links of a unit, for a search (D111). Part of a label is enough, as everywhere.
 * A target is an address, so it takes all of it, or the whole ID of a resource. The
 * parts say nothing about the unit: many units share a type of resource, and any
 * number can occur in an ID by chance. An ID with spaces counts word by word.
 */
export function linksField(links: ComponentLink[]): Field | null {
  if (!links.length) return null
  const has = ({ kind, target, label }: ComponentLink, word: string) =>
    fold(label ?? '').includes(word) || wordsOf(target).includes(word) || (kind === 'signalkResource' && wordsOf(target.slice(target.indexOf('/') + 1)).includes(word))
  return {
    has: (word) => links.some((link) => has(link, word)),
    // One link for each word explains the match.
    quote: (words) => [...new Set(words.map((word) => links.find((link) => has(link, word))!))].map(({ target, label }) => (label ? `${label}: ${target}` : target)).join(', ')
  }
}

export const components = (core: Core, hooks: CatalogHooks) =>
  new Collection<ComponentInstance>(core, {
    type: 'shipkeeperComponents',
    select: COMPONENT_SELECT,
    order: COMPONENT_ORDER,
    toRecord: toComponent,
    fields: {
      displayName: { column: 'display_name', parse: requiredText },
      modelId: { column: 'model_id', parse: optionalText },
      parentComponentId: { column: 'parent_id', parse: optionalText },
      locationId: { column: 'location_id', parse: optionalText },
      systemIds: { column: null, parse: idList },
      serialNumber: { column: 'serial_number', parse: optionalText },
      installedOn: { column: 'installed_on', parse: optionalDate },
      removedOn: { column: 'removed_on', parse: optionalDate },
      notes: { column: 'notes', parse: optionalText },
      links: { column: 'links', parse: linkList, store: (links) => JSON.stringify(links) }
    },
    derived: () => ['manufacturer', 'modelNumber', 'variant', 'documentIds'],
    managed: {
      status: 'installed',
      replacesId: null,
      manufacturer: null,
      modelNumber: null,
      variant: null,
      documentIds: []
    },
    check(next, before) {
      if (next.removedOn !== (before?.removedOn ?? null)) {
        if (next.status === 'installed') throw invalid('removedOn', 'Retire the unit to record its removal', 'managedField')
        if (next.removedOn !== null && next.removedOn > core.vesselDate()) throw invalid('removedOn', 'Cannot be in the future')
      }
      if (next.status === 'installed') {
        if (next.locationId === null) throw invalid('locationId', 'An installed component needs a location')
        if (next.systemIds.length === 0) throw invalid('systemIds', 'An installed component needs at least one system')
      }
      requireReference(core, 'shipkeeperLocations', next.locationId, 'locationId')
      for (const id of next.systemIds) requireReference(core, 'shipkeeperSystems', id, 'systemIds')
      if (next.installedOn && next.removedOn && next.installedOn > next.removedOn) {
        throw invalid('installedOn', `installedOn cannot be after the unit was removed on ${next.removedOn}`)
      }
      if (before && before.modelId !== null && next.modelId !== before.modelId) {
        throw invalid('modelId', 'Use the model change review to change or clear a model', 'useModelChange')
      }
      requireReference(core, 'shipkeeperModels', next.modelId, 'modelId')
      // An unchanged parent may have been retired since, and that is not this edit's concern.
      if (next.parentComponentId !== null && next.parentComponentId !== before?.parentComponentId) {
        checkParent(core, 'shipkeeperComponents', next.id, next.parentComponentId, 'parentComponentId')
        if (next.status === 'retired') {
          throw invalid('parentComponentId', 'A retired component cannot join an assembly', 'retired')
        }
        if (core.row('shipkeeperComponents', next.parentComponentId).status === 'retired') {
          throw invalid('parentComponentId', 'A retired component cannot be a parent', 'retired')
        }
      }
    },
    saved(next, before) {
      core.db.run('DELETE FROM memberships WHERE component_id = ?', next.id)
      for (const systemId of next.systemIds) {
        core.db.run('INSERT INTO memberships (component_id, system_id) VALUES (?, ?)', next.id, systemId)
      }
      if (next.modelId !== null && !before?.modelId) hooks.modelAssigned(next.id)
    }
  })

export const NOT_EDITABLE = 'Only a Markdown document in UTF-8 with at most 1 MB can be edited'
export const DESCRIPTION_FIELDS = {
  title: { column: 'title', parse: requiredText },
  type: { column: 'type', parse: requiredText },
  documentRevision: { column: 'document_revision', parse: optionalText },
  partyId: { column: 'party_id', parse: optionalText }
}

export const documents = (core: Core, hooks: CatalogHooks) =>
  new Collection<Document>(core, {
    type: 'shipkeeperDocuments',
    select: `SELECT r.*, m.byte_length AS memo_bytes, m.digest AS memo_digest FROM documents r
      LEFT JOIN memo_revisions m ON m.memo_id = r.memo_id AND m.number = (SELECT max(number) FROM memo_revisions WHERE memo_id = r.memo_id)`,
    order: 'r.title COLLATE NOCASE, r.id',
    toRecord: (row) => ({
      id: String(row.id),
      revision: Number(row.revision),
      title: String(row.title),
      type: String(row.type),
      documentRevision: text(row.document_revision),
      partyId: text(row.party_id),
      sourceKind: row.source_kind as Document['sourceKind'],
      locator: text(row.locator),
      originalFilename: text(row.original_filename),
      mediaType: text(row.media_type),
      byteLength: (row.byte_length ?? row.memo_bytes) as number | null,
      contentDigest: text(row.content_digest ?? row.memo_digest),
      available: row.source_kind === 'external' ? null : row.file_key === null || (hooks.isStored?.(String(row.file_key)) ?? true),
      memoId: text(row.memo_id),
      readOnly: row.memo_id === null ? null : row.read_only === 1
    }),
    fields: {
      ...DESCRIPTION_FIELDS,
      locator: { column: 'locator', parse: optionalText },
      readOnly: { column: 'read_only', parse: optionalFlag, store: (value) => (value === false ? 0 : 1) }
    },
    managed: {
      sourceKind: 'external',
      originalFilename: null,
      mediaType: null,
      byteLength: null,
      contentDigest: null,
      memoId: null
    },
    // The text of a memo changes without an edit of its document, so what was read of it can be out of date.
    derived: (before) => (before?.memoId ? ['available', 'byteLength', 'contentDigest'] : ['available']),
    fixed: { source_kind: 'external' },
    check(next) {
      if (next.sourceKind === 'external' && next.locator === null) {
        throw invalid('locator', 'An external document needs a locator')
      }
      if (next.sourceKind !== 'external' && next.locator !== null) {
        throw invalid('locator', 'An uploaded document cannot have a locator', 'managedField')
      }
      if (next.memoId === null && next.readOnly === false) throw invalid('readOnly', NOT_EDITABLE, 'notEditable')
      if (next.memoId !== null && next.readOnly === null) throw invalid('readOnly', 'readOnly must be true or false for a document that can be edited')
      requireReference(core, 'shipkeeperParties', next.partyId, 'partyId')
    }
  })
