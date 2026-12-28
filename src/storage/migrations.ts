// Ordered schema migrations. Never edit one that has been released: add another.
// docs/storage.md describes what each group of tables is responsible for.

// Checks sit on the last column because SQLite allows no column after a table
// constraint, and more columns follow where this is used.
const TARGET = `
  target_kind TEXT NOT NULL CHECK (target_kind IN ('component','system','location','vessel')),
  target_component_id TEXT REFERENCES components(id),
  target_system_id TEXT REFERENCES systems(id),
  target_location_id TEXT REFERENCES locations(id)
    CHECK ((target_kind = 'component') = (target_component_id IS NOT NULL))
    CHECK ((target_kind = 'system') = (target_system_id IS NOT NULL))
    CHECK ((target_kind = 'location') = (target_location_id IS NOT NULL))`

const CLASSIFICATION = `
  category TEXT CHECK (category IN ('maintenance','repair','inspection','upgrade','administrative')),
  severity TEXT CHECK (severity IN ('cosmetic','minor','major','critical')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent'))`

const REVISION = `revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0)`

const INITIAL = `
CREATE TABLE systems (
  id TEXT PRIMARY KEY, ${REVISION},
  name TEXT NOT NULL CHECK (trim(name) <> ''),
  parent_id TEXT REFERENCES systems(id) CHECK (parent_id <> id)
) STRICT;
CREATE INDEX systems_parent ON systems(parent_id);

CREATE TABLE locations (
  id TEXT PRIMARY KEY, ${REVISION},
  name TEXT NOT NULL CHECK (trim(name) <> ''),
  parent_id TEXT REFERENCES locations(id) CHECK (parent_id <> id)
) STRICT;
CREATE INDEX locations_parent ON locations(parent_id);

CREATE TABLE parties (
  id TEXT PRIMARY KEY, ${REVISION},
  kind TEXT NOT NULL CHECK (kind IN ('person','organization')),
  display_name TEXT NOT NULL CHECK (trim(display_name) <> '')
) STRICT;

CREATE TABLE models (
  id TEXT PRIMARY KEY, ${REVISION},
  manufacturer TEXT NOT NULL CHECK (trim(manufacturer) <> ''),
  model_number TEXT NOT NULL CHECK (trim(model_number) <> ''),
  variant TEXT
) STRICT;

CREATE TABLE components (
  id TEXT PRIMARY KEY, ${REVISION},
  display_name TEXT NOT NULL CHECK (trim(display_name) <> ''),
  model_id TEXT REFERENCES models(id),
  parent_id TEXT REFERENCES components(id) CHECK (parent_id <> id),
  location_id TEXT REFERENCES locations(id),
  serial_number TEXT,
  installed_on TEXT,
  removed_on TEXT,
  status TEXT NOT NULL DEFAULT 'installed' CHECK (status IN ('installed','retired')),
  replaces_id TEXT REFERENCES components(id) CHECK (replaces_id <> id),
  CHECK (status = 'retired' OR location_id IS NOT NULL),
  CHECK (removed_on IS NULL OR status = 'retired'),
  CHECK (removed_on IS NULL OR installed_on IS NULL OR removed_on >= installed_on)
) STRICT;
CREATE INDEX components_parent ON components(parent_id);
CREATE INDEX components_model ON components(model_id);
CREATE INDEX components_location ON components(location_id);

CREATE TABLE memberships (
  component_id TEXT NOT NULL REFERENCES components(id) ON DELETE CASCADE,
  system_id TEXT NOT NULL REFERENCES systems(id),
  PRIMARY KEY (component_id, system_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX memberships_system ON memberships(system_id);

CREATE TABLE documents (
  id TEXT PRIMARY KEY, ${REVISION},
  title TEXT NOT NULL CHECK (trim(title) <> ''),
  type TEXT NOT NULL CHECK (trim(type) <> ''),
  document_revision TEXT,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('upload','external')),
  locator TEXT,
  file_key TEXT UNIQUE,
  original_filename TEXT,
  media_type TEXT,
  byte_length INTEGER CHECK (byte_length >= 0),
  content_digest TEXT,
  CHECK ((source_kind = 'external') = (locator IS NOT NULL)),
  CHECK ((source_kind = 'upload') = (file_key IS NOT NULL)),
  CHECK ((file_key IS NULL) = (byte_length IS NULL)),
  CHECK ((file_key IS NULL) = (content_digest IS NULL))
) STRICT;

-- A meter measures one component, which has at most one meter of each quantity (D17).
CREATE TABLE meters (
  id TEXT PRIMARY KEY, ${REVISION},
  display_name TEXT NOT NULL CHECK (trim(display_name) <> ''),
  component_id TEXT NOT NULL REFERENCES components(id),
  quantity_kind TEXT NOT NULL CHECK (quantity_kind IN ('runtime','distance','cycles','volume','custom')),
  unit TEXT NOT NULL CHECK (trim(unit) <> ''),
  quantity_name TEXT,
  source_mode TEXT NOT NULL CHECK (source_mode IN ('manual','signalk','signalkWithFallback')),
  path TEXT,
  max_age_seconds INTEGER CHECK (max_age_seconds > 0),
  current_observation_id TEXT REFERENCES observations(id),
  CHECK ((quantity_kind = 'custom') = (quantity_name IS NOT NULL)),
  CHECK ((source_mode = 'manual') = (path IS NULL))
) STRICT;
CREATE UNIQUE INDEX meters_measure ON meters(component_id, quantity_kind, unit, ifnull(quantity_name, ''));

CREATE TABLE meter_offsets (
  id TEXT PRIMARY KEY,
  meter_id TEXT NOT NULL REFERENCES meters(id),
  kind TEXT NOT NULL CHECK (kind IN ('adjustment','reset','replacement')),
  effective_at TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (trim(reason) <> ''),
  recorder_id TEXT,
  recorded_at TEXT NOT NULL,
  previous_offset REAL NOT NULL,
  final_cumulative REAL,
  initial_physical REAL,
  offset_value REAL NOT NULL,
  -- For an adjustment, the reading that was current and that it recalibrated.
  observation_id TEXT REFERENCES observations(id),
  UNIQUE (meter_id, effective_at),
  CHECK ((kind = 'adjustment') = (final_cumulative IS NULL)),
  CHECK ((final_cumulative IS NULL) = (initial_physical IS NULL))
) STRICT;

CREATE TABLE observations (
  id TEXT PRIMARY KEY,
  meter_id TEXT NOT NULL REFERENCES meters(id),
  physical_reading REAL NOT NULL CHECK (physical_reading >= 0),
  source TEXT NOT NULL CHECK (source IN ('manual','signalk')),
  source_path TEXT,
  observed_at TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  recorder_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('accepted','held','dismissed')),
  offset_id TEXT REFERENCES meter_offsets(id),
  CHECK ((source = 'signalk') = (source_path IS NOT NULL))
) STRICT;
CREATE INDEX observations_meter ON observations(meter_id, observed_at);
CREATE INDEX observations_held ON observations(meter_id) WHERE status = 'held';

-- A removed recommendation stays so retired definitions keep their reference (D80).
CREATE TABLE templates (
  id TEXT PRIMARY KEY, ${REVISION},
  model_id TEXT NOT NULL REFERENCES models(id),
  procedure TEXT NOT NULL CHECK (json_valid(procedure)),
  removed INTEGER NOT NULL DEFAULT 0 CHECK (removed IN (0, 1))
) STRICT;
CREATE INDEX templates_model ON templates(model_id);

CREATE TABLE definitions (
  id TEXT PRIMARY KEY, ${REVISION},
  ${TARGET},
  template_id TEXT REFERENCES templates(id),
  own_procedure TEXT CHECK (json_valid(own_procedure)),
  meter_id TEXT REFERENCES meters(id),
  calendar_lead_days INTEGER NOT NULL DEFAULT 0 CHECK (calendar_lead_days >= 0),
  usage_lead REAL NOT NULL DEFAULT 0 CHECK (usage_lead >= 0),
  ${CLASSIFICATION},
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','retired')),
  -- What a retired definition returns to if its model comes back (D80).
  status_before_retirement TEXT CHECK (status_before_retirement IN ('active','suspended')),
  initial TEXT NOT NULL CHECK (json_valid(initial)),
  skip TEXT NOT NULL CHECK (json_valid(skip)),
  conflict TEXT CHECK (json_valid(conflict)),
  CHECK ((template_id IS NULL) = (own_procedure IS NOT NULL)),
  CHECK (template_id IS NULL OR target_kind = 'component')
) STRICT;
CREATE UNIQUE INDEX definitions_inherited ON definitions(target_component_id, template_id)
  WHERE template_id IS NOT NULL;
CREATE INDEX definitions_template ON definitions(template_id);
CREATE INDEX definitions_meter ON definitions(meter_id);
CREATE INDEX definitions_component ON definitions(target_component_id);

CREATE TABLE occurrences (
  id TEXT PRIMARY KEY, ${REVISION},
  definition_id TEXT NOT NULL REFERENCES definitions(id),
  due TEXT NOT NULL CHECK (json_valid(due)),
  procedure TEXT NOT NULL CHECK (json_valid(procedure)),
  state TEXT NOT NULL CHECK (state IN ('open','suspended','satisfied','skipped','superseded')),
  UNIQUE (id, definition_id)
) STRICT;
CREATE UNIQUE INDEX occurrences_one_cycle ON occurrences(definition_id)
  WHERE state IN ('open','suspended');

CREATE TABLE tasks (
  id TEXT PRIMARY KEY, ${REVISION},
  title TEXT NOT NULL CHECK (trim(title) <> ''),
  description TEXT,
  ${TARGET},
  definition_id TEXT REFERENCES definitions(id),
  occurrence_id TEXT,
  parent_id TEXT REFERENCES tasks(id) CHECK (parent_id <> id),
  follow_up_of_id TEXT REFERENCES tasks(id) CHECK (follow_up_of_id <> id),
  state TEXT NOT NULL CHECK (state IN ('pending','returned','completed','canceled')),
  ${CLASSIFICATION},
  assignee_id TEXT REFERENCES parties(id),
  notes TEXT,
  due TEXT CHECK (json_valid(due)),
  backfilled INTEGER NOT NULL DEFAULT 0 CHECK (backfilled IN (0, 1)),
  created_at TEXT NOT NULL,
  FOREIGN KEY (occurrence_id, definition_id) REFERENCES occurrences(id, definition_id),
  CHECK (occurrence_id IS NULL OR definition_id IS NOT NULL),
  CHECK (state <> 'returned' OR occurrence_id IS NOT NULL),
  CHECK (state NOT IN ('pending','returned') OR (definition_id IS NULL) = (occurrence_id IS NULL)),
  CHECK (backfilled = 0 OR state = 'completed')
) STRICT;
CREATE UNIQUE INDEX tasks_one_attempt ON tasks(occurrence_id) WHERE state IN ('pending','returned');
CREATE INDEX tasks_definition ON tasks(definition_id);
CREATE INDEX tasks_parent ON tasks(parent_id);
CREATE INDEX tasks_state ON tasks(state);
CREATE INDEX tasks_component ON tasks(target_component_id);

CREATE TABLE completions (
  task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  service_date TEXT,
  date_quality TEXT NOT NULL CHECK (date_quality IN ('actual','estimated','unknown')),
  fixed_date TEXT,
  meter_id TEXT REFERENCES meters(id),
  reading_quality TEXT CHECK (reading_quality IN ('actual','estimated','unknown')),
  reading_unit TEXT,
  physical_reading REAL CHECK (physical_reading >= 0),
  offset_value REAL,
  cumulative_reading REAL CHECK (cumulative_reading >= 0),
  observation_id TEXT REFERENCES observations(id),
  performer_id TEXT REFERENCES parties(id),
  recorded_at TEXT NOT NULL,
  recorder_id TEXT,
  notes TEXT,
  cost TEXT,
  currency TEXT,
  missed_count INTEGER CHECK (missed_count >= 0),
  CHECK ((date_quality = 'unknown') = (service_date IS NULL)),
  CHECK ((meter_id IS NULL) = (reading_quality IS NULL)),
  CHECK ((meter_id IS NULL) = (reading_unit IS NULL)),
  CHECK (coalesce(reading_quality, 'unknown') = 'unknown' OR physical_reading IS NOT NULL),
  CHECK (coalesce(reading_quality, 'unknown') <> 'unknown' OR physical_reading IS NULL),
  -- Both are missing while the reading awaits review, and after it is discarded.
  CHECK ((offset_value IS NULL) = (cumulative_reading IS NULL)),
  CHECK (physical_reading IS NOT NULL OR offset_value IS NULL),
  CHECK (physical_reading IS NULL OR offset_value IS NOT NULL OR observation_id IS NOT NULL),
  CHECK ((cost IS NULL) = (currency IS NULL))
) STRICT;
CREATE INDEX completions_date ON completions(service_date);
CREATE INDEX completions_observation ON completions(observation_id);

CREATE TABLE cancellations (
  task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  reason TEXT,
  action TEXT NOT NULL CHECK (action IN ('skip','suspend','retirement','obsolete','oneOff')),
  canceled_at TEXT NOT NULL,
  before_due TEXT CHECK (json_valid(before_due)),
  after_due TEXT CHECK (json_valid(after_due)),
  CHECK (action = 'oneOff' OR trim(coalesce(reason, '')) <> '')
) STRICT;

CREATE TABLE document_links (
  model_id TEXT REFERENCES models(id),
  template_id TEXT REFERENCES templates(id),
  task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES documents(id),
  section TEXT,
  -- 1 for a task's completion evidence, which an undo removes. Earlier links to the task stay.
  evidence INTEGER NOT NULL DEFAULT 0 CHECK (evidence IN (0, 1)),
  CHECK (evidence = 0 OR task_id IS NOT NULL),
  CHECK ((model_id IS NOT NULL) + (template_id IS NOT NULL) + (task_id IS NOT NULL) = 1),
  CHECK (section IS NULL OR template_id IS NOT NULL)
) STRICT;
CREATE UNIQUE INDEX links_model ON document_links(model_id, document_id) WHERE model_id IS NOT NULL;
CREATE UNIQUE INDEX links_template ON document_links(template_id, document_id, coalesce(section, ''))
  WHERE template_id IS NOT NULL;
CREATE UNIQUE INDEX links_task ON document_links(task_id, document_id) WHERE task_id IS NOT NULL;
CREATE INDEX links_document ON document_links(document_id);

CREATE TABLE settings (
  one INTEGER PRIMARY KEY CHECK (one = 1), ${REVISION},
  installation_id TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  retention_days INTEGER NOT NULL DEFAULT 30 CHECK (retention_days > 0),
  mcp_enabled INTEGER NOT NULL DEFAULT 1 CHECK (mcp_enabled IN (0, 1))
) STRICT;

CREATE TABLE scheduler (
  one INTEGER PRIMARY KEY CHECK (one = 1), ${REVISION},
  last_success_at TEXT,
  last_nightly_date TEXT,
  failure TEXT CHECK (json_valid(failure)),
  retry TEXT CHECK (json_valid(retry))
) STRICT;

-- Run summaries expire, so nothing else may refer to them, and they hold plain
-- copies of the IDs they mention.
CREATE TABLE runs (
  id TEXT PRIMARY KEY,
  trigger_kind TEXT NOT NULL CHECK (trigger_kind IN ('enable','startup','nightly','meter','manual','retry','change')),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('running','succeeded','partial','failed')),
  origin_run_id TEXT,
  attempt INTEGER NOT NULL DEFAULT 0 CHECK (attempt BETWEEN 0 AND 3),
  error TEXT
) STRICT;
CREATE INDEX runs_finished ON runs(finished_at);

CREATE TABLE run_details (
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  definition_id TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('created','reactivated','reused','forecast','skipped','failed')),
  task_id TEXT,
  due TEXT CHECK (json_valid(due)),
  reasons TEXT NOT NULL CHECK (json_valid(reasons)),
  PRIMARY KEY (run_id, definition_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE receipts (
  caller TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  results TEXT NOT NULL CHECK (json_valid(results)),
  committed_at TEXT NOT NULL,
  PRIMARY KEY (caller, operation_id, request_id)
) STRICT, WITHOUT ROWID;

INSERT INTO settings (one, installation_id) VALUES (1, new_uuid());
INSERT INTO scheduler (one) VALUES (1);
`

