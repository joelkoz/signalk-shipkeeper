import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Database, DATABASE_FILE, openDatabase } from '../../src/storage/database.js'
import { MIGRATIONS } from '../../src/storage/migrations.js'
import { unitFor } from './harness.js'

let dir: string
let file: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sk-db-'))
  file = join(dir, DATABASE_FILE)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const addSystem = (db: Database, id: string) => db.run('INSERT INTO systems (id, name) VALUES (?, ?)', id, id)
const systems = (db: Database) => db.all<{ id: string }>('SELECT id FROM systems ORDER BY id').map((r) => r.id)

describe('migrations', () => {
  it('creates one installation with generation off', () => {
    const db = openDatabase(dir)
    const row = db.get('SELECT * FROM settings')!
    expect(row).toMatchObject({ enabled: 0, retention_days: 30, raise_after_days: 30, mcp_enabled: 1, revision: 1 })
    expect(row.installation_id).toMatch(/^[0-9a-f-]{36}$/)
    db.close()
    const again = openDatabase(dir)
    expect(again.get('SELECT installation_id FROM settings')!.installation_id).toBe(row.installation_id)
    again.close()
  })

  it('keeps the prior version and its records when a later migration fails midway', () => {
    const db = new Database(file)
    db.transaction(() => addSystem(db, 'kept'))
    db.close()
    const bad = [...MIGRATIONS, "CREATE TABLE extra (a TEXT); DELETE FROM systems; INSERT INTO nowhere VALUES (1)"]
    expect(() => new Database(file, bad)).toThrow(`Migration to schema version ${bad.length} failed`)
    const after = new Database(file)
    expect(systems(after)).toEqual(['kept'])
    expect(after.get("SELECT name FROM sqlite_master WHERE name = 'extra'")).toBeUndefined()
    after.close()
  })

  it('leaves one reading a day of the samples that earlier versions stored each minute', () => {
    const old = new Database(file, MIGRATIONS.slice(0, 2))
    const unit = unitFor(old)
    old.transaction(() => {
      old.run("INSERT INTO meters (id, display_name, quantity_kind, unit, source_mode, path, component_id) VALUES ('m', 'Hours', 'runtime', 's', 'signalk', 'a.runTime', ?)", unit)
      const add = (id: string, observedAt: string, source = 'signalk', status = 'accepted') =>
        old.run(
          'INSERT INTO observations (id, meter_id, physical_reading, source, source_path, observed_at, recorded_at, status) VALUES (?, ?, 1, ?, ?, ?, ?, ?)',
          id, 'm', source, source === 'signalk' ? 'a.runTime' : null, observedAt, observedAt, status
        )
      add('first', '2027-01-01T10:00:00.000Z')
      add('service', '2027-01-01T10:01:00.000Z')
      add('typed', '2027-01-01T10:02:00.000Z', 'manual')
      add('waiting', '2027-01-01T10:03:00.000Z', 'signalk', 'held')
      add('last', '2027-01-01T10:04:00.000Z')
      add('earlier', '2027-01-02T10:00:00.000Z')
      add('current', '2027-01-02T10:01:00.000Z')
      old.run("UPDATE meters SET current_observation_id = 'current'")
      old.run(
        `INSERT INTO meter_offsets (id, meter_id, kind, effective_at, reason, recorded_at, previous_offset, offset_value, observation_id)
         VALUES ('o', 'm', 'adjustment', '2027-01-01T10:01:30.000Z', 'Test', '2027-01-01T10:01:30.000Z', 0, 5, 'service')`
      )
    })
    old.close()
    const db = new Database(file)
    expect(db.all('SELECT id FROM observations ORDER BY observed_at').map((r) => r.id)).toEqual(['service', 'typed', 'waiting', 'last', 'current'])
    expect(db.get('SELECT last_reading_date FROM scheduler')).toEqual({ last_reading_date: null })
    db.close()
  })

  it('D110: keeps every unit of an earlier version and what refers to it, without notes or links', () => {
    const old = new Database(file, MIGRATIONS.slice(0, 5))
    old.transaction(() => {
      old.run("INSERT INTO locations (id, name) VALUES ('l', 'Engine Room')")
      old.run("INSERT INTO systems (id, name) VALUES ('s', 'Propulsion')")
      old.run("INSERT INTO components (id, display_name, location_id, serial_number, installed_on, removed_on, status, revision) VALUES ('gone', 'Old pump', 'l', 'P-1', '2015-01-01', '2020-02-02', 'retired', 4)")
      old.run("INSERT INTO components (id, display_name, location_id, replaces_id, status) VALUES ('here', 'Pump', 'l', 'gone', 'installed')")
      old.run("INSERT INTO memberships (component_id, system_id) VALUES ('gone', 's'), ('here', 's')")
      old.run("INSERT INTO tasks (id, title, target_kind, target_component_id, state, created_at) VALUES ('t', 't', 'component', 'here', 'pending', 'now')")
    })
    const all = (db: Database) => ['components', 'memberships', 'tasks', 'locations', 'systems'].map((table) => db.all(`SELECT * FROM ${table} ORDER BY 1`))
    const [units, ...others] = all(old)
    old.close()
    const [memberships, tasks, ...places] = others
    const migrated = [
      units!.map((unit) => ({ ...unit, notes: null, links: '[]' })), memberships, tasks!.map((task) => ({ ...task, raised_at: null, raised_after: null })), ...places
    ]
    // The second start finds nothing left to do.
    for (let start = 0; start < 2; start++) {
      const db = new Database(file)
      expect(all(db)).toEqual(migrated)
      expect(db.all('PRAGMA foreign_key_check')).toEqual([])
      db.close()
    }
    // Going back takes a copy from before.
    expect(() => new Database(file, MIGRATIONS.slice(0, 5))).toThrow(/schema version \d+.*supports up to 5/)
  })

  it('D126: keeps incidents as they were, with no time for a status that was set before', () => {
    const old = new Database(file, MIGRATIONS.slice(0, 9))
    old.transaction(() => old.run("INSERT INTO incidents (id, title, status, started_on, cause_certainty, revision) VALUES ('i', 'Bilge alarm', 'watching', '2020-01-01', 'unknown', 4)"))
    const before = old.all('SELECT * FROM incidents')
    old.close()
    const db = new Database(file)
    expect(db.all('SELECT * FROM incidents')).toEqual(before.map((i) => ({ ...i, status_changed_at: null })))
    db.close()
  })

  it('D125: keeps the settings, tasks and past runs of an earlier version, with no task raised yet', () => {
    const old = new Database(file, MIGRATIONS.slice(0, 8))
    old.transaction(() => {
      old.run('UPDATE settings SET enabled = 1, retention_days = 45, mcp_enabled = 0, revision = 7')
      old.run("INSERT INTO definitions (id, target_kind, own_procedure, initial, skip, severity) VALUES ('d', 'vessel', '{}', '{}', '{}', 'major')")
      old.run("INSERT INTO occurrences (id, definition_id, due, procedure, state) VALUES ('o', 'd', '{\"date\":\"2020-01-01\"}', '{}', 'open')")
      old.run(
        `INSERT INTO tasks (id, title, target_kind, definition_id, occurrence_id, state, severity, priority, due, created_at, revision) VALUES
         ('t', 'Service', 'vessel', 'd', 'o', 'pending', 'major', 'normal', '{"date":"2020-01-01"}', '2020-01-01T00:05:00.000Z', 3),
         ('u', 'One-off', 'vessel', NULL, NULL, 'pending', NULL, 'urgent', NULL, '2020-01-02T00:05:00.000Z', 1)`
      )
      old.run("INSERT INTO runs (id, trigger_kind, started_at, finished_at, outcome) VALUES ('r', 'nightly', '2020-01-01T00:05:00.000Z', '2020-01-01T00:05:01.000Z', 'partial')")
      old.run(
        `INSERT INTO run_details (run_id, definition_id, outcome, task_id, due, reasons) VALUES
         ('r', 'd', 'created', 't', '{"date":"2020-01-01"}', '[]'), ('r', 'gone', 'failed', NULL, NULL, '["Broken"]')`
      )
    })
    const all = (db: Database) => ['settings', 'tasks', 'runs', 'run_details', 'definitions', 'occurrences'].map((table) => db.all(`SELECT * FROM ${table} ORDER BY 1, 2`))
    const [settings, tasks, ...others] = all(old)
    old.close()
    const migrated = [settings!.map((row) => ({ ...row, raise_after_days: 30 })), tasks!.map((task) => ({ ...task, raised_at: null, raised_after: null })), ...others]
    for (let start = 0; start < 2; start++) {
      const db = new Database(file)
      expect(all(db)).toEqual(migrated)
      expect(db.all('PRAGMA foreign_key_check')).toEqual([])
      db.close()
    }
    // The details still go with their run.
    const db = new Database(file)
    db.transaction(() => db.run("DELETE FROM runs WHERE id = 'r'"))
    expect(db.all('SELECT * FROM run_details')).toEqual([])
    db.close()
  })

  it('D98: keeps every document of an earlier version, with nobody named', () => {
    const old = new Database(file, MIGRATIONS.slice(0, 4))
    old.transaction(() => {
      old.run("INSERT INTO documents (id, title, type, source_kind, locator, revision) VALUES ('kept', 'Certificate', 'report', 'external', 'Binder', 3)")
      old.run(
        `INSERT INTO documents (id, title, type, document_revision, source_kind, file_key, original_filename, media_type, byte_length, content_digest)
         VALUES ('stored', 'Invoice', 'invoice', 'B', 'upload', 'key', 'invoice.pdf', 'application/pdf', 7, 'abc')`
      )
      old.run("INSERT INTO tasks (id, title, target_kind, state, created_at) VALUES ('t', 't', 'vessel', 'pending', 'now')")
      old.run("INSERT INTO document_links (task_id, document_id, evidence) VALUES ('t', 'stored', 0)")
    })
    const before = old.all('SELECT * FROM documents ORDER BY id')
    const links = old.all('SELECT * FROM document_links')
    old.close()
    const db = new Database(file)
    expect(db.all('SELECT * FROM documents ORDER BY id')).toEqual(before.map((d) => ({ ...d, party_id: null, memo_id: null, read_only: 1 })))
    expect(db.all('SELECT * FROM document_links')).toEqual(links.map((l) => ({ ...l, incident_id: null, component_id: null })))
    const plan = db.all("EXPLAIN QUERY PLAN SELECT count(*) FROM documents WHERE party_id = 'p'")
    expect(JSON.stringify(plan)).toContain('documents_party')
    expect(() => db.transaction(() => db.run("UPDATE documents SET party_id = 'nobody'"))).toThrow(/FOREIGN KEY/)
    db.close()
  })

  describe('D112: moving stored Markdown into the database', () => {
    const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
    const uploads = () => readdirSync(join(dir, 'uploads')).sort()
    /** A database of the version before, with one document for each file. */
    const before = (files: Record<string, { bytes: Uint8Array; name: string; type?: string; stored?: Uint8Array | null }>) => {
      mkdirSync(join(dir, 'uploads'))
      const old = new Database(file, MIGRATIONS.slice(0, 6))
      const keys: Record<string, string> = {}
      old.transaction(() => {
        old.run("INSERT INTO parties (id, kind, display_name) VALUES ('yard', 'organization', 'Example Yard')")
        old.run("INSERT INTO tasks (id, title, target_kind, state, created_at) VALUES ('t', 't', 'vessel', 'pending', 'now')")
        old.run("INSERT INTO documents (id, title, type, source_kind, locator) VALUES ('binder', 'Binder', 'manual', 'external', 'shelf.md')")
        for (const [id, { bytes, name, type = 'text/plain', stored = bytes }] of Object.entries(files)) {
          const key = (keys[id] = randomUUID())
          if (stored) writeFileSync(join(dir, 'uploads', key), stored)
          old.run(
            `INSERT INTO documents (id, revision, title, type, document_revision, source_kind, file_key, original_filename, media_type, byte_length, content_digest, party_id)
             VALUES (?, 3, ?, 'log', 'B', 'upload', ?, ?, ?, ?, ?, 'yard')`,
            id, id, key, name, type, bytes.length, digest(bytes)
          )
          old.run("INSERT INTO document_links (task_id, document_id, evidence) VALUES ('t', ?, 0)", id)
        }
      })
      const rows = old.all('SELECT * FROM documents ORDER BY id')
      const links = old.all('SELECT * FROM document_links ORDER BY document_id')
      old.close()
      return { keys, rows, links }
    }
    const bytes = (text: string) => new TextEncoder().encode(text)
    const good = {
      crlf: { bytes: bytes('# Größe\r\n\r\ntext  \r\n'), name: 'a.md' },
      marked: { bytes: new Uint8Array([0xef, 0xbb, 0xbf, 0x23, 0x20, 0x61]), name: 'b.MARKDOWN' },
      typed: { bytes: bytes('text'), name: 'no-name', type: 'text/markdown' }
    }
    const bad = {
      latin: { bytes: new Uint8Array([0x47, 0xf6, 0x0a]), name: 'c.md' },
      large: { bytes: bytes('x'.repeat(1024 * 1024 + 1)), name: 'd.md' },
      zero: { bytes: bytes('a\0b'), name: 'e.md' },
      changed: { bytes: bytes('as sent'), stored: bytes('as found'), name: 'f.md' },
      gone: { bytes: bytes('gone'), stored: null, name: 'g.md' },
      other: { bytes: bytes('plain'), name: 'h.txt' }
    }

    it('moves what can be kept byte for byte, and leaves every other file as it was', () => {
      const { keys, rows, links } = before({ ...good, ...bad })
      for (let start = 0; start < 2; start++) {
        const db = openDatabase(dir)
        const now = db.all('SELECT * FROM documents ORDER BY id')
        for (const [i, row] of rows.entries()) {
          const { memo_id: memoId, ...rest } = now[i]!
          const file = good[row.id as keyof typeof good]
          if (!file) {
            expect({ ...rest, memoId }).toEqual({ ...row, read_only: 1, memoId: null })
            continue
          }
          expect(rest).toEqual({ ...row, source_kind: 'memo', file_key: null, byte_length: null, content_digest: null, read_only: 1 })
          const [memo, ...more] = db.all('SELECT * FROM memo_revisions WHERE memo_id = ?', memoId!)
          expect(more).toEqual([])
          expect(memo).toMatchObject({ number: 1, saved_at: null, saved_by: null, by_agent: 0, digest: digest(file.bytes), byte_length: file.bytes.length })
          expect(Buffer.from(String(memo!.content)).equals(Buffer.from(file.bytes))).toBe(true)
        }
        expect(db.get('SELECT count(*) AS n FROM memos')!.n).toBe(3)
        expect(db.all('SELECT * FROM document_links ORDER BY document_id')).toEqual(links.map((l) => ({ ...l, incident_id: null, component_id: null })))
        expect(db.all('PRAGMA foreign_key_check')).toEqual([])
        expect(JSON.stringify(db.all("EXPLAIN QUERY PLAN SELECT count(*) FROM documents WHERE party_id = 'p'"))).toContain('documents_party')
        expect(uploads()).toEqual([keys.latin, keys.large, keys.zero, keys.changed, keys.other].sort())
        db.close()
      }
    })

    it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('starts, and says so, when a file that is no longer needed cannot be deleted', () => {
      before(good)
      const errors: unknown[] = []
      chmodSync(join(dir, 'uploads'), 0o500)
      try {
        const db = openDatabase(dir, (error) => errors.push(error))
        expect(db.get('SELECT count(*) AS n FROM memos')!.n).toBe(3)
        db.close()
      } finally {
        chmodSync(join(dir, 'uploads'), 0o700)
      }
      expect(errors).toHaveLength(3)
    })

    it('leaves the database and the files as they were when it fails', () => {
      const { rows } = before(good)
      const files = uploads()
      const bad = [...MIGRATIONS.slice(0, 6), `${MIGRATIONS[6]} INSERT INTO nowhere VALUES (1);`]
      expect(() => new Database(file, bad, () => 'text')).toThrow('Migration to schema version 7 failed')
      const old = new Database(file, MIGRATIONS.slice(0, 6))
      expect(old.all('SELECT * FROM documents ORDER BY id')).toEqual(rows)
      old.close()
      expect(uploads()).toEqual(files)
    })
  })

  it('D115: keeps every link of a document, with what each is for', () => {
    const old = new Database(file, MIGRATIONS.slice(0, 7))
    old.transaction(() => {
      old.run("INSERT INTO models (id, manufacturer, model_number) VALUES ('m', 'Acme', 'P1')")
      old.run("INSERT INTO templates (id, model_id, procedure) VALUES ('r', 'm', '{}')")
      old.run("INSERT INTO documents (id, title, type, source_kind, locator) VALUES ('d', 'Manual', 'manual', 'external', 'Shelf')")
      old.run("INSERT INTO tasks (id, title, target_kind, state, created_at) VALUES ('t', 't', 'vessel', 'completed', 'now')")
      old.run("INSERT INTO document_links (model_id, document_id) VALUES ('m', 'd')")
      old.run("INSERT INTO document_links (template_id, document_id, section) VALUES ('r', 'd', '4-2'), ('r', 'd', NULL)")
      old.run("INSERT INTO document_links (task_id, document_id, evidence) VALUES ('t', 'd', 1)")
    })
    const links = old.all('SELECT * FROM document_links ORDER BY rowid')
    old.close()
    for (let start = 0; start < 2; start++) {
      const db = new Database(file)
      expect(db.all('SELECT * FROM document_links ORDER BY rowid')).toEqual(links.map((l) => ({ ...l, incident_id: null, component_id: null })))
      expect(db.all('PRAGMA foreign_key_check')).toEqual([])
      expect(() => db.transaction(() => db.run("INSERT INTO document_links (model_id, document_id) VALUES ('m', 'd')"))).toThrow(/UNIQUE/)
      expect(() => db.transaction(() => db.run("INSERT INTO document_links (document_id) VALUES ('d')"))).toThrow(/CHECK/)
      db.close()
    }
  })

  it('D128: keeps every link of a 0.9.0 database, and lets a document be about one unit', () => {
    const old = new Database(file, MIGRATIONS.slice(0, 10))
    old.transaction(() => {
      old.run("INSERT INTO models (id, manufacturer, model_number) VALUES ('m', 'Acme', 'P1')")
      old.run("INSERT INTO templates (id, model_id, procedure) VALUES ('r', 'm', '{}')")
      old.run("INSERT INTO locations (id, name) VALUES ('here', 'Salon')")
      old.run("INSERT INTO components (id, display_name, model_id, location_id, revision, notes) VALUES ('c', 'Pump', 'm', 'here', 4, 'Hums')")
      old.run("INSERT INTO documents (id, title, type, source_kind, locator) VALUES ('d', 'Manual', 'manual', 'external', 'Shelf'), ('e', 'Photo', 'photo', 'external', 'Phone')")
      old.run("INSERT INTO tasks (id, title, target_kind, state, created_at) VALUES ('open', 't', 'vessel', 'pending', 'now'), ('done', 't', 'vessel', 'completed', 'now')")
      old.run("INSERT INTO incidents (id, title, status, cause_certainty) VALUES ('i', 'Leak', 'open', 'unknown')")
      // In no order of any column, because the order they were made in is kept.
      old.run("INSERT INTO document_links (incident_id, document_id) VALUES ('i', 'e')")
      old.run("INSERT INTO document_links (task_id, document_id, evidence) VALUES ('done', 'e', 1), ('done', 'd', 0), ('open', 'e', 0)")
      old.run("INSERT INTO document_links (template_id, document_id, section) VALUES ('r', 'd', '4-2'), ('r', 'd', NULL)")
      old.run("INSERT INTO document_links (model_id, document_id) VALUES ('m', 'd')")
    })
    const tables = () => old.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT IN ('document_links') ORDER BY name").map((t) => t.name)
    const names = tables()
    const rest = (db: Database) => names.map((name) => db.all(`SELECT * FROM ${name}`))
    const [links, others] = [old.all('SELECT * FROM document_links ORDER BY rowid'), rest(old)]
    expect(links).toHaveLength(7)
    old.close()
    for (let start = 0; start < 2; start++) {
      const db = new Database(file)
      expect(db.get('PRAGMA user_version')).toEqual({ user_version: MIGRATIONS.length })
      expect(db.all('SELECT * FROM document_links ORDER BY rowid')).toEqual(links.map((l) => ({ ...l, component_id: null })))
      expect(rest(db)).toEqual(others)
      expect(db.all('PRAGMA foreign_key_check')).toEqual([])
      db.close()
    }
    const db = new Database(file)
    const write = (sql: string) => () => db.transaction(() => db.run(sql))
    write("INSERT INTO document_links (component_id, document_id) VALUES ('c', 'd')")()
    expect(write("INSERT INTO document_links (component_id, document_id) VALUES ('c', 'd')")).toThrow(/UNIQUE/)
    expect(write("INSERT INTO document_links (component_id, document_id) VALUES ('nobody', 'e')")).toThrow(/FOREIGN KEY/)
    expect(write("INSERT INTO document_links (component_id, model_id, document_id) VALUES ('c', 'm', 'e')")).toThrow(/CHECK/)
    expect(write("INSERT INTO document_links (component_id, document_id, section) VALUES ('c', 'e', '4-2')")).toThrow(/CHECK/)
    // The rules for the links from before still hold.
    expect(write("INSERT INTO document_links (task_id, document_id) VALUES ('open', 'e')")).toThrow(/UNIQUE/)
    expect(write("DELETE FROM documents WHERE id = 'd'")).toThrow(/FOREIGN KEY/)
    expect(write("DELETE FROM components WHERE id = 'c'")).toThrow(/FOREIGN KEY/)
    write("DELETE FROM incidents WHERE id = 'i'")()
    write("DELETE FROM tasks WHERE id = 'open'")()
    expect(db.get('SELECT count(*) AS n FROM document_links')!.n).toBe(6)
    db.close()
  })

  it('keeps service history when a later migration rebuilds the tasks table', () => {
    const db = new Database(file)
    db.transaction(() => {
      db.run("INSERT INTO tasks (id, title, target_kind, state, created_at) VALUES ('t', 't', 'vessel', 'completed', 'now')")
      db.run("INSERT INTO completions (task_id, date_quality, recorded_at) VALUES ('t', 'unknown', 'now')")
    })
    const { sql } = db.get<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name = 'tasks'")!
    db.close()
    const rebuild = `${sql.replace('CREATE TABLE tasks', 'CREATE TABLE tasks_new')};
      INSERT INTO tasks_new SELECT * FROM tasks; DROP TABLE tasks; ALTER TABLE tasks_new RENAME TO tasks;`
    const after = new Database(file, [...MIGRATIONS, rebuild])
    expect(after.get('SELECT count(*) AS n FROM completions')!.n).toBe(1)
    expect(() => after.transaction(() => after.run("INSERT INTO memberships VALUES ('x', 'x')"))).toThrow(/FOREIGN KEY/)
    after.close()
  })

  it('refuses a newer schema without changing the file', () => {
    new Database(file, [...MIGRATIONS, 'CREATE TABLE future (a TEXT)']).close()
    const before = readFileSync(file)
    expect(() => new Database(file)).toThrow(/Install a newer ShipKeeper/)
    expect(readFileSync(file).equals(before)).toBe(true)
  })

  it('refuses a file that is not a database and leaves it alone', () => {
    writeFileSync(file, 'not a database, but precious to somebody'.repeat(50))
    const before = readFileSync(file)
    expect(() => new Database(file)).toThrow()
    expect(readFileSync(file).equals(before)).toBe(true)
  })

  it('opens from a copied directory after a clean close', () => {
    const db = openDatabase(dir)
    db.transaction(() => addSystem(db, 'moved'))
    db.close()
    expect(existsSync(`${file}-wal`)).toBe(false)
    const copy = join(dir, 'copy')
    cpSync(file, join(copy, DATABASE_FILE))
    const other = openDatabase(copy)
    expect(systems(other)).toEqual(['moved'])
    other.close()
  })
})

