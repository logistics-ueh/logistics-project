import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { applyMigrations, createDatabase } from "../server/database.js";

test("D1–D9 migrations create every R6 table and the separate auth tables", async () => {
  const database = new PGlite();
  try {
    await applyMigrations(database);
    const result = await database.query(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
    );
    const tables = result.rows.map(row => row.tablename);
    assert.equal(tables.length, 42);
    for (const table of [
      "yeu_cau", "ho_so", "nut_giao", "cau_hinh_nut", "huong", "lan",
      "lan_huong", "pha", "pha_huong", "chuyen_pha", "tap_ung_vien",
      "nut_trong_tap", "pha_bao_cao", "bo_quan_sat", "so_do_huong",
      "tu_van", "lan_xet", "boi_canh", "goi_nang_cap", "lan_chay",
      "chi_so_run", "doi_chung", "bo_loi_ich", "loi_ich_nut",
      "dieu_kien_dt", "pham_vi_dt", "bao_gia", "phuong_an",
      "nut_duoc_chon", "doi_chieu_nho", "bao_cao", "muc_tu_van",
      "muc_dau_tu", "lan_xuat", "su_kien", "thong_bao",
      "eupor_auth_users", "eupor_auth_sessions",
      "eupor_request_payloads", "eupor_benefit_group_metrics",
      "schema_migrations",
    ]) assert.ok(tables.includes(table), `Missing table ${table}`);

    const mapping = await database.query(
      "SELECT store_code, unnest(table_names) AS table_name FROM eupor_data_store_catalog ORDER BY store_code, table_name",
    );
    assert.equal(mapping.rows.filter(row => row.store_code === "D1").length, 9);
    assert.equal(mapping.rows.filter(row => row.store_code === "D6").length, 3);
    assert.equal(mapping.rows.filter(row => row.store_code === "D9").length, 8);
  } finally {
    await database.close();
  }
});

test("immutable-version migration preserves preexisting D1 and D2 rows as unverified", async () => {
  const database = new PGlite();
  try {
    const initialMigration = await readFile(new URL("../supabase/migrations/20261215000000_initial_r6_d1_d9.sql", import.meta.url), "utf8");
    const versionMigration = await readFile(new URL("../supabase/migrations/20261215010000_immutable_version_hashes.sql", import.meta.url), "utf8");
    await database.exec(initialMigration);
    await database.query("INSERT INTO yeu_cau(ma_yc,vai_tro,loai_yc) VALUES('LEGACY-1','E2','plan')");
    await database.query("INSERT INTO ho_so(ma_ban_hs,ma_yc,ma_ho_so,phien_ban) VALUES('HS-LEGACY','LEGACY-1','HS-LEGACY',1)");
    await database.query("INSERT INTO tap_ung_vien(ma_ban_tap,ma_ban_hs,ma_yc,ma_tap,phien_ban,pham_vi,tieu_chi) VALUES('SET-LEGACY','HS-LEGACY','LEGACY-1','SET-LEGACY',1,'all','legacy')");
    await database.exec(versionMigration);

    const result = await database.query(`
      SELECT h.noi_dung_hash AS profile_hash, t.noi_dung_hash AS candidate_hash
      FROM ho_so h CROSS JOIN tap_ung_vien t
      WHERE h.ma_ban_hs='HS-LEGACY' AND t.ma_ban_tap='SET-LEGACY'
    `);
    assert.deepEqual(result.rows[0], {
      profile_hash: "legacy-unverified:HS-LEGACY",
      candidate_hash: "legacy-unverified:SET-LEGACY",
    });
  } finally {
    await database.close();
  }
});

test("local PGlite data survives a clean close and reopen", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "eupor-pglite-persist-"));
  try {
    let database = await createDatabase({ dataDirectory: directory });
    await database.migrate();
    await database.query("INSERT INTO nut_giao(ma_nut,ten_nut) VALUES('PERSIST-1','Persisted node')");
    await database.close();

    database = await createDatabase({ dataDirectory: directory });
    const result = await database.query("SELECT ten_nut FROM nut_giao WHERE ma_nut='PERSIST-1'");
    assert.equal(result.rows[0].ten_nut, "Persisted node");
    await database.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a local PGlite data directory can be backed up and restored into a new directory", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "eupor-pglite-source-"));
  const restoreDirectory = path.join(directory, "restored");
  let source;
  let restored;
  try {
    source = new PGlite(path.join(directory, "source"));
    await source.waitReady;
    await source.query("CREATE TABLE backup_check (id integer PRIMARY KEY, value text NOT NULL)");
    await source.query("INSERT INTO backup_check(id,value) VALUES(1,'recovered')");
    const archive = await source.dumpDataDir("gzip");
    await source.close();
    source = null;

    restored = new PGlite(restoreDirectory, { loadDataDir: archive });
    await restored.waitReady;
    const result = await restored.query("SELECT value FROM backup_check WHERE id=1");
    assert.equal(result.rows[0].value, "recovered");
  } finally {
    await source?.close();
    await restored?.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("R6 keys prevent duplicate observations and reject orphan child rows", async () => {
  const database = new PGlite();
  try {
    await applyMigrations(database);
    await database.query(
      "INSERT INTO yeu_cau(ma_yc, vai_tro, loai_yc, luc_nhan) VALUES ($1, $2, $3, $4)",
      ["REQ-1", "E1", "advice", "2026-12-15T00:00:00Z"],
    );
    await database.query(
      "INSERT INTO ho_so(ma_ban_hs, ma_yc, ma_ho_so, phien_ban, noi_dung_hash, trang_thai) VALUES ($1, $2, $3, $4, $5, $6)",
      ["PROFILE-1", "REQ-1", "HS1", 1, "profile-hash-1", "published"],
    );
    await assert.rejects(database.query(
      "INSERT INTO ho_so(ma_ban_hs, ma_yc, ma_ho_so, phien_ban, noi_dung_hash) VALUES ($1, $2, $3, $4, $5)",
      ["PROFILE-2", "REQ-1", "HS1", 1, "profile-hash-1"],
    ));
    await assert.rejects(database.query(
      "INSERT INTO tu_van(ma_tu_van, ma_yc, ma_ban_qs, trang_thai, luc_lap) VALUES ($1, $2, $3, $4, $5)",
      ["ADVICE-1", "REQ-1", "MISSING-QS", "blocked", "2026-12-15T00:00:00Z"],
    ));
  } finally {
    await database.close();
  }
});

test("a failed multi-table write rolls back the complete transaction", async () => {
  const database = new PGlite();
  try {
    await applyMigrations(database);
    await database.query("BEGIN");
    await database.query(
      "INSERT INTO yeu_cau(ma_yc, vai_tro, loai_yc, luc_nhan) VALUES ('REQ-ROLLBACK','E1','advice',now())",
    );
    await assert.rejects(database.query(
      "INSERT INTO ho_so(ma_ban_hs, ma_yc, ma_ho_so, phien_ban) VALUES ('ORPHAN','missing-request','HS1',1)",
    ));
    await database.query("ROLLBACK");
    const check = await database.query("SELECT count(*)::int AS count FROM yeu_cau WHERE ma_yc='REQ-ROLLBACK'");
    assert.equal(check.rows[0].count, 0);
  } finally {
    await database.close();
  }
});