/**
 * Whether the owner chose a schedule's meter. The provider never moves a chosen
 * meter, and moves one it found itself while nothing is counted on it (D84).
 */
const METER_CHOSEN = `
ALTER TABLE definitions ADD COLUMN meter_chosen INTEGER NOT NULL DEFAULT 0
  CHECK (meter_chosen IN (0, 1) AND (meter_chosen = 0 OR meter_id IS NOT NULL));
`

/**
 * Meters connected to Signal K are read once a day (D21), and an unchanged
 * number only moves confirmed_at. Earlier versions stored a sample a minute and
 * kept the last hour of them, so this leaves the last one of each day.
 */
const DAILY_READINGS = `
ALTER TABLE observations ADD COLUMN confirmed_at TEXT CHECK (confirmed_at > observed_at);
ALTER TABLE scheduler ADD COLUMN last_reading_date TEXT;

DELETE FROM observations WHERE source = 'signalk' AND status = 'accepted'
  AND EXISTS (SELECT 1 FROM observations later WHERE later.meter_id = observations.meter_id
    AND later.source = 'signalk' AND later.status = 'accepted' AND later.observed_at > observations.observed_at
    AND substr(later.observed_at, 1, 10) = substr(observations.observed_at, 1, 10))
  AND NOT EXISTS (SELECT 1 FROM meters WHERE current_observation_id = observations.id)
  AND NOT EXISTS (SELECT 1 FROM completions WHERE observation_id = observations.id)
  AND NOT EXISTS (SELECT 1 FROM meter_offsets WHERE observation_id = observations.id)
  AND NOT EXISTS (SELECT 1 FROM definitions
    WHERE conflict ->> '$.proposedService.details.reading.observationId' = observations.id);
`

