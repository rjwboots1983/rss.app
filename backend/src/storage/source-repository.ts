import type { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { ConflictError, NotFoundError } from "../domain/errors.ts";
import type { LibrarySummary, Source, SourceHealthStatus, SourceKind } from "../domain/types.ts";
import { isUniqueConstraintError } from "./sqlite-helpers.ts";

interface SourceRow {
  id: string;
  title: string;
  url: string;
  site_url: string | null;
  kind: SourceKind;
  folder_id: string | null;
  css_selector: string | null;
  etag: string | null;
  last_modified: string | null;
  health_status: SourceHealthStatus;
  consecutive_failures: number;
  last_error: string | null;
  last_fetched_at: string | null;
  unread_count: number;
  created_at: string;
}

export interface CreateSourceInput {
  title: string;
  url: string;
  siteUrl: string | null;
  kind: SourceKind;
  folderId: string | null;
  cssSelector: string | null;
}

export interface UpdateSourceInput {
  title?: string;
  folderId?: string | null;
  cssSelector?: string | null;
}

export interface UpdateSourceFetchMetaInput {
  etag?: string | null;
  lastModified?: string | null;
  healthStatus: SourceHealthStatus;
  consecutiveFailures: number;
  lastError: string | null;
  lastFetchedAt: string;
  siteUrl?: string | null;
}

const SOURCE_SELECT_FROM = `
  SELECT
    s.*,
    COALESCE(SUM(CASE WHEN i.is_read = 0 THEN 1 ELSE 0 END), 0) AS unread_count
  FROM sources s
  LEFT JOIN items i ON i.source_id = s.id
`;

function mapSource(row: SourceRow): Source {
  return {
    id: row.id,
    title: row.title,
    url: row.url,
    siteUrl: row.site_url,
    kind: row.kind,
    folderId: row.folder_id,
    cssSelector: row.css_selector,
    etag: row.etag,
    lastModified: row.last_modified,
    healthStatus: row.health_status,
    consecutiveFailures: row.consecutive_failures,
    lastError: row.last_error,
    lastFetchedAt: row.last_fetched_at,
    unreadCount: row.unread_count,
    createdAt: row.created_at,
  };
}

export class SourceRepository {
  constructor(private readonly db: Database) {}

  list(): Source[] {
    const rows = this.db
      .query<SourceRow, []>(
        `
        ${SOURCE_SELECT_FROM}
        GROUP BY s.id
        ORDER BY LOWER(s.title) ASC
      `,
      )
      .all();
    return rows.map(mapSource);
  }

  findById(id: string): Source | null {
    const row = this.db
      .query<SourceRow, [string]>(
        `
        ${SOURCE_SELECT_FROM}
        WHERE s.id = ?1
        GROUP BY s.id
      `,
      )
      .get(id);
    return row ? mapSource(row) : null;
  }

  findByUrl(url: string): Source | null {
    const row = this.db
      .query<SourceRow, [string]>(
        `
        ${SOURCE_SELECT_FROM}
        WHERE s.url = ?1
        GROUP BY s.id
      `,
      )
      .get(url);
    return row ? mapSource(row) : null;
  }

  create(input: CreateSourceInput): Source {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    try {
      this.db
        .query(
          `
          INSERT INTO sources (
            id, title, url, site_url, kind, folder_id, css_selector, health_status, created_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'pending', ?8)
        `,
        )
        .run(
          id,
          input.title.trim(),
          input.url,
          input.siteUrl,
          input.kind,
          input.folderId,
          input.cssSelector,
          createdAt,
        );
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ConflictError(`Source '${input.url}' is already subscribed`);
      }
      throw err;
    }

    const created = this.findById(id);
    if (!created) {
      throw new NotFoundError("Source", id);
    }
    return created;
  }

  update(id: string, patch: UpdateSourceInput): Source {
    const existing = this.db
      .query<{ title: string; folder_id: string | null; css_selector: string | null }, [string]>(
        "SELECT title, folder_id, css_selector FROM sources WHERE id = ?1",
      )
      .get(id);
    if (!existing) {
      throw new NotFoundError("Source", id);
    }

    const title = patch.title !== undefined ? patch.title.trim() : existing.title;
    const folderId = patch.folderId !== undefined ? patch.folderId : existing.folder_id;
    const cssSelector = patch.cssSelector !== undefined ? patch.cssSelector : existing.css_selector;

    this.db
      .query("UPDATE sources SET title = ?1, folder_id = ?2, css_selector = ?3 WHERE id = ?4")
      .run(title, folderId, cssSelector, id);

    const updated = this.findById(id);
    if (!updated) {
      throw new NotFoundError("Source", id);
    }
    return updated;
  }

  updateFetchMeta(id: string, meta: UpdateSourceFetchMetaInput): void {
    const existing = this.db
      .query<
        { etag: string | null; last_modified: string | null; site_url: string | null },
        [string]
      >("SELECT etag, last_modified, site_url FROM sources WHERE id = ?1")
      .get(id);
    if (!existing) {
      throw new NotFoundError("Source", id);
    }

    this.db
      .query(
        `
        UPDATE sources
        SET
          etag = ?1,
          last_modified = ?2,
          health_status = ?3,
          consecutive_failures = ?4,
          last_error = ?5,
          last_fetched_at = ?6,
          site_url = ?7
        WHERE id = ?8
      `,
      )
      .run(
        meta.etag !== undefined ? meta.etag : existing.etag,
        meta.lastModified !== undefined ? meta.lastModified : existing.last_modified,
        meta.healthStatus,
        meta.consecutiveFailures,
        meta.lastError,
        meta.lastFetchedAt,
        meta.siteUrl !== undefined ? meta.siteUrl : existing.site_url,
        id,
      );
  }

  delete(id: string): void {
    const result = this.db.query("DELETE FROM sources WHERE id = ?1").run(id);
    if (result.changes === 0) {
      throw new NotFoundError("Source", id);
    }
  }

  getLibrarySummary(): LibrarySummary {
    const itemStats = this.db
      .query<{ total_items: number; unread_items: number; starred_items: number }, []>(
        `
        SELECT
          COUNT(*) AS total_items,
          COALESCE(SUM(CASE WHEN is_read = 0 THEN 1 ELSE 0 END), 0) AS unread_items,
          COALESCE(SUM(CASE WHEN is_starred = 1 THEN 1 ELSE 0 END), 0) AS starred_items
        FROM items
      `,
      )
      .get();

    const sourceStats = this.db
      .query<{ source_count: number }, []>("SELECT COUNT(*) AS source_count FROM sources")
      .get();

    return {
      totalItems: itemStats?.total_items ?? 0,
      unreadItems: itemStats?.unread_items ?? 0,
      starredItems: itemStats?.starred_items ?? 0,
      sourceCount: sourceStats?.source_count ?? 0,
    };
  }
}
