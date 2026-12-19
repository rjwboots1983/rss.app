import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Download,
  ExternalLink,
  Folder as FolderIcon,
  FolderPlus,
  Globe,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import { apiClient } from "../api/client.ts";
import type { Folder, Source } from "../api/types.ts";

interface ManageSubscriptionsViewProps {
  folders: Folder[];
  sources: Source[];
  isRefreshing: boolean;
  onClose: () => void;
  onOpenAddSource: () => void;
  onOpenOpml: () => void;
  onSelectSource: (sourceId: string) => void;
  onUpdateSource: (
    sourceId: string,
    patch: { title?: string; folderId?: string | null; cssSelector?: string | null },
  ) => Promise<void>;
  onRefreshSource: (sourceId: string) => Promise<void>;
  onRefreshAll: () => Promise<void>;
  onDeleteSource: (sourceId: string) => Promise<void>;
  onCreateFolder: (name: string) => Promise<void>;
  onRenameFolder: (folderId: string, name: string) => Promise<void>;
  onDeleteFolder: (folderId: string) => Promise<void>;
}

type ManagerTab = "subscriptions" | "folders";
type SourceFilterMode = "all" | "issues" | "html_scrape";

function isUnhealthy(source: Source): boolean {
  return (
    source.healthStatus === "degraded" ||
    source.healthStatus === "broken_selector" ||
    source.healthStatus === "error"
  );
}

function formatHealthLabel(status: Source["healthStatus"]): string {
  switch (status) {
    case "healthy":
      return "Healthy";
    case "degraded":
      return "Degraded";
    case "broken_selector":
      return "Broken selector";
    case "error":
      return "Error";
    case "pending":
      return "Pending";
  }
}