/**
 * A meter to read when a task is done (D86), the schedules that are nothing but
 * that, and the reading of it when the service has another meter of its own.
 */
const METER_TO_READ = `
ALTER TABLE definitions ADD COLUMN reading_meter_id TEXT REFERENCES meters(id);
ALTER TABLE definitions ADD COLUMN completed_by_reading INTEGER NOT NULL DEFAULT 0
  CHECK (completed_by_reading IN (0, 1) AND (completed_by_reading = 0 OR reading_meter_id IS NOT NULL));
CREATE INDEX definitions_reading_meter ON definitions(reading_meter_id) WHERE reading_meter_id IS NOT NULL;
ALTER TABLE tasks ADD COLUMN reading_meter_id TEXT REFERENCES meters(id);
ALTER TABLE completions ADD COLUMN second_observation_id TEXT REFERENCES observations(id);
CREATE INDEX completions_second_observation ON completions(second_observation_id) WHERE second_observation_id IS NOT NULL;
`

/** Who a document is from, or who a conversation is with (D98). Unknown for every document from before. */
const DOCUMENT_PARTY = `
ALTER TABLE documents ADD COLUMN party_id TEXT REFERENCES parties(id);
CREATE INDEX documents_party ON documents(party_id) WHERE party_id IS NOT NULL;
`

