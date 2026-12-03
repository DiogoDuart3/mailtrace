import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { AppDb } from "./db";

export interface AdminUser {
  id: string;
  email: string;
  name: string;
  totp_enabled: boolean;
  created_at: string;
}

export interface ProjectRow {
  id: string;
  name: string;
  slug: string;
  api_key_prefix: string;
  api_key_hash: string;
  track_opens: number;
  track_clicks: number;
  default_from: string;
  webhook_url: string;
  webhook_secret: string;
  created_at: string;
}

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function generateApiKey(): { rawKey: string; prefix: string; hash: string } {
  const secret = randomBytes(24).toString("base64url");
  const rawKey = `mt_live_${secret}`;
  return {
    rawKey,
    prefix: rawKey.slice(0, 14),
    hash: sha256(rawKey),
  };
}

export function hashIp(ip: string, salt: string): string {
  if (!ip) return "";
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 16);
}

export function hasAnyAdmin(db: AppDb): boolean {
  const row = db.query<{ count: number }, []>("SELECT COUNT(*) as count FROM admins").get();
  return (row?.count ?? 0) > 0;
}

export async function createAdmin(
  db: AppDb,
  email: string,
  password: string,
  name = "Admin",
): Promise<AdminUser> {
  const normalized = email.trim().toLowerCase();
  const hash = await Bun.password.hash(password, { algorithm: "argon2id" });
  const id = randomUUID();
  db.query("INSERT INTO admins (id, email, name, password_hash) VALUES (?, ?, ?, ?)").run(
    id,
    normalized,
    name.trim() || "Admin",
    hash,
  );
  const row = db
    .query<{ id: string; email: string; name: string; totp_enabled: number; created_at: string }, [string]>(
      "SELECT id, email, name, totp_enabled, created_at FROM admins WHERE id = ?",
    )
    .get(id)!;
  return { ...row, totp_enabled: Boolean(row.totp_enabled) };
}

export async function verifyAdminCredentials(
  db: AppDb,
  email: string,
  password: string,
): Promise<(AdminUser & { totp_secret: string; recovery_codes: string[] }) | null> {
  const normalized = email.trim().toLowerCase();
  const row = db
    .query<
      {
        id: string;
        email: string;
        name: string;
        password_hash: string;
        totp_secret: string;
        totp_enabled: number;
        recovery_codes: string;
        created_at: string;
      },
      [string]
    >(
      "SELECT id, email, name, password_hash, totp_secret, totp_enabled, recovery_codes, created_at FROM admins WHERE email = ?",
    )
    .get(normalized);

  if (!row) return null;
  const ok = await Bun.password.verify(password, row.password_hash);
  if (!ok) return null;

  return {
    id: row.id,
    email: row.email,
    name: row.name,
    totp_enabled: Boolean(row.totp_enabled),
    totp_secret: row.totp_secret || "",
    recovery_codes: JSON.parse(row.recovery_codes || "[]") as string[],
    created_at: row.created_at,
  };
}

/**
 * Changes an admin's password after checking the current one. Every other session of that
 * admin is revoked, so a stolen session cookie stops working; `keepSessionToken` stays valid.
 */
export async function changeAdminPassword(
  db: AppDb,
  adminId: string,
  currentPassword: string,
  newPassword: string,
  keepSessionToken: string,
): Promise<boolean> {
  const row = db
    .query<{ password_hash: string }, [string]>("SELECT password_hash FROM admins WHERE id = ?")
    .get(adminId);
  if (!row || !(await Bun.password.verify(currentPassword, row.password_hash))) {
    return false;
  }

  const hash = await Bun.password.hash(newPassword, { algorithm: "argon2id" });
  db.query("UPDATE admins SET password_hash = ? WHERE id = ?").run(hash, adminId);
  db.query("DELETE FROM sessions WHERE admin_id = ? AND token_hash != ?").run(adminId, sha256(keepSessionToken));
  return true;
}

export function setPendingTotpSecret(db: AppDb, adminId: string, secret: string): void {
  db.query("UPDATE admins SET totp_secret = ? WHERE id = ? AND totp_enabled = 0").run(secret, adminId);
}

export function getAdminTotpState(db: AppDb, adminId: string): { totp_secret: string; totp_enabled: boolean } | null {
  const row = db
    .query<{ totp_secret: string; totp_enabled: number }, [string]>(
      "SELECT totp_secret, totp_enabled FROM admins WHERE id = ?",
    )
    .get(adminId);
  if (!row) return null;
  return { totp_secret: row.totp_secret || "", totp_enabled: Boolean(row.totp_enabled) };
}

export function enableAdminTotp(db: AppDb, adminId: string, recoveryCodes: string[]): void {
  const hashed = recoveryCodes.map((c) => sha256(c.trim().toUpperCase()));
  db.query("UPDATE admins SET totp_enabled = 1, recovery_codes = ? WHERE id = ?").run(
    JSON.stringify(hashed),
    adminId,
  );
}

export function consumeRecoveryCode(db: AppDb, adminId: string, code: string): boolean {
  const row = db
    .query<{ recovery_codes: string }, [string]>("SELECT recovery_codes FROM admins WHERE id = ?")
    .get(adminId);
  if (!row) return false;
  const list = JSON.parse(row.recovery_codes || "[]") as string[];
  const targetHash = sha256(code.trim().toUpperCase());
  const idx = list.indexOf(targetHash);
  if (idx === -1) return false;
  list.splice(idx, 1);
  db.query("UPDATE admins SET recovery_codes = ? WHERE id = ?").run(JSON.stringify(list), adminId);
  return true;
}

export function createSession(db: AppDb, adminId: string, ttlDays = 14): string {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = sha256(token);
  const expiresAt = new Date(Date.now() + ttlDays * 86400 * 1000).toISOString();
  db.query("INSERT INTO sessions (token_hash, admin_id, expires_at) VALUES (?, ?, ?)").run(
    tokenHash,
    adminId,
    expiresAt,
  );
  return token;
}

export function getAdminBySession(db: AppDb, token: string | undefined): AdminUser | null {
  if (!token) return null;
  const tokenHash = sha256(token);
  const row = db
    .query<{ id: string; email: string; name: string; totp_enabled: number; created_at: string; expires_at: string }, [string]>(
      `SELECT a.id, a.email, a.name, a.totp_enabled, a.created_at, s.expires_at
       FROM sessions s
       JOIN admins a ON a.id = s.admin_id
       WHERE s.token_hash = ?`,
    )
    .get(tokenHash);

  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.query("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
    return null;
  }

  return {
    id: row.id,
    email: row.email,
    name: row.name,
    totp_enabled: Boolean(row.totp_enabled),
    created_at: row.created_at,
  };
}

export function revokeSession(db: AppDb, token: string | undefined): void {
  if (!token) return;
  db.query("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
}

export function findProjectByApiKey(db: AppDb, rawKey: string | undefined): ProjectRow | null {
  if (!rawKey) return null;
  return (
    db
      .query<ProjectRow, [string]>("SELECT * FROM projects WHERE api_key_hash = ?")
      .get(sha256(rawKey.trim())) ?? null
  );
}