function formatLastFetched(iso: string | null): string {
  if (!iso) return "Never fetched";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Never fetched";
  return d.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

interface SubscriptionCardProps {
  source: Source;
  folders: Folder[];
  onSelectSource: (sourceId: string) => void;
  onUpdateSource: ManageSubscriptionsViewProps["onUpdateSource"];
  onRefreshSource: ManageSubscriptionsViewProps["onRefreshSource"];
  onDeleteSource: ManageSubscriptionsViewProps["onDeleteSource"];
}

function SubscriptionCard({
  source,
  folders,
  onSelectSource,
  onUpdateSource,
  onRefreshSource,
  onDeleteSource,
}: SubscriptionCardProps) {
  const [title, setTitle] = useState(source.title);
  const [folderId, setFolderId] = useState<string>(source.folderId ?? "");
  const [cssSelector, setCssSelector] = useState(source.cssSelector ?? "");
  const [isSaving, setIsSaving] = useState(false);
  const [isRefreshingSingle, setIsRefreshingSingle] = useState(false);
  const [isTestingSelector, setIsTestingSelector] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const normalizedFolderId = folderId || null;
  const normalizedSelector = source.kind === "html_scrape" ? cssSelector.trim() || null : null;
  const isDirty =
    title.trim() !== source.title ||
    normalizedFolderId !== source.folderId ||
    (source.kind === "html_scrape" && normalizedSelector !== (source.cssSelector ?? null));

  const handleSave = async () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setFeedback({ kind: "error", text: "Title cannot be empty." });
      return;
    }
    setFeedback(null);
    setIsSaving(true);
    try {
      await onUpdateSource(source.id, {
        title: trimmedTitle,
        folderId: normalizedFolderId,
        ...(source.kind === "html_scrape" ? { cssSelector: normalizedSelector } : {}),
      });
      setFeedback({ kind: "ok", text: "Saved changes." });
    } catch (err) {
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Failed to save subscription",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleRefresh = async () => {
    setFeedback(null);
    setIsRefreshingSingle(true);
    try {
      await onRefreshSource(source.id);
      setFeedback({ kind: "ok", text: "Refreshed." });
    } catch (err) {
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Refresh failed",
      });
    } finally {
      setIsRefreshingSingle(false);
    }
  };

  const handleTestSelector = async () => {
    setFeedback(null);
    setIsTestingSelector(true);
    try {
      const result = await apiClient.previewSource({
        url: source.url,
        cssSelector: cssSelector.trim() || null,
        preferHtmlScrape: true,
      });
      setFeedback({
        kind: result.previewItems.length > 0 ? "ok" : "error",
        text:
          result.previewItems.length > 0
            ? `Selector matched ${result.previewItems.length} article(s).`
            : "Selector matched 0 articles on the page.",
      });
    } catch (err) {
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Selector test failed",
      });
    } finally {
      setIsTestingSelector(false);
    }
  };

  return (
    <div className="manage-card">
      <div className="manage-card-top">
        <div className="manage-card-badges">
          <span className={`health-pill health-pill-${source.healthStatus}`}>
            <span className={`health-dot health-${source.healthStatus}`} />
            {formatHealthLabel(source.healthStatus)}
          </span>
          <span className="kind-chip">{source.kind.replace("_", " ")}</span>
          <button
            type="button"
            className="btn-secondary"
            style={{ padding: "2px 8px", fontSize: 11.5 }}
            onClick={() => onSelectSource(source.id)}
          >
            {source.unreadCount} unread · Open
          </button>
        </div>

        <span className="manage-meta-text">
          Last checked: {formatLastFetched(source.lastFetchedAt)}
        </span>
      </div>

      <div className="manage-card-fields">
        <div className="field" style={{ flex: 2 }}>
          <label htmlFor={`src-title-${source.id}`}>Title</label>
          <input
            id={`src-title-${source.id}`}
            type="text"
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div className="field" style={{ flex: 1 }}>
          <label htmlFor={`src-folder-${source.id}`}>Folder</label>
          <select
            id={`src-folder-${source.id}`}
            value={folderId}
            onChange={(e) => setFolderId(e.target.value)}
          >
            <option value="">Uncategorized</option>
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="manage-url-row">
        <a href={source.url} target="_blank" rel="noopener noreferrer nofollow">
          {source.url}
          <ExternalLink size={12} />
        </a>
      </div>

      {source.kind === "html_scrape" && (
        <div className="field">
          <label htmlFor={`src-selector-${source.id}`}>
            Non-RSS CSS Selector (blank = automatic heuristics)
          </label>
          <div className="input-row">
            <input
              id={`src-selector-${source.id}`}
              type="text"
              placeholder="e.g. main article h2 a"
              value={cssSelector}
              onChange={(e) => setCssSelector(e.target.value)}
            />
            <button
              type="button"
              className="btn-secondary"
              disabled={isTestingSelector}
              onClick={() => void handleTestSelector()}
            >
              <Globe size={13} />
              {isTestingSelector ? "Testing..." : "Test selector"}
            </button>
          </div>
        </div>
      )}

      {source.lastError && (
        <div className="manage-inline-alert error">
          <AlertTriangle size={14} />
          <span>
            {source.lastError}
            {source.consecutiveFailures > 1 ? ` (${source.consecutiveFailures} failures)` : ""}
          </span>
        </div>
      )}

      {feedback && (
        <div className={`manage-inline-alert ${feedback.kind}`}>
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="manage-card-actions">
        <div className="reader-toolbar-group">
          <button
            type="button"
            className="btn-primary"
            disabled={!isDirty || isSaving}
            onClick={() => void handleSave()}
          >
            <Save size={13} />
            {isSaving ? "Saving..." : "Save"}
          </button>

          <button
            type="button"
            className="btn-secondary"
            disabled={isRefreshingSingle}
            onClick={() => void handleRefresh()}
          >
            <RefreshCw size={13} />
            {isRefreshingSingle ? "Refreshing..." : "Refresh"}
          </button>
        </div>

        <div>
          {confirmDelete ? (
            <div className="reader-toolbar-group">
              <button
                type="button"
                className="btn-danger"
                onClick={() => void onDeleteSource(source.id)}
              >
                Confirm unsubscribe
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setConfirmDelete(false)}
              >
                Cancel
              </button>
            </div>
          ) : (
            <button type="button" className="btn-secondary" onClick={() => setConfirmDelete(true)}>
              <Trash2 size={13} />
              Unsubscribe
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

interface FolderManageRowProps {
  folder: Folder;
  onRenameFolder: (folderId: string, name: string) => Promise<void>;
  onDeleteFolder: (folderId: string) => Promise<void>;
}

function FolderManageRow({ folder, onRenameFolder, onDeleteFolder }: FolderManageRowProps) {
  const [name, setName] = useState(folder.name);
  const [isSaving, setIsSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isDirty = name.trim() !== "" && name.trim() !== folder.name;

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isDirty) return;
    setError(null);
    setIsSaving(true);
    try {
      await onRenameFolder(folder.id, name.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to rename folder");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="manage-card">
      <form className="manage-folder-row" onSubmit={(e) => void handleRename(e)}>
        <FolderIcon size={16} color="var(--text-secondary)" />
        <input
          type="text"
          value={name}
          maxLength={80}
          aria-label={`Folder name for ${folder.name}`}
          onChange={(e) => setName(e.target.value)}
        />
        <span className="manage-meta-text">
          {folder.sourceCount} source{folder.sourceCount === 1 ? "" : "s"} · {folder.unreadCount}{" "}
          unread
        </span>
        <button type="submit" className="btn-primary" disabled={!isDirty || isSaving}>
          <Check size={13} />
          Rename
        </button>

        {confirmDelete ? (
          <div className="reader-toolbar-group">
            <button
              type="button"
              className="btn-danger"
              onClick={() => void onDeleteFolder(folder.id)}
            >
              Delete folder
            </button>
            <button type="button" className="btn-secondary" onClick={() => setConfirmDelete(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="btn-secondary"
            title="Delete folder (subscriptions remain uncategorized)"
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2 size={13} />
            Delete
          </button>
        )}
      </form>
      {error && <div className="manage-inline-alert error">{error}</div>}
    </div>
  );
}

export function ManageSubscriptionsView({
  folders,
  sources,
  isRefreshing,
  onClose,
  onOpenAddSource,
  onOpenOpml,
  onSelectSource,
  onUpdateSource,
  onRefreshSource,
  onRefreshAll,
  onDeleteSource,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
}: ManageSubscriptionsViewProps) {
  const [activeTab, setActiveTab] = useState<ManagerTab>("subscriptions");
  const [searchQuery, setSearchQuery] = useState("");
  const [folderFilter, setFolderFilter] = useState<string>("all");
  const [filterMode, setFilterMode] = useState<SourceFilterMode>("all");
  const [newFolderName, setNewFolderName] = useState("");
  const [folderError, setFolderError] = useState<string | null>(null);

  const issueCount = useMemo(() => sources.filter(isUnhealthy).length, [sources]);

  const filteredSources = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sources.filter((source) => {
      if (filterMode === "issues" && !isUnhealthy(source)) {
        return false;
      }
      if (filterMode === "html_scrape" && source.kind !== "html_scrape") {
        return false;
      }
      if (folderFilter === "uncategorized" && source.folderId !== null) {
        return false;
      }
      if (
        folderFilter !== "all" &&
        folderFilter !== "uncategorized" &&
        source.folderId !== folderFilter
      ) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        source.title.toLowerCase().includes(q) ||
        source.url.toLowerCase().includes(q) ||
        (source.lastError?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [sources, searchQuery, folderFilter, filterMode]);

  const handleCreateFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    setFolderError(null);
    try {
      await onCreateFolder(trimmed);
      setNewFolderName("");
    } catch (err) {
      setFolderError(err instanceof Error ? err.message : "Failed to create folder");
    }
  };

  return (
    <main className="manage-pane" aria-label="Manage Subscriptions">
      <div className="manage-header">
        <div>
          <div className="manage-title-row">
            <button type="button" className="btn-secondary" onClick={onClose}>
              <ArrowLeft size={14} />
              Back to Reader
            </button>
            <h1 className="manage-heading">Manage Subscriptions</h1>
          </div>
          <p className="manage-subtitle">
            {sources.length} subscription{sources.length === 1 ? "" : "s"} · {folders.length} folder
            {folders.length === 1 ? "" : "s"}
            {issueCount > 0 ? ` · ${issueCount} needing attention` : " · All feeds healthy"}
          </p>
        </div>

        <div className="reader-toolbar-group">
          <button type="button" className="btn-primary" onClick={onOpenAddSource}>
            <Plus size={14} />
            Add Feed / Site
          </button>
          <button type="button" className="btn-secondary" onClick={onOpenOpml}>
            <Download size={14} />
            OPML
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={isRefreshing || sources.length === 0}
            onClick={() => void onRefreshAll()}
          >
            <RefreshCw size={14} />
            {isRefreshing ? "Refreshing..." : "Refresh All"}
          </button>
        </div>
      </div>

      <div className="manage-tabs">
        <button
          type="button"
          className={`manage-tab ${activeTab === "subscriptions" ? "active" : ""}`}
          onClick={() => setActiveTab("subscriptions")}
        >
          Subscriptions ({sources.length})
        </button>
        <button
          type="button"
          className={`manage-tab ${activeTab === "folders" ? "active" : ""}`}
          onClick={() => setActiveTab("folders")}
        >
          Folders ({folders.length})
        </button>
      </div>

      <div className="manage-scroll">
        <div className="manage-content">
          {activeTab === "subscriptions" ? (
            <>
              <div className="manage-filter-bar">
                <div className="manage-search">
                  <Search size={14} color="var(--text-muted)" />
                  <input
                    type="search"
                    placeholder="Filter by title, URL, or error..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>

                <select
                  aria-label="Filter by folder"
                  value={folderFilter}
                  onChange={(e) => setFolderFilter(e.target.value)}
                >
                  <option value="all">All folders</option>
                  <option value="uncategorized">Uncategorized</option>
                  {folders.map((folder) => (
                    <option key={folder.id} value={folder.id}>
                      {folder.name}
                    </option>
                  ))}
                </select>

                <div className="reader-toolbar-group">
                  <button
                    type="button"
                    className={`btn-secondary ${filterMode === "all" ? "active" : ""}`}
                    onClick={() => setFilterMode("all")}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    className={`btn-secondary ${filterMode === "issues" ? "active" : ""}`}
                    onClick={() => setFilterMode("issues")}
                  >
                    Issues ({issueCount})
                  </button>
                  <button
                    type="button"
                    className={`btn-secondary ${filterMode === "html_scrape" ? "active" : ""}`}
                    onClick={() => setFilterMode("html_scrape")}
                  >
                    Non-RSS HTML
                  </button>
                </div>
              </div>

              {filteredSources.length === 0 ? (
                <div className="manage-empty">
                  <strong>
                    {sources.length === 0
                      ? "No subscriptions yet"
                      : "No subscriptions match your filter"}
                  </strong>
                  <span>
                    {sources.length === 0
                      ? "Add an RSS/Atom/JSON feed, scrape a non-RSS website, or import an OPML file."
                      : "Try clearing the search query or switching filter pills."}
                  </span>
                </div>
              ) : (
                <div className="manage-list">
                  {filteredSources.map((source) => (
                    <SubscriptionCard
                      key={`${source.id}:${source.title}:${source.folderId ?? ""}:${source.cssSelector ?? ""}`}
                      source={source}
                      folders={folders}
                      onSelectSource={onSelectSource}
                      onUpdateSource={onUpdateSource}
                      onRefreshSource={onRefreshSource}
                      onDeleteSource={onDeleteSource}
                    />
                  ))}
                </div>
              )}
            </>
          ) : (
            <>
              <form
                className="manage-card manage-folder-row"
                onSubmit={(e) => void handleCreateFolderSubmit(e)}
              >
                <FolderPlus size={16} color="var(--text-secondary)" />
                <input
                  type="text"
                  placeholder="New folder name (e.g. Engineering, World News)..."
                  value={newFolderName}
                  maxLength={80}
                  onChange={(e) => setNewFolderName(e.target.value)}
                />
                <button type="submit" className="btn-primary" disabled={!newFolderName.trim()}>
                  <Plus size={14} />
                  Create Folder
                </button>
              </form>
              {folderError && <div className="manage-inline-alert error">{folderError}</div>}

              {folders.length === 0 ? (
                <div className="manage-empty">
                  <strong>No folders yet</strong>
                  <span>
                    Create folders to organize feeds and non-RSS sites, or import folders via OPML.
                  </span>
                </div>
              ) : (
                <div className="manage-list">
                  {folders.map((folder) => (
                    <FolderManageRow
                      key={`${folder.id}:${folder.name}`}
                      folder={folder}
                      onRenameFolder={onRenameFolder}
                      onDeleteFolder={onDeleteFolder}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </main>
  );
}
