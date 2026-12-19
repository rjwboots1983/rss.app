import type { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { ConflictError, NotFoundError } from "../domain/errors.ts";
import type {
  Folder,
  Item,
  LibrarySummary,
  Source,
  SourceHealthStatus,
  SourceKind,
} from "../domain/types.ts";

interface FolderRow {
  id: string;
  name: string;
  unread_count: number;
  source_count: number;
  created_at: string;
}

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

interface ItemRow {
  id: string;
  source_id: string;
  source_title: string;
  folder_id: string | null;
  guid: string;
  title: string;
  url: string;
  author: string | null;
  summary: string | null;
  content_html: string | null;
  full_content_html: string | null;
  is_read: number;
  is_starred: number;
  published_at: string | null;
  fetched_at: string;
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

export interface UpsertItemInput {
  sourceId: string;
  guid: string;
  title: string;
  url: string;
  author: string | null;
  summary: string | null;
  contentHtml: string | null;
  publishedAt: string | null;
}

export interface ListItemsQuery {
  folderId?: string;
  sourceId?: string;
  unreadOnly?: boolean;
  starredOnly?: boolean;
  limit: number;
  offset: number;
}

export interface PaginatedItems {
  items: Item[];
  total: number;
  hasMore: boolean;
}

function mapFolder(row: FolderRow): Folder {
  return {
    id: row.id,
    name: row.name,
    unreadCount: row.unread_count,
    sourceCount: row.source_count,
    createdAt: row.created_at,
  };
}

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

function mapItem(row: ItemRow): Item {
  return {
    id: row.id,
    sourceId: row.source_id,
    sourceTitle: row.source_title,
    folderId: row.folder_id,
    guid: row.guid,
    title: row.title,
    url: row.url,
    author: row.author,
    summary: row.summary,
    contentHtml: row.content_html,
    fullContentHtml: row.full_content_html,
    hasFullContent: Boolean(row.full_content_html),
    isRead: row.is_read === 1,
    isStarred: row.is_starred === 1,
    publishedAt: row.published_at,
    fetchedAt: row.fetched_at,
  };
}

function isUniqueConstraintError(err: unknown): boolean {
  return err instanceof Error && err.message.toLowerCase().includes("unique constraint failed");
}

export class FolderRepository {
  constructor(private readonly db: Database) {}

  list(): Folder[] {
    const rows = this.db
      .query<FolderRow, []>(
        `
        SELECT
          f.id,
          f.name,
          f.created_at,
          COUNT(DISTINCT s.id) AS source_count,
          COALESCE(SUM(CASE WHEN i.is_read = 0 THEN 1 ELSE 0 END), 0) AS unread_count
        FROM folders f
        LEFT JOIN sources s ON s.folder_id = f.id
        LEFT JOIN items i ON i.source_id = s.id
        GROUP BY f.id
        ORDER BY LOWER(f.name) ASC
      `,
      )
      .all();
    return rows.map(mapFolder);
  }

  findById(id: string): Folder | null {
    const row = this.db
      .query<FolderRow, [string]>(
        `
        SELECT
          f.id,
          f.name,
          f.created_at,
          COUNT(DISTINCT s.id) AS source_count,
          COALESCE(SUM(CASE WHEN i.is_read = 0 THEN 1 ELSE 0 END), 0) AS unread_count
        FROM folders f
        LEFT JOIN sources s ON s.folder_id = f.id
        LEFT JOIN items i ON i.source_id = s.id
        WHERE f.id = ?1
        GROUP BY f.id
      `,
      )
      .get(id);
    return row ? mapFolder(row) : null;
  }

  findByName(name: string): Folder | null {
    const row = this.db
      .query<FolderRow, [string]>(
        `
        SELECT
          f.id,
          f.name,
          f.created_at,
          COUNT(DISTINCT s.id) AS source_count,
          COALESCE(SUM(CASE WHEN i.is_read = 0 THEN 1 ELSE 0 END), 0) AS unread_count
        FROM folders f
        LEFT JOIN sources s ON s.folder_id = f.id
        LEFT JOIN items i ON i.source_id = s.id
        WHERE f.name = ?1 COLLATE NOCASE
        GROUP BY f.id
      `,
      )
      .get(name.trim());
    return row ? mapFolder(row) : null;
  }

  create(name: string): Folder {
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    const trimmed = name.trim();
    try {
      this.db
        .query("INSERT INTO folders (id, name, created_at) VALUES (?1, ?2, ?3)")
        .run(id, trimmed, createdAt);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ConflictError(`Folder '${trimmed}' already exists`);
      }
      throw err;
    }
    return {
      id,
      name: trimmed,
      unreadCount: 0,
      sourceCount: 0,
      createdAt,
    };
  }

  update(id: string, name: string): Folder {
    const trimmed = name.trim();
    try {
      const result = this.db.query("UPDATE folders SET name = ?1 WHERE id = ?2").run(trimmed, id);
      if (result.changes === 0) {
        throw new NotFoundError("Folder", id);
      }
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new ConflictError(`Folder '${trimmed}' already exists`);
      }
      throw err;
    }
    const updated = this.findById(id);
    if (!updated) {
      throw new NotFoundError("Folder", id);
    }
    return updated;
  }

  delete(id: string): void {
    const result = this.db.query("DELETE FROM folders WHERE id = ?1").run(id);
    if (result.changes === 0) {
      throw new NotFoundError("Folder", id);
    }
  }
}

