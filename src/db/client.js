// Thin layer over a D1 binding. Tests pass in an object with the same prepare/batch methods.
let database = null

export function setDatabase(next) {
  database = next
}

export function db() {
  if (!database) throw new Error('The SQL database is not configured.')
  return database
}

export async function all(sql, ...params) {
  return (await db().prepare(sql).bind(...params).all()).results
}

export async function first(sql, ...params) {
  return (await all(sql, ...params))[0] || null
}

export async function run(sql, ...params) {
  return (await db().prepare(sql).bind(...params).run()).meta?.changes || 0
}

export const statement = (sql, ...params) => db().prepare(sql).bind(...params)

// A batch is one transaction: every statement is saved, or none.
export async function batch(statements) {
  return statements.length ? db().batch(statements) : []
}