describe('transactions', () => {
  it('rolls back every write and drops its notifications on failure', () => {
    const db = openDatabase(dir)
    const sent: string[] = []
    expect(() =>
      db.transaction(() => {
        addSystem(db, 'a')
        db.onCommit(() => sent.push('a'))
        db.transaction(() => addSystem(db, 'b'))
        throw new Error('stop')
      })
    ).toThrow('stop')
    expect(systems(db)).toEqual([])
    db.transaction(() => {
      addSystem(db, 'c')
      db.onCommit(() => sent.push('c'))
      expect(sent).toEqual([])
    })
    expect(sent).toEqual(['c'])
    db.close()
  })

  it('leaves nothing behind after a dry run', () => {
    const db = openDatabase(dir)
    const sent: string[] = []
    const seen = db.dryRun(() => {
      addSystem(db, 'preview')
      db.onCommit(() => sent.push('preview'))
      return systems(db)
    })
    expect(seen).toEqual(['preview'])
    expect(systems(db)).toEqual([])
    db.transaction(() => addSystem(db, 'real'))
    expect(sent).toEqual([])
    db.close()
  })

  it('reports a failed notification without failing the saved write or the other notifications', () => {
    const db = openDatabase(dir)
    const errors: unknown[] = []
    const sent: string[] = []
    db.onCallbackError = (e) => errors.push(e)
    db.transaction(() => {
      addSystem(db, 'a')
      db.onCommit(() => {
        throw new Error('listener')
      })
      db.onCommit(() => sent.push('a'))
    })
    expect([systems(db), sent, errors.length]).toEqual([['a'], ['a'], 1])
    db.close()
  })

  it('rejects writes outside a transaction and asynchronous work inside one', () => {
    const db = openDatabase(dir)
    expect(() => addSystem(db, 'x')).toThrow(/outside a transaction/)
    expect(() => db.transaction(async () => addSystem(db, 'x'))).toThrow(/synchronous/)
    expect(systems(db)).toEqual([])
    db.close()
  })
})

