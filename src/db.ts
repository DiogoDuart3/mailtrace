import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type AppDb = Database;

export function createDatabase(path: string): AppDb {
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true });
  }

  const db = new Database(path, { create: true });
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");

  migrate(db);
  return db;
}

function migrate(db: AppDb): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS admins (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL,
      totp_secret TEXT NOT NULL DEFAULT '',
      totp_enabled INTEGER NOT NULL DEFAULT 0,
      recovery_codes TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      admin_id TEXT NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      api_key_prefix TEXT NOT NULL,
      api_key_hash TEXT NOT NULL UNIQUE,
      track_opens INTEGER NOT NULL DEFAULT 1,
      track_clicks INTEGER NOT NULL DEFAULT 1,
      default_from TEXT NOT NULL DEFAULT '',
      webhook_url TEXT NOT NULL DEFAULT '',
      webhook_secret TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      tracking_token TEXT NOT NULL UNIQUE,
      external_id TEXT NOT NULL DEFAULT '',
      from_email TEXT NOT NULL,
      to_email TEXT NOT NULL,
      subject TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'queued',
      source TEXT NOT NULL DEFAULT 'api',
      tags TEXT NOT NULL DEFAULT '[]',
      metadata TEXT NOT NULL DEFAULT '{}',
      error_message TEXT NOT NULL DEFAULT '',
      open_count INTEGER NOT NULL DEFAULT 0,
      unique_open_count INTEGER NOT NULL DEFAULT 0,
      click_count INTEGER NOT NULL DEFAULT 0,
      sent_at TEXT,
      delivered_at TEXT,
      first_opened_at TEXT,
      last_opened_at TEXT,
      first_clicked_at TEXT,
      bounced_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tracking_links (
      token TEXT PRIMARY KEY,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      original_url TEXT NOT NULL,
      click_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tracking_events (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      url TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      ip_hash TEXT NOT NULL DEFAULT '',
      device_type TEXT NOT NULL DEFAULT '',
      is_bot INTEGER NOT NULL DEFAULT 0,
      is_proxy INTEGER NOT NULL DEFAULT 0,
      proxy_name TEXT NOT NULL DEFAULT '',
      raw_payload TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_messages_project_created ON messages(project_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_messages_to_email ON messages(to_email);
    CREATE INDEX IF NOT EXISTS idx_messages_external_id ON messages(external_id);
    CREATE INDEX IF NOT EXISTS idx_messages_status ON messages(status);
    CREATE INDEX IF NOT EXISTS idx_events_message_created ON tracking_events(message_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_events_project_type ON tracking_events(project_id, type, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_links_message ON tracking_links(message_id);
  `);

  // Safe additive migrations for existing SQLite databases
  const adminCols = db
    .query<{ name: string }, []>("PRAGMA table_info(admins)")
    .all()
    .map((c) => c.name);
  if (!adminCols.includes("totp_secret")) {
    db.exec("ALTER TABLE admins ADD COLUMN totp_secret TEXT NOT NULL DEFAULT ''");
  }
  if (!adminCols.includes("totp_enabled")) {
    db.exec("ALTER TABLE admins ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0");
  }
  if (!adminCols.includes("recovery_codes")) {
    db.exec("ALTER TABLE admins ADD COLUMN recovery_codes TEXT NOT NULL DEFAULT '[]'");
  }
}
