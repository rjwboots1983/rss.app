import { ArrowLeft, Download, FolderPlus, Plus, RefreshCw, Search } from "lucide-react";
import { useMemo, useState } from "react";
import type { Folder, Source } from "../api/types.ts";
import { getErrorMessage, isUnhealthySource } from "../utils/format.ts";
import { FolderManageRow } from "./manage/FolderManageRow.tsx";
import { type SourceUpdatePatch, SubscriptionCard } from "./manage/SubscriptionCard.tsx";

interface ManageSubscriptionsViewProps {
  folders: Folder[];
  sources: Source[];
  isRefreshing: boolean;
  onClose: () => void;
  onOpenAddSource: () => void;
  onOpenOpml: () => void;
  onSelectSource: (sourceId: string) => void;
  onUpdateSource: (sourceId: string, patch: SourceUpdatePatch) => Promise<void>;
  onRefreshSource: (sourceId: string) => Promise<void>;
  onRefreshAll: () => Promise<void>;
  onDeleteSource: (sourceId: string) => Promise<void>;
  onCreateFolder: (name: string) => Promise<void>;
  onRenameFolder: (folderId: string, name: string) => Promise<void>;
  onDeleteFolder: (folderId: string) => Promise<void>;
}

type ManagerTab = "subscriptions" | "folders";
type SourceFilterMode = "all" | "issues" | "html_scrape";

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

  const issueCount = useMemo(() => sources.filter(isUnhealthySource).length, [sources]);

  const filteredSources = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sources.filter((source) => {
      if (filterMode === "issues" && !isUnhealthySource(source)) {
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
      setFolderError(getErrorMessage(err, "Failed to create folder"));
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