/** What is worth knowing about a unit, and where else it is found (D110). Nothing for every unit from before. */
const COMPONENT_NOTES = `
ALTER TABLE components ADD COLUMN notes TEXT;
ALTER TABLE components ADD COLUMN links TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(links));
`

/**
 * Markdown documents that can be edited, with every version of their text
 * (D112, D113). A stored Markdown file moves into the database if that keeps
 * every byte of it. `memo_text` gives its text then, and otherwise null.
 */
const MEMOS = `
CREATE TABLE memos (
  id TEXT PRIMARY KEY,
  created_at TEXT
) STRICT;
-- The text is last, so that reading the rest of a row never has to pass it.
CREATE TABLE memo_revisions (
  memo_id TEXT NOT NULL REFERENCES memos(id) ON DELETE CASCADE,
  number INTEGER NOT NULL CHECK (number > 0),
  saved_at TEXT,
  saved_by TEXT,
  by_agent INTEGER NOT NULL DEFAULT 0 CHECK (by_agent IN (0, 1)),
  formatting_only INTEGER NOT NULL DEFAULT 0 CHECK (formatting_only IN (0, 1)),
  comment TEXT,
  byte_length INTEGER NOT NULL,
  digest TEXT NOT NULL,
  content TEXT NOT NULL,
  PRIMARY KEY (memo_id, number)
) STRICT;

CREATE TABLE documents_new (
  id TEXT PRIMARY KEY, ${REVISION},
  title TEXT NOT NULL CHECK (trim(title) <> ''),
  type TEXT NOT NULL CHECK (trim(type) <> ''),
  document_revision TEXT,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('upload','external','memo')),
  locator TEXT,
  file_key TEXT UNIQUE,
  original_filename TEXT,
  media_type TEXT,
  byte_length INTEGER CHECK (byte_length >= 0),
  content_digest TEXT,
  party_id TEXT REFERENCES parties(id),
  memo_id TEXT UNIQUE REFERENCES memos(id),
  read_only INTEGER NOT NULL DEFAULT 1 CHECK (read_only IN (0, 1)),
  CHECK ((source_kind = 'external') = (locator IS NOT NULL)),
  CHECK ((source_kind = 'upload') = (file_key IS NOT NULL)),
  CHECK ((source_kind = 'memo') = (memo_id IS NOT NULL)),
  CHECK ((file_key IS NULL) = (byte_length IS NULL)),
  CHECK ((file_key IS NULL) = (content_digest IS NULL))
) STRICT;
INSERT INTO documents_new (id, revision, title, type, document_revision, source_kind, locator, file_key, original_filename, media_type, byte_length, content_digest, party_id)
  SELECT id, revision, title, type, document_revision, source_kind, locator, file_key, original_filename, media_type, byte_length, content_digest, party_id FROM documents;
DROP TABLE documents;
ALTER TABLE documents_new RENAME TO documents;
CREATE INDEX documents_party ON documents(party_id) WHERE party_id IS NOT NULL;

CREATE TEMP TABLE moved AS
  SELECT id AS document_id, new_uuid() AS memo_id, byte_length, content_digest,
    memo_text(file_key, media_type, original_filename, content_digest) AS content
  FROM documents WHERE file_key IS NOT NULL;
DELETE FROM moved WHERE content IS NULL;
INSERT INTO memos (id) SELECT memo_id FROM moved;
INSERT INTO memo_revisions (memo_id, number, byte_length, digest, content)
  SELECT memo_id, 1, byte_length, content_digest, content FROM moved;
UPDATE documents SET source_kind = 'memo', memo_id = moved.memo_id, file_key = NULL, byte_length = NULL, content_digest = NULL
  FROM moved WHERE moved.document_id = documents.id;
DROP TABLE moved;
`

