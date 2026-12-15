import { mkdir, readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";

const { Pool } = pg;
const migrationDirectory = fileURLToPath(new URL("../supabase/migrations/", import.meta.url));

export async function createDatabase(options = {}) {
  const connectionString = options.connectionString ?? process.env.DATABASE_URL;
  let adapter;

  if (connectionString) {
    const pool = options.pool ?? new Pool({
      connectionString,
      max: 5,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30_000,
      ssl: process.env.DATABASE_SSL === "disable" ? false : { rejectUnauthorized: true },
    });
    // Without a listener, a dropped idle connection would stop the whole server.
    pool.on("error", error => process.stderr.write(`PostgreSQL connection lost: ${error.code ?? error.name}\n`));
    adapter = {
      dialect: "postgres",
      query: (sql, parameters = []) => pool.query(sql, parameters),
      exec: sql => pool.query(sql),
      transaction: async work => {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const result = await work({
            query: (sql, parameters = []) => client.query(sql, parameters),
            exec: sql => client.query(sql),
          });
          await client.query("COMMIT");
          return result;
        } catch (error) {
          await client.query("ROLLBACK").catch(() => {});
          throw error;
        } finally {
          client.release();
        }
      },
      close: () => pool.end(),
    };
  } else {
    const dataDirectory = options.dataDirectory ?? process.env.PGLITE_DATA_DIR ?? ".local-data/eupor.pgdata";
    await mkdir(path.dirname(path.resolve(dataDirectory)), { recursive: true });
    const database = options.database ?? new PGlite(dataDirectory);
    await database.waitReady;
    adapter = {
      dialect: "pglite",
      query: (sql, parameters = []) => database.query(sql, parameters),
      exec: sql => database.exec(sql),
      transaction: work => database.transaction(tx => work({
        query: (sql, parameters = []) => tx.query(sql, parameters),
        exec: sql => tx.exec(sql),
      })),
      close: () => database.close(),
    };
  }

  return {
    ...adapter,
    migrate: () => applyMigrations(adapter),
  };
}

export async function applyMigrations(database) {
  await database.query("CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())");
  await database.query("ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY");

  const files = (await readdir(migrationDirectory)).filter(file => file.endsWith(".sql")).sort();
  const applied = new Map((await database.query("SELECT version, checksum FROM schema_migrations"))
    .rows.map(row => [row.version, row.checksum]));
  const newlyApplied = [];

  for (const file of files) {
    const sql = await readFile(path.join(migrationDirectory, file), "utf8");
    // Git may check the file out with CRLF or LF. Both must give the same checksum.
    const checksum = createHash("sha256").update(sql.replaceAll("\r\n", "\n")).digest("hex");
    const existingChecksum = applied.get(file);
    if (existingChecksum) {
      if (existingChecksum !== checksum) throw new Error("Applied migration was modified: " + file);
      continue;
    }

    await database.transaction(async tx => {
      await tx.exec(sql);
      await tx.query("INSERT INTO schema_migrations(version, checksum) VALUES ($1, $2)", [file, checksum]);
    });
    newlyApplied.push(file);
  }

  return newlyApplied;
}
