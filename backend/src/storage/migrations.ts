export interface Migration {
  version: number;
  name: string;
  sql: string;
}

/**
 * Privacy invariant:
 * Schema contains ZERO end-user PII tables (no users, emails, profiles, sessions, or telemetry).
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "initial_schema",
    sql: `
      CREATE TABLE IF NOT EXISTS folders (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sources (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        url TEXT NOT NULL UNIQUE,
        site_url TEXT,
        kind TEXT NOT NULL CHECK (kind IN ('rss', 'atom', 'json_feed', 'html_scrape')),
        folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
        css_selector TEXT,
        etag TEXT,
        last_modified TEXT,
        health_status TEXT NOT NULL DEFAULT 'pending'
          CHECK (health_status IN ('pending', 'healthy', 'degraded', 'broken_selector', 'error')),
        consecutive_failures INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        last_fetched_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_sources_folder_id ON sources(folder_id);

      CREATE TABLE IF NOT EXISTS items (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
        guid TEXT NOT NULL,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        author TEXT,
        summary TEXT,
        content_html TEXT,
        full_content_html TEXT,
        is_read INTEGER NOT NULL DEFAULT 0 CHECK (is_read IN (0, 1)),
        is_starred INTEGER NOT NULL DEFAULT 0 CHECK (is_starred IN (0, 1)),
        published_at TEXT,
        fetched_at TEXT NOT NULL,
        UNIQUE(source_id, guid)
      );

      CREATE INDEX IF NOT EXISTS idx_items_source_read ON items(source_id, is_read);
      CREATE INDEX IF NOT EXISTS idx_items_starred ON items(is_starred);
      CREATE INDEX IF NOT EXISTS idx_items_published_at ON items(published_at DESC, fetched_at DESC);
    `,
  },
];