export class SourceRepository {
  constructor(private readonly db: Database) {}

  list(): Source[] {
    const rows = this.db
      .query<SourceRow, []>(
        `
        SELECT
          s.*,
          COALESCE(SUM(CASE WHEN i.is_read = 0 THEN 1 ELSE 0 END), 0) AS unread_count
        FROM sources s
        LEFT JOIN items i ON i.source_id = s.id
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
        SELECT
          s.*,
          COALESCE(SUM(CASE WHEN i.is_read = 0 THEN 1 ELSE 0 END), 0) AS unread_count
        FROM sources s
        LEFT JOIN items i ON i.source_id = s.id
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
        SELECT
          s.*,
          COALESCE(SUM(CASE WHEN i.is_read = 0 THEN 1 ELSE 0 END), 0) AS unread_count
        FROM sources s
        LEFT JOIN items i ON i.source_id = s.id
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
    const existing = this.findById(id);
    if (!existing) {
      throw new NotFoundError("Source", id);
    }

    const title = patch.title !== undefined ? patch.title.trim() : existing.title;
    const folderId = patch.folderId !== undefined ? patch.folderId : existing.folderId;
    const cssSelector = patch.cssSelector !== undefined ? patch.cssSelector : existing.cssSelector;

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
    const existing = this.findById(id);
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
        meta.lastModified !== undefined ? meta.lastModified : existing.lastModified,
        meta.healthStatus,
        meta.consecutiveFailures,
        meta.lastError,
        meta.lastFetchedAt,
        meta.siteUrl !== undefined ? meta.siteUrl : existing.siteUrl,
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

export class ItemRepository {
  constructor(private readonly db: Database) {}

  list(query: ListItemsQuery): PaginatedItems {
    const clauses: string[] = [];
    const params: (string | number)[] = [];

    if (query.folderId) {
      clauses.push("s.folder_id = ?");
      params.push(query.folderId);
    }
    if (query.sourceId) {
      clauses.push("i.source_id = ?");
      params.push(query.sourceId);
    }
    if (query.unreadOnly) {
      clauses.push("i.is_read = 0");
    }
    if (query.starredOnly) {
      clauses.push("i.is_starred = 1");
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

    const countRow = this.db
      .query<{ total: number }, (string | number)[]>(
        `
        SELECT COUNT(*) AS total
        FROM items i
        INNER JOIN sources s ON s.id = i.source_id
        ${whereSql}
      `,
      )
      .get(...params);
    const total = countRow?.total ?? 0;

    const rows = this.db
      .query<ItemRow, (string | number)[]>(
        `
        SELECT
          i.*,
          s.title AS source_title,
          s.folder_id AS folder_id
        FROM items i
        INNER JOIN sources s ON s.id = i.source_id
        ${whereSql}
        ORDER BY COALESCE(i.published_at, i.fetched_at) DESC, i.fetched_at DESC
        LIMIT ? OFFSET ?
      `,
      )
      .all(...params, query.limit, query.offset);

    const items = rows.map(mapItem);
    return {
      items,
      total,
      hasMore: query.offset + items.length < total,
    };
  }

  findById(id: string): Item | null {
    const row = this.db
      .query<ItemRow, [string]>(
        `
        SELECT
          i.*,
          s.title AS source_title,
          s.folder_id AS folder_id
        FROM items i
        INNER JOIN sources s ON s.id = i.source_id
        WHERE i.id = ?1
      `,
      )
      .get(id);
    return row ? mapItem(row) : null;
  }

  upsertMany(entries: readonly UpsertItemInput[]): { newItems: number; updatedItems: number } {
    let newItems = 0;
    let updatedItems = 0;
    const now = new Date().toISOString();

    const findExisting = this.db.query<
      { id: string; title: string; summary: string | null },
      [string, string]
    >("SELECT id, title, summary FROM items WHERE source_id = ?1 AND guid = ?2");
    const insertStmt = this.db.query(
      `
      INSERT INTO items (
        id, source_id, guid, title, url, author, summary, content_html, published_at, fetched_at
      ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
    `,
    );
    const updateStmt = this.db.query(
      `
      UPDATE items
      SET
        title = ?1,
        url = ?2,
        author = COALESCE(?3, author),
        summary = COALESCE(?4, summary),
        content_html = COALESCE(?5, content_html),
        published_at = COALESCE(?6, published_at)
      WHERE id = ?7
    `,
    );

    const tx = this.db.transaction(() => {
      for (const entry of entries) {
        const existing = findExisting.get(entry.sourceId, entry.guid);
        if (!existing) {
          insertStmt.run(
            randomUUID(),
            entry.sourceId,
            entry.guid,
            entry.title,
            entry.url,
            entry.author,
            entry.summary,
            entry.contentHtml,
            entry.publishedAt,
            now,
          );
          newItems += 1;
        } else if (
          existing.title !== entry.title ||
          (entry.summary && existing.summary !== entry.summary)
        ) {
          updateStmt.run(
            entry.title,
            entry.url,
            entry.author,
            entry.summary,
            entry.contentHtml,
            entry.publishedAt,
            existing.id,
          );
          updatedItems += 1;
        }
      }
    });
    tx();

    return { newItems, updatedItems };
  }

  updateState(id: string, patch: { isRead?: boolean; isStarred?: boolean }): Item {
    const existing = this.findById(id);
    if (!existing) {
      throw new NotFoundError("Item", id);
    }

    const isRead = patch.isRead !== undefined ? (patch.isRead ? 1 : 0) : existing.isRead ? 1 : 0;
    const isStarred =
      patch.isStarred !== undefined ? (patch.isStarred ? 1 : 0) : existing.isStarred ? 1 : 0;

    this.db
      .query("UPDATE items SET is_read = ?1, is_starred = ?2 WHERE id = ?3")
      .run(isRead, isStarred, id);

    const updated = this.findById(id);
    if (!updated) {
      throw new NotFoundError("Item", id);
    }
    return updated;
  }

  saveFullContent(id: string, fullContentHtml: string): Item {
    const result = this.db
      .query("UPDATE items SET full_content_html = ?1 WHERE id = ?2")
      .run(fullContentHtml, id);
    if (result.changes === 0) {
      throw new NotFoundError("Item", id);
    }
    const updated = this.findById(id);
    if (!updated) {
      throw new NotFoundError("Item", id);
    }
    return updated;
  }

  markAllRead(scope: { folderId?: string | null; sourceId?: string | null }): number {
    if (scope.sourceId) {
      const res = this.db
        .query("UPDATE items SET is_read = 1 WHERE source_id = ?1 AND is_read = 0")
        .run(scope.sourceId);
      return res.changes;
    }

    if (scope.folderId) {
      const res = this.db
        .query(
          `
          UPDATE items
          SET is_read = 1
          WHERE is_read = 0
            AND source_id IN (SELECT id FROM sources WHERE folder_id = ?1)
        `,
        )
        .run(scope.folderId);
      return res.changes;
    }

    const res = this.db.query("UPDATE items SET is_read = 1 WHERE is_read = 0").run();
    return res.changes;
  }
}
