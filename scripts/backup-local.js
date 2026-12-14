import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

const dataDirectory = path.resolve(process.env.PGLITE_DATA_DIR ?? ".local-data/eupor.pgdata");
const backupDirectory = path.resolve(process.env.BACKUP_DIR ?? ".local-data/backups");
const database = new PGlite(dataDirectory);
try {
  await database.waitReady;
  const snapshot = await database.dumpDataDir("gzip");
  const timestamp = new Date().toISOString().replaceAll(":", "-");
  const backupPath = path.join(backupDirectory, `eupor-${timestamp}.tgz`);
  await mkdir(backupDirectory, { recursive: true });
  await writeFile(backupPath, Buffer.from(await snapshot.arrayBuffer()), { flag: "wx" });
  process.stdout.write(`Local PostgreSQL-compatible database backup created at ${backupPath}\n`);
} finally {
  await database.close();
}
