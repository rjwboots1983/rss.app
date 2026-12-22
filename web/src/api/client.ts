import type {
  EmbedCheckResult,
  Folder,
  HealthResponse,
  Item,
  LibrarySummary,
  OpmlImportResult,
  PaginatedItems,
  PreviewSourceResponse,
  RefreshResult,
  Source,
  SourceKind,
} from "./types.ts";

export class ApiClientError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "ApiClientError";
    this.code = code;
    this.status = status;
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });

  if (response.status === 204) {
    return undefined as T;
  }

  const contentType = response.headers.get("content-type") ?? "";
  const isJson = contentType.includes("application/json");

  if (!response.ok) {
    if (isJson) {
      const payload = (await response.json()) as { code?: string; message?: string };
      throw new ApiClientError(
        payload.code ?? "HTTP_ERROR",
        payload.message ?? `Request failed (${response.status})`,
        response.status,
      );
    }
    throw new ApiClientError("HTTP_ERROR", `Request failed (${response.status})`, response.status);
  }

  return (await response.json()) as T;
}

export const apiClient = {
  getHealth(): Promise<HealthResponse> {
    return requestJson<HealthResponse>("/api/v1/health");
  },

  listFolders(): Promise<{ folders: Folder[] }> {
    return requestJson<{ folders: Folder[] }>("/api/v1/folders");
  },

  createFolder(name: string): Promise<Folder> {
    return requestJson<Folder>("/api/v1/folders", {
      method: "POST",
      body: JSON.stringify({ name }),
    });
  },

  renameFolder(folderId: string, name: string): Promise<Folder> {
    return requestJson<Folder>(`/api/v1/folders/${encodeURIComponent(folderId)}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    });
  },

  deleteFolder(folderId: string): Promise<void> {
    return requestJson<void>(`/api/v1/folders/${encodeURIComponent(folderId)}`, {
      method: "DELETE",
    });
  },

  listSources(): Promise<{ sources: Source[]; summary: LibrarySummary }> {
    return requestJson<{ sources: Source[]; summary: LibrarySummary }>("/api/v1/sources");
  },

  previewSource(input: {
    url: string;
    cssSelector?: string | null;
    preferHtmlScrape?: boolean;
  }): Promise<PreviewSourceResponse> {
    return requestJson<PreviewSourceResponse>("/api/v1/sources/preview", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  createSource(input: {
    url: string;
    title?: string | null;
    folderId?: string | null;
    kind?: SourceKind | null;
    cssSelector?: string | null;
  }): Promise<{ source: Source; refresh: RefreshResult }> {
    return requestJson<{ source: Source; refresh: RefreshResult }>("/api/v1/sources", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updateSource(
    sourceId: string,
    patch: { title?: string; folderId?: string | null; cssSelector?: string | null },
  ): Promise<Source> {
    return requestJson<Source>(`/api/v1/sources/${encodeURIComponent(sourceId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  deleteSource(sourceId: string): Promise<void> {
    return requestJson<void>(`/api/v1/sources/${encodeURIComponent(sourceId)}`, {
      method: "DELETE",
    });
  },

  refreshSource(sourceId: string): Promise<RefreshResult> {
    return requestJson<RefreshResult>(`/api/v1/sources/${encodeURIComponent(sourceId)}/refresh`, {
      method: "POST",
    });
  },

  refreshAllSources(): Promise<{ results: RefreshResult[] }> {
    return requestJson<{ results: RefreshResult[] }>("/api/v1/sources/refresh-all", {
      method: "POST",
    });
  },

  listItems(params: {
    folderId?: string | null;
    sourceId?: string | null;
    unreadOnly?: boolean;
    starredOnly?: boolean;
    limit?: number;
    offset?: number;
  }): Promise<PaginatedItems> {
    const query = new URLSearchParams();
    if (params.folderId) query.set("folderId", params.folderId);
    if (params.sourceId) query.set("sourceId", params.sourceId);
    if (params.unreadOnly) query.set("unreadOnly", "true");
    if (params.starredOnly) query.set("starredOnly", "true");
    if (params.limit !== undefined) query.set("limit", String(params.limit));
    if (params.offset !== undefined) query.set("offset", String(params.offset));
    const qs = query.toString();
    return requestJson<PaginatedItems>(`/api/v1/items${qs ? `?${qs}` : ""}`);
  },

  updateItemState(itemId: string, patch: { isRead?: boolean; isStarred?: boolean }): Promise<Item> {
    return requestJson<Item>(`/api/v1/items/${encodeURIComponent(itemId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  extractItemFullText(itemId: string): Promise<Item> {
    return requestJson<Item>(`/api/v1/items/${encodeURIComponent(itemId)}/extract`, {
      method: "POST",
    });
  },

  checkItemEmbeddable(itemId: string): Promise<EmbedCheckResult> {
    return requestJson<EmbedCheckResult>(`/api/v1/items/${encodeURIComponent(itemId)}/embed-check`);
  },

  markAllRead(scope: {
    folderId?: string | null;
    sourceId?: string | null;
  }): Promise<{ updatedCount: number }> {
    return requestJson<{ updatedCount: number }>("/api/v1/items/mark-all-read", {
      method: "POST",
      body: JSON.stringify(scope),
    });
  },

  importOpml(xml: string, fetchAfterImport: boolean): Promise<OpmlImportResult> {
    return requestJson<OpmlImportResult>("/api/v1/opml/import", {
      method: "POST",
      body: JSON.stringify({ xml, fetchAfterImport }),
    });
  },
};
