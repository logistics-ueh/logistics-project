import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { authenticate, ensureAccounts, readSession } from "../server/auth.js";
import { createDatabase } from "../server/database.js";

process.env.TRUST_PROXY = "true";
const { createEuporServer } = await import("../server/main.js");
const newPassword = () => randomBytes(12).toString("hex");

test("hosted accounts are created once and follow the configured password", async () => {
  const database = await createDatabase({ database: new PGlite() });
  await database.migrate();
  const env = { E1_PASSWORD: newPassword(), ADMIN_PASSWORD: newPassword() };
  await ensureAccounts(database, env);
  const session = await authenticate(database, "e1.demo", env.E1_PASSWORD);
  assert.equal(session.user.role, "E1");
  assert.equal(await authenticate(database, "e2.demo", newPassword()), null);

  await ensureAccounts(database, env);
  assert.ok(await readSession(database, session.sessionToken), "an unchanged password keeps the session");

  const changed = { ...env, E1_PASSWORD: newPassword() };
  await ensureAccounts(database, changed);
  assert.equal(await authenticate(database, "e1.demo", env.E1_PASSWORD), null);
  assert.ok(await authenticate(database, "e1.demo", changed.E1_PASSWORD));
  assert.equal(await readSession(database, session.sessionToken), null);
  await assert.rejects(ensureAccounts(database, { E2_PASSWORD: "short" }), /E2_PASSWORD/);
  await database.close();
});

test("behind a proxy, failed sign-ins only block the visitor that made them", async t => {
  const database = await createDatabase({ database: new PGlite() });
  const { server } = await createEuporServer({ database });
  await database.migrate();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const attempt = async (address, username = "nobody") => (await fetch(`${origin}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, "x-forwarded-for": `${address}, 10.0.0.1` },
    body: JSON.stringify({ username, password: "wrong" }),
  })).status;
  for (let i = 0; i < 5; i++) assert.equal(await attempt("203.0.113.1"), 401);
  assert.equal(await attempt("203.0.113.1"), 429);
  assert.equal(await attempt("203.0.113.1", " NoBody "), 429);
  assert.equal(await attempt("203.0.113.2"), 401);
  assert.equal(await attempt("203.0.113.1", "e2.demo"), 401, "another account on the same Wi-Fi can still sign in");

  const empty = await fetch(`${origin}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin }, body: "null" });
  assert.equal(empty.status, 400);
  assert.equal((await fetch(`${origin}/%E0%A4%A`)).status, 400);
});
