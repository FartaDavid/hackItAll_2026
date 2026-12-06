import { loadLocalEnvironment, readConfig } from './platform/config.js'
import { assertVoterKey, migrate, openDatabase, seedLocal, unixNow } from './platform/database.js'
import { createApp } from './platform/app.js'
import { scheduleCleanup } from './platform/cleanup.js'

try {
  loadLocalEnvironment()
  const config = readConfig(process.env)
  const db = openDatabase(config.databasePath)
  try {
    migrate(db)
    assertVoterKey(db, config.voterKey)
    // A fresh database has no voting round, and the poll cannot open without one. This is a no-op when one exists.
    seedLocal(db, config.voterKey)
    const app = createApp({ config, db, now: unixNow })
    const cleaning = scheduleCleanup(db, unixNow)
    const listener = app.listen(config.port, '127.0.0.1', () =>
      console.log(`ORIGIN API listening on http://127.0.0.1:${config.port}`))
    listener.on('error', (error: NodeJS.ErrnoException) => {
      cleaning.stop()
      db.close()
      console.error(`ORIGIN could not listen on port ${config.port} (${error.code ?? 'unknown error'})`)
      process.exitCode = 1
    })
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.once(signal, () => { cleaning.stop(); listener.close(() => db.close()) })
    }
  } catch (error) {
    db.close()
    throw error
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Server startup failed')
  process.exitCode = 1
}
