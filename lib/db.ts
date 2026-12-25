import { mkdirSync } from "node:fs";
import path from "node:path";

import { Database } from "bun:sqlite";

let db: Database | null = null;

function dbPath(): string {
  const raw = process.env.POLIS_DB_PATH?.trim();
  if (raw) return path.resolve(raw);
  return path.join(process.cwd(), "polis.sqlite");
}

const ADDED_CONFIG_COLUMNS = [
  ["catalogs_json", "TEXT NOT NULL DEFAULT '[]'"],
  ["tmdb_integrator_secret", "TEXT"],
  ["mdblist_integrator_key", "TEXT"],
  ["fanart_integrator_key", "TEXT"],
  ["tvdb_integrator_key", "TEXT"],
  ["label", "TEXT"],
  ["password_hash", "TEXT"],
  ["custom_badges_json", "TEXT NOT NULL DEFAULT '[]'"],
] as const;

export function ensureConfigColumns(database: Database): void {
  const existing = new Set(
    database
      .query<{ name: string }, []>("PRAGMA table_info(user_configs)")
      .all()
      .map((column) => column.name),
  );
  for (const [name, type] of ADDED_CONFIG_COLUMNS) {
    if (!existing.has(name)) database.run(`ALTER TABLE user_configs ADD COLUMN ${name} ${type}`);
  }
}

export function getPolisDb(): Database {
  if (db) return db;

  const file = dbPath();
  mkdirSync(path.dirname(file), { recursive: true });
  db = new Database(file, { create: true });
  db.run("PRAGMA journal_mode = WAL");

  db.run(`
    CREATE TABLE IF NOT EXISTS user_configs (
      id TEXT PRIMARY KEY NOT NULL,
      poster_query TEXT NOT NULL,
      manifest_kind TEXT NOT NULL DEFAULT 'meta',
      catalogs_json TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `);

  ensureConfigColumns(db);

  db.run(`
    CREATE TABLE IF NOT EXISTS listed_cast_photos (
      file TEXT PRIMARY KEY NOT NULL,
      listed_at INTEGER NOT NULL
    )
  `);

  return db;
}