/** What went wrong, with its notes and links (D115). Documents can be linked to it as they are to a task. */
const INCIDENTS = `
CREATE TABLE incidents (
  id TEXT PRIMARY KEY, ${REVISION},
  title TEXT NOT NULL CHECK (trim(title) <> ''),
  status TEXT NOT NULL CHECK (status IN ('open','watching','closed')),
  started_on TEXT,
  started_at TEXT,
  summary TEXT,
  cause_certainty TEXT NOT NULL CHECK (cause_certainty IN ('unknown','suspected','confirmed')),
  cause TEXT,
  CHECK (started_at IS NULL OR started_on IS NOT NULL),
  CHECK ((cause_certainty = 'unknown') = (cause IS NULL))
) STRICT;
CREATE TABLE incident_notes (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (trim(title) <> ''),
  noted_on TEXT,
  memo_id TEXT NOT NULL UNIQUE REFERENCES memos(id),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX notes_incident ON incident_notes(incident_id);
CREATE TABLE incident_targets (
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  component_id TEXT REFERENCES components(id),
  system_id TEXT REFERENCES systems(id),
  location_id TEXT REFERENCES locations(id),
  CHECK ((component_id IS NOT NULL) + (system_id IS NOT NULL) + (location_id IS NOT NULL) = 1),
  UNIQUE (incident_id, component_id),
  UNIQUE (incident_id, system_id),
  UNIQUE (incident_id, location_id)
) STRICT;
CREATE INDEX targets_component ON incident_targets(component_id) WHERE component_id IS NOT NULL;
CREATE INDEX targets_system ON incident_targets(system_id) WHERE system_id IS NOT NULL;
CREATE INDEX targets_location ON incident_targets(location_id) WHERE location_id IS NOT NULL;
CREATE TABLE incident_tasks (
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  PRIMARY KEY (incident_id, task_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX incident_tasks_task ON incident_tasks(task_id);

CREATE TABLE document_links_new (
  model_id TEXT REFERENCES models(id),
  template_id TEXT REFERENCES templates(id),
  task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
  incident_id TEXT REFERENCES incidents(id) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES documents(id),
  section TEXT,
  evidence INTEGER NOT NULL DEFAULT 0 CHECK (evidence IN (0, 1)),
  CHECK (evidence = 0 OR task_id IS NOT NULL),
  CHECK ((model_id IS NOT NULL) + (template_id IS NOT NULL) + (task_id IS NOT NULL) + (incident_id IS NOT NULL) = 1),
  CHECK (section IS NULL OR template_id IS NOT NULL)
) STRICT;
INSERT INTO document_links_new (model_id, template_id, task_id, document_id, section, evidence)
  SELECT model_id, template_id, task_id, document_id, section, evidence FROM document_links ORDER BY rowid;
DROP TABLE document_links;
ALTER TABLE document_links_new RENAME TO document_links;
CREATE UNIQUE INDEX links_model ON document_links(model_id, document_id) WHERE model_id IS NOT NULL;
CREATE UNIQUE INDEX links_template ON document_links(template_id, document_id, coalesce(section, '')) WHERE template_id IS NOT NULL;
CREATE UNIQUE INDEX links_task ON document_links(task_id, document_id) WHERE task_id IS NOT NULL;
CREATE UNIQUE INDEX links_incident ON document_links(incident_id, document_id) WHERE incident_id IS NOT NULL;
CREATE INDEX links_document ON document_links(document_id);
`

