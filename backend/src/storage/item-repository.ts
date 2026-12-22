import type { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { NotFoundError } from "../domain/errors.ts";
import type { Item } from "../domain/types.ts";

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

const ITEM_SELECT_FROM = `
  SELECT
    i.*,
    s.title AS source_title,
    s.folder_id AS folder_id
  FROM items i
  INNER JOIN sources s ON s.id = i.source_id
`;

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
        ${ITEM_SELECT_FROM}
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
        ${ITEM_SELECT_FROM}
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
    const existing = this.db
      .query<{ is_read: number; is_starred: number }, [string]>(
        "SELECT is_read, is_starred FROM items WHERE id = ?1",
      )
      .get(id);
    if (!existing) {
      throw new NotFoundError("Item", id);
    }

    const isRead = patch.isRead !== undefined ? (patch.isRead ? 1 : 0) : existing.is_read;
    const isStarred =
      patch.isStarred !== undefined ? (patch.isStarred ? 1 : 0) : existing.is_starred;

    this.db
      .query("UPDATE items SET is_read = ?1, is_starred = ?2 WHERE id = ?3")
      .run(isRead, isStarred, id);

    const updated = this.findById(id);
    if (!updated) {
      throw new NotFoundError("Item", id);
    }
    return updated;
  }

  saveFullContent(id: string, fullContentHtml: string, author?: string | null): Item {
    const result = this.db
      .query("UPDATE items SET full_content_html = ?1, author = COALESCE(author, ?2) WHERE id = ?3")
      .run(fullContentHtml, author ?? null, id);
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
