import type { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { ConflictError, NotFoundError } from "../domain/errors.ts";
import type { Folder } from "../domain/types.ts";
import { isUniqueConstraintError } from "./sqlite-helpers.ts";

interface FolderRow {
  id: string;
  name: string;
  unread_count: number;
  source_count: number;
  created_at: string;
}

const FOLDER_SELECT_FROM = `
  SELECT
    f.id,
    f.name,
    f.created_at,
    COUNT(DISTINCT s.id) AS source_count,
    COALESCE(SUM(CASE WHEN i.is_read = 0 THEN 1 ELSE 0 END), 0) AS unread_count
  FROM folders f
  LEFT JOIN sources s ON s.folder_id = f.id
  LEFT JOIN items i ON i.source_id = s.id
`;

function mapFolder(row: FolderRow): Folder {
  return {
    id: row.id,
    name: row.name,
    unreadCount: row.unread_count,
    sourceCount: row.source_count,
    createdAt: row.created_at,
  };
}

export class FolderRepository {
  constructor(private readonly db: Database) {}

  list(): Folder[] {
    const rows = this.db
      .query<FolderRow, []>(
        `
        ${FOLDER_SELECT_FROM}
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
        ${FOLDER_SELECT_FROM}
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
        ${FOLDER_SELECT_FROM}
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
