import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'

it('has the SQLite features storage relies on', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON; CREATE TABLE a(id TEXT PRIMARY KEY) STRICT; CREATE TABLE b(a TEXT REFERENCES a) STRICT')
  expect(() => db.prepare('INSERT INTO b VALUES (?)').run('missing')).toThrow(/FOREIGN KEY/)
  db.close()
})
