import { createDatabase } from "../server/database.js";

const database = await createDatabase();
try {
  const applied = await database.migrate();
  process.stdout.write(applied.length
    ? `Applied migrations: ${applied.join(", ")}\n`
    : "Database schema is current.\n");
} finally {
  await database.close();
}
