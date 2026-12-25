import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { setDatabase } from '../src/db/client.js'
import { clearUserCache } from '../src/models/User.js'
import { clearSnapshotCache } from '../src/store/snapshotStore.js'

// An in-memory SQLite database with the parts of the D1 interface the app uses.
export function useTestDatabase() {
  const sqlite = new DatabaseSync(':memory:')
  const migrations = new URL('../migrations/', import.meta.url)
  for (const name of readdirSync(migrations).sort()) sqlite.exec(readFileSync(new URL(name, migrations), 'utf8'))
  const written = []
  const execute = ({ sql, params }) => {
    const prepared = sqlite.prepare(sql)
    if (/^\s*select/i.test(sql)) return { results: prepared.all(...params) }
    written.push(sql)
    return { results: [], meta: { changes: Number(prepared.run(...params).changes) } }
  }
  setDatabase({
    prepare: (sql) => ({
      bind: (...params) => ({ sql, params, all: async () => execute({ sql, params }), run: async () => execute({ sql, params }) }),
    }),
    batch: async (statements) => {
      sqlite.exec('BEGIN')
      try {
        const results = statements.map(execute)
        sqlite.exec('COMMIT')
        return results
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
  })
  clearSnapshotCache()
  clearUserCache()
  return { sqlite, written }
}