/**
 * Raising the priority of overdue work (D125): after how many days, which tasks
 * were raised, and what a run says about them. `raised_at` stays for good, so
 * that no task is raised twice. `raised_after` goes once anyone changes the priority.
 */
const RAISED_PRIORITY = `
ALTER TABLE settings ADD COLUMN raise_after_days INTEGER DEFAULT 30 CHECK (raise_after_days > 0);
ALTER TABLE tasks ADD COLUMN raised_at TEXT;
ALTER TABLE tasks ADD COLUMN raised_after INTEGER
  CHECK (raised_after IS NULL OR (raised_after > 0 AND raised_at IS NOT NULL));

CREATE TABLE run_details_new (
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  definition_id TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('created','reactivated','raised','reused','forecast','skipped','failed')),
  task_id TEXT,
  due TEXT CHECK (json_valid(due)),
  reasons TEXT NOT NULL CHECK (json_valid(reasons)),
  PRIMARY KEY (run_id, definition_id)
) STRICT, WITHOUT ROWID;
INSERT INTO run_details_new (run_id, definition_id, outcome, task_id, due, reasons)
  SELECT run_id, definition_id, outcome, task_id, due, reasons FROM run_details;
DROP TABLE run_details;
ALTER TABLE run_details_new RENAME TO run_details;
`