describe('constraints', () => {
  it('allows one open cycle per definition and one outstanding attempt per cycle', () => {
    const db = openDatabase(dir)
    db.transaction(() => {
      db.run(
        "INSERT INTO definitions (id, target_kind, own_procedure, initial, skip) VALUES ('d', 'vessel', '{}', '{}', '{}')"
      )
      db.run("INSERT INTO occurrences (id, definition_id, due, procedure, state) VALUES ('o', 'd', '{}', '{}', 'open')")
    })
    const occurrence = () =>
      db.run("INSERT INTO occurrences (id, definition_id, due, procedure, state) VALUES ('p', 'd', '{}', '{}', 'suspended')")
    expect(() => db.transaction(occurrence)).toThrow(/UNIQUE/)
    const task = (id: string, state: string) =>
      db.run(
        `INSERT INTO tasks (id, title, target_kind, definition_id, occurrence_id, state, created_at)
         VALUES (?, 't', 'vessel', 'd', 'o', ?, 'now')`,
        id,
        state
      )
    db.transaction(() => task('1', 'pending'))
    expect(() => db.transaction(() => task('2', 'returned'))).toThrow(/UNIQUE/)
    db.transaction(() => task('3', 'canceled'))
    db.close()
  })

  it('requires a location while installed, and quality flags that match their values', () => {
    const db = openDatabase(dir)
    const component = (status: string) =>
      db.transaction(() => db.run('INSERT INTO components (id, display_name, status) VALUES (?, ?, ?)', status, 'Pump', status))
    expect(() => component('installed')).toThrow(/CHECK/)
    component('retired')
    db.transaction(() =>
      db.run("INSERT INTO tasks (id, title, target_kind, state, created_at) VALUES ('t', 't', 'vessel', 'completed', 'now')")
    )
    const complete = (date: string | null, quality: string, cost: string | null, currency: string | null) =>
      db.transaction(() =>
        db.run(
          `INSERT INTO completions (task_id, service_date, date_quality, recorded_at, cost, currency)
           VALUES ('t', ?, ?, 'now', ?, ?)`,
          date,
          quality,
          cost,
          currency
        )
      )
    expect(() => complete(null, 'actual', null, null)).toThrow(/CHECK/)
    expect(() => complete('2026-01-01', 'unknown', null, null)).toThrow(/CHECK/)
    expect(() => complete('2026-01-01', 'actual', '5.00', null)).toThrow(/CHECK/)
    complete('2026-01-01', 'actual', '5.00', 'USD')
    db.close()
  })

  it('enforces foreign keys on the connection it opens', () => {
    const db = openDatabase(dir)
    expect(() => db.transaction(() => db.run("INSERT INTO memberships VALUES ('none', 'none')"))).toThrow(/FOREIGN KEY/)
    db.close()
    const raw = new DatabaseSync(file)
    expect(raw.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    raw.close()
  })
})
