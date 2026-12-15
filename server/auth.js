import { createHash, createHmac, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);
const sessionLifetimeMs = 8 * 60 * 60 * 1000;

function hash(value) {
  return createHash("sha256").update(value).digest();
}

function csrfFor(sessionToken) {
  return createHmac("sha256", sessionToken).update("eupor-csrf-v1").digest("base64url");
}

export async function createPasswordHash(password, salt = randomBytes(16)) {
  const passwordHash = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return { salt, passwordHash };
}

export async function createUser(database, { username, role, password }) {
  const normalizedName = username.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{1,63}$/.test(normalizedName)) {
    throw new Error("Tên tài khoản chỉ nhận chữ thường, số, dấu chấm, gạch dưới hoặc gạch ngang.");
  }
  if (!["E1", "E2", "Admin"].includes(role)) throw new Error("Vai trò phải là E1, E2 hoặc Admin.");
  if (typeof password !== "string" || password.length < 12 || password.length > 256) {
    throw new Error("Mật khẩu cần từ 12 đến 256 ký tự.");
  }
  const { salt, passwordHash } = await createPasswordHash(password);
  const result = await database.query(
    `INSERT INTO eupor_auth_users(user_id, username, role, password_salt, password_hash)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING user_id, username, role, is_active, created_at`,
    [randomUUID(), normalizedName, role, salt, passwordHash],
  );
  return publicUser(result.rows[0]);
}

const hostedAccounts = [
  ["e1.demo", "E1", "E1_PASSWORD"], ["e2.demo", "E2", "E2_PASSWORD"], ["admin.demo", "Admin", "ADMIN_PASSWORD"],
];

// A hosted server has no terminal for user:create, so its accounts come from secret environment variables.
export async function ensureAccounts(database, env = process.env) {
  for (const [username, role, variable] of hostedAccounts) {
    const password = env[variable];
    if (!password) continue;
    if (password.length < 12 || password.length > 256) throw new Error(`${variable} cần từ 12 đến 256 ký tự.`);
    const user = (await database.query(
      "SELECT user_id, password_salt, password_hash FROM eupor_auth_users WHERE lower(username)=$1", [username])).rows[0];
    if (!user) {
      await createUser(database, { username, role, password });
      continue;
    }
    if (timingSafeEqual(await scrypt(password, user.password_salt, 64, { N: 16384, r: 8, p: 1 }), user.password_hash)) continue;
    const { salt, passwordHash } = await createPasswordHash(password);
    await database.transaction(async tx => {
      await tx.query("UPDATE eupor_auth_users SET password_salt=$2, password_hash=$3 WHERE user_id=$1", [user.user_id, salt, passwordHash]);
      await tx.query("UPDATE eupor_auth_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL", [user.user_id]);
    });
  }
}

export function publicUser(user) {
  return { id: user.user_id, username: user.username, role: user.role, isActive: user.is_active };
}

export async function authenticate(database, username, password, now = new Date()) {
  if (typeof username !== "string" || typeof password !== "string" || password.length > 256) return null;
  const result = await database.query(
    `SELECT user_id, username, role, is_active, password_salt, password_hash
     FROM eupor_auth_users WHERE lower(username) = lower($1)`,
    [username.trim()],
  );
  const user = result.rows[0];
  if (!user || !user.is_active) return null;

  const candidate = await scrypt(password, user.password_salt, 64, { N: 16384, r: 8, p: 1 });
  if (!timingSafeEqual(candidate, user.password_hash)) return null;

  const sessionToken = randomBytes(32).toString("base64url");
  const csrfToken = csrfFor(sessionToken);
  const sessionIdHash = hash(sessionToken);
  const csrfHash = hash(csrfToken);
  const expiresAt = new Date(now.getTime() + sessionLifetimeMs);
  await database.transaction(async tx => {
    await tx.query(
      `INSERT INTO eupor_auth_sessions(token_hash, user_id, csrf_hash, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [sessionIdHash, user.user_id, csrfHash, now, expiresAt],
    );
    await tx.query("UPDATE eupor_auth_users SET last_login_at = $2 WHERE user_id = $1", [user.user_id, now]);
    await tx.query(
      `INSERT INTO su_kien(ma_sk, cong_doan, bat_dau, ket_thuc, co_so_gio, trang_thai, tham_chieu_ra)
       VALUES ($1, 'login', $2, $2, 'UTC', 'succeeded', jsonb_build_object('role', $3::text))`,
      ["AUTH-" + randomUUID(), now, user.role],
    );
  });
  return { user: publicUser(user), sessionToken, csrfToken, expiresAt };
}

export async function readSession(database, token, now = new Date()) {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const result = await database.query(
    `SELECT s.token_hash, s.csrf_hash, s.expires_at, u.user_id, u.username, u.role, u.is_active
     FROM eupor_auth_sessions s JOIN eupor_auth_users u ON u.user_id = s.user_id
     WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > $2 AND u.is_active = true`,
    [hash(token), now],
  );
  const row = result.rows[0];
  return row ? {
    user: publicUser(row),
    csrfHash: row.csrf_hash,
    expiresAt: row.expires_at,
    csrfToken: csrfFor(token),
  } : null;
}

export function verifyCsrf(session, token) {
  if (!session || typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
  return timingSafeEqual(hash(token), session.csrfHash);
}

export async function revokeSession(database, token, now = new Date()) {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
  const result = await database.query(
    "UPDATE eupor_auth_sessions SET revoked_at = $2 WHERE token_hash = $1 AND revoked_at IS NULL RETURNING token_hash",
    [hash(token), now],
  );
  return result.rowCount === 1;
}
