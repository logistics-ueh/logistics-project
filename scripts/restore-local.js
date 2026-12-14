import { access, mkdir, readFile, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

const [backupPathArg, targetDirectoryArg] = process.argv.slice(2);
if (!backupPathArg || !targetDirectoryArg) {
  process.stderr.write("Usage: npm run db:restore:local -- <backup.tgz> <new-empty-data-directory>\n");
  process.exit(2);
}

const backupPath = path.resolve(backupPathArg);
const targetDirectory = path.resolve(targetDirectoryArg);
const currentDirectory = path.resolve(process.env.PGLITE_DATA_DIR ?? ".local-data/eupor.pgdata");
if (targetDirectory === currentDirectory) {
  throw new Error("Restore into a separate directory. The current local database will not be overwritten.");
}

let targetExists = true;
try {
  await access(targetDirectory);
} catch {
  targetExists = false;
}
if (targetExists && (await readdir(targetDirectory)).length > 0) {
  throw new Error("The restore target already contains files. Choose a new empty directory.");
}

const archive = await readFile(backupPath);
await mkdir(targetDirectory, { recursive: true });
const database = new PGlite(targetDirectory, { loadDataDir: new Blob([archive]) });
try {
  await database.waitReady;
  const result = await database.query("SELECT count(*)::int AS count FROM schema_migrations");
  process.stdout.write(`Restored local database to ${targetDirectory} with ${result.rows[0].count} migrations.\n`);
} catch (error) {
  await database.close().catch(() => {});
  if (!targetExists) await rm(targetDirectory, { recursive: true, force: true });
  throw error;
}
await database.close();