/** When an incident was last opened, watched or closed, so that the latest activity can come first (D126). Null for a change from before. */
const INCIDENT_ACTIVITY = `ALTER TABLE incidents ADD COLUMN status_changed_at TEXT;`

/** A document can be about one unit itself, and not only about its model or the work on it (D128). Every link from before stays as it is. */
const COMPONENT_DOCUMENTS = `
CREATE TABLE document_links_new (
  model_id TEXT REFERENCES models(id),
  template_id TEXT REFERENCES templates(id),
  task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
  incident_id TEXT REFERENCES incidents(id) ON DELETE CASCADE,
  component_id TEXT REFERENCES components(id),
  document_id TEXT NOT NULL REFERENCES documents(id),
  section TEXT,
  evidence INTEGER NOT NULL DEFAULT 0 CHECK (evidence IN (0, 1)),
  CHECK (evidence = 0 OR task_id IS NOT NULL),
  CHECK ((model_id IS NOT NULL) + (template_id IS NOT NULL) + (task_id IS NOT NULL) + (incident_id IS NOT NULL) + (component_id IS NOT NULL) = 1),
  CHECK (section IS NULL OR template_id IS NOT NULL)
) STRICT;
INSERT INTO document_links_new (model_id, template_id, task_id, incident_id, document_id, section, evidence)
  SELECT model_id, template_id, task_id, incident_id, document_id, section, evidence FROM document_links ORDER BY rowid;
DROP TABLE document_links;
ALTER TABLE document_links_new RENAME TO document_links;
CREATE UNIQUE INDEX links_model ON document_links(model_id, document_id) WHERE model_id IS NOT NULL;
CREATE UNIQUE INDEX links_template ON document_links(template_id, document_id, coalesce(section, '')) WHERE template_id IS NOT NULL;
CREATE UNIQUE INDEX links_task ON document_links(task_id, document_id) WHERE task_id IS NOT NULL;
CREATE UNIQUE INDEX links_incident ON document_links(incident_id, document_id) WHERE incident_id IS NOT NULL;
CREATE UNIQUE INDEX links_component ON document_links(component_id, document_id) WHERE component_id IS NOT NULL;
CREATE INDEX links_document ON document_links(document_id);
`

/** Index n holds the migration to schema version n + 1. */
export const MIGRATIONS: readonly string[] = [
  INITIAL, METER_CHOSEN, DAILY_READINGS, METER_TO_READ, DOCUMENT_PARTY, COMPONENT_NOTES, MEMOS, INCIDENTS, RAISED_PRIORITY, INCIDENT_ACTIVITY,
  COMPONENT_DOCUMENTS
]
