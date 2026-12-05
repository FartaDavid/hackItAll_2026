import { loadIssuerKeys, loadLocalEnvironment, readConfig } from './platform/config.js'
import { assertVoterKey, migrate, openDatabase, unixNow } from './platform/database.js'
import { createApp } from './platform/app.js'

try {
  loadLocalEnvironment()
  const config = readConfig(process.env)
  const issuer = loadIssuerKeys(config)
  const db = openDatabase(config.databasePath)
  try {
    migrate(db)
    assertVoterKey(db, config.voterKey)
    const app = createApp({ config, issuer, db, now: unixNow })
    const listener = app.listen(config.port, '127.0.0.1', () =>
      console.log(`ORIGIN API listening on http://127.0.0.1:${config.port}`))
    listener.on('error', (error: NodeJS.ErrnoException) => {
      db.close()
      console.error(`ORIGIN could not listen on port ${config.port} (${error.code ?? 'unknown error'})`)
      process.exitCode = 1
    })
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.once(signal, () => listener.close(() => db.close()))
    }
  } catch (error) {
    db.close()
    throw error
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Server startup failed')
  process.exitCode = 1
}
