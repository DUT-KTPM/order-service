import { DataSource } from 'typeorm';
import { createMigrationOptions } from '../config/database.config';

async function runMigrations(): Promise<number> {
  const source = new DataSource(
    createMigrationOptions(process.env.DIRECT_DATABASE_URL),
  );

  try {
    await source.initialize();
    const applied = await source.runMigrations({ transaction: 'all' });
    return applied.length;
  } finally {
    if (source.isInitialized) await source.destroy();
  }
}

void runMigrations()
  .then((applied) => console.log(`Applied migrations: ${applied}`))
  .catch(() => {
    // Driver errors can contain connection details. Report only a safe message.
    console.error(
      'Order migration failed. Check DIRECT_DATABASE_URL, database access and migration state.',
    );
    process.exitCode = 1;
  });
