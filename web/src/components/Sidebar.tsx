import {
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Folder as FolderIcon,
  FolderPlus,
  Inbox,
  Pencil,
  Plus,
  RefreshCw,
  Rss,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Folder, LibrarySummary, Source } from "../api/types.ts";
import { formatShortDate, isUnhealthySource } from "../utils/format.ts";

export type ActiveView =
  | { type: "all" }
  | { type: "starred" }
  | { type: "folder"; folderId: string }
  | { type: "source"; sourceId: string }
  | { type: "manage" };

interface SidebarProps {
  folders: Folder[];
  sources: Source[];
  summary: LibrarySummary;
  activeView: ActiveView;
  onSelectView: (view: ActiveView) => void;
  onOpenAddSource: () => void;
  onOpenOpml: () => void;
  autoRefreshEnabled: boolean;
  lastAutoRefreshedAt: string | null;
  onToggleAutoRefresh: () => void;
  onCreateFolder: (name: string) => Promise<void>;
  onDeleteFolder: (folderId: string) => Promise<void>;
  onRenameSource: (sourceId: string, title: string) => Promise<void>;
  onRefreshSource: (sourceId: string) => Promise<void>;
  onDeleteSource: (sourceId: string) => Promise<void>;
}

function healthTooltip(source: Source): string {
  const parts = [`Status: ${source.healthStatus}`, `Type: ${source.kind}`];
  if (source.lastError) {
    parts.push(`Error: ${source.lastError}`);
  }
  return parts.join(" · ");
}

export function Sidebar({
  folders,
  sources,
  summary,
  activeView,
  onSelectView,
  onOpenAddSource,
  onOpenOpml,
  autoRefreshEnabled,
  lastAutoRefreshedAt,
  onToggleAutoRefresh,
  onCreateFolder,
  onDeleteFolder,
  onRenameSource,
  onRefreshSource,
  onDeleteSource,
}: SidebarProps) {
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [addingFolder, setAddingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [renamingSourceId, setRenamingSourceId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [isSavingRename, setIsSavingRename] = useState(false);

  const renameInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (renamingSourceId) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renamingSourceId]);

  const { sourcesByFolder, uncategorizedSources, issueCount } = useMemo(() => {
    const grouped = new Map<string, Source[]>();
    const uncategorized: Source[] = [];
    let issues = 0;

    for (const source of sources) {
      if (isUnhealthySource(source)) {
        issues += 1;
      }
      if (source.folderId === null) {
        uncategorized.push(source);
      } else {
        const list = grouped.get(source.folderId) ?? [];
        list.push(source);
        grouped.set(source.folderId, list);
      }
    }

    return {
      sourcesByFolder: grouped,
      uncategorizedSources: uncategorized,
      issueCount: issues,
    };
  }, [sources]);

  const toggleCollapse = (folderId: string) => {
    setCollapsedFolders((prev) => ({ ...prev, [folderId]: !prev[folderId] }));
  };

  const handleFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    try {
      await onCreateFolder(trimmed);
      setNewFolderName("");
      setAddingFolder(false);
    } catch {
      // Banner error is already surfaced by App.
    }
  };

  const startRenameSource = (source: Source) => {
    setRenamingSourceId(source.id);
    setRenameDraft(source.title);
  };

  const cancelRenameSource = () => {
    setRenamingSourceId(null);
    setRenameDraft("");
  };

  const submitRenameSource = async (e: React.FormEvent, source: Source) => {
    e.preventDefault();
    const trimmed = renameDraft.trim();
    if (!trimmed || trimmed === source.title) {
      cancelRenameSource();
      return;
    }
    setIsSavingRename(true);
    try {
      await onRenameSource(source.id, trimmed);
      cancelRenameSource();
    } catch {
      // Banner error is surfaced by App.
    } finally {
      setIsSavingRename(false);
    }
  };

  const renderSourceRow = (source: Source, isRoot: boolean) => {
    const isActive = activeView.type === "source" && activeView.sourceId === source.id;
    const isRenaming = renamingSourceId === source.id;

    if (isRenaming) {
      return (
        <form
          key={source.id}
          className={`inline-rename-form ${isRoot ? "root-source" : ""}`}
          onSubmit={(e) => void submitRenameSource(e, source)}
        >
          <input
            ref={renameInputRef}
            type="text"
            value={renameDraft}
            maxLength={200}
            disabled={isSavingRename}
            aria-label={`Rename subscription ${source.title}`}
            onChange={(e) => setRenameDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                cancelRenameSource();
              }
            }}
          />
          <button
            type="submit"
            className="btn-icon"
            title="Save name"
            aria-label="Save name"
            disabled={isSavingRename || !renameDraft.trim()}
          >
            <Check size={13} />
          </button>
          <button
            type="button"
            className="btn-icon"
            title="Cancel"
            aria-label="Cancel rename"
            disabled={isSavingRename}
            onClick={cancelRenameSource}
          >
            <X size={13} />
          </button>
        </form>
      );
    }

    return (
      <div key={source.id} className={`source-row ${isRoot ? "root-source" : ""}`}>
        <button
          type="button"
          className={`nav-item ${isActive ? "active" : ""}`}
          onClick={() => onSelectView({ type: "source", sourceId: source.id })}
          title={healthTooltip(source)}
        >
          <span className={`health-dot health-${source.healthStatus}`} />
          <span className="nav-item-label">{source.title}</span>
          {source.kind === "html_scrape" && <span className="kind-chip">HTML</span>}
          {source.unreadCount > 0 && <span className="nav-count">{source.unreadCount}</span>}
        </button>
        <span className="row-actions">
          <button
            type="button"
            className="btn-icon"
            title="Rename subscription"
            aria-label={`Rename ${source.title}`}
            onClick={() => startRenameSource(source)}
          >
            <Pencil size={13} />
          </button>
          <button
            type="button"
            className="btn-icon"
            title="Refresh source"
            aria-label={`Refresh ${source.title}`}
            onClick={() => void onRefreshSource(source.id)}
          >
            <RefreshCw size={13} />
          </button>
          <button
            type="button"
            className="btn-icon"
            title="Unsubscribe"
            aria-label={`Unsubscribe ${source.title}`}
            onClick={() => void onDeleteSource(source.id)}
          >
            <Trash2 size={13} />
          </button>
        </span>
      </div>
    );
  };

  return (
    <aside className="sidebar" aria-label="Subscriptions">
      <div className="sidebar-header">
        <div className="brand-row">
          <div className="brand-title">
            <Rss size={18} />
            <span>rss.app</span>
          </div>
          <span className="privacy-badge" title="Local-only anonymous mode, zero PII stored">
            Local · No PII
          </span>
        </div>
        <button type="button" className="btn-primary btn-full" onClick={onOpenAddSource}>
          <Plus size={15} />
          Add Feed / Site
        </button>
      </div>

      <div className="sidebar-scroll">
        <button
          type="button"
          className={`nav-item ${activeView.type === "all" ? "active" : ""}`}
          onClick={() => onSelectView({ type: "all" })}
        >
          <Inbox size={15} />
          <span className="nav-item-label">All Items</span>
          {summary.unreadItems > 0 && <span className="nav-count">{summary.unreadItems}</span>}
        </button>

        <button
          type="button"
          className={`nav-item ${activeView.type === "starred" ? "active" : ""}`}
          onClick={() => onSelectView({ type: "starred" })}
        >
          <Star size={15} />
          <span className="nav-item-label">Starred</span>
          {summary.starredItems > 0 && <span className="nav-count">{summary.starredItems}</span>}
        </button>

        <div className="nav-section-header">
          <span>Folders</span>
          <button
            type="button"
            className="btn-icon"
            title="New folder"
            aria-label="New folder"
            onClick={() => setAddingFolder((prev) => !prev)}
          >
            <FolderPlus size={14} />
          </button>
        </div>

        {addingFolder && (
          <form className="inline-folder-form" onSubmit={(e) => void handleFolderSubmit(e)}>
            <input
              type="text"
              placeholder="Folder name..."
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              maxLength={80}
            />
            <button type="submit" className="btn-primary">
              Add
            </button>
          </form>
        )}

        {folders.map((folder) => {
          const isCollapsed = Boolean(collapsedFolders[folder.id]);
          const folderSources = sourcesByFolder.get(folder.id) ?? [];
          const isActive = activeView.type === "folder" && activeView.folderId === folder.id;

          return (
            <div key={folder.id} className="folder-group">
              <div className="folder-row">
                <button
                  type="button"
                  className="btn-icon"
                  aria-label={`Toggle ${folder.name}`}
                  onClick={() => toggleCollapse(folder.id)}
                >
                  {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                </button>
                <button
                  type="button"
                  className={`nav-item ${isActive ? "active" : ""}`}
                  onClick={() => onSelectView({ type: "folder", folderId: folder.id })}
                >
                  <FolderIcon size={14} />
                  <span className="nav-item-label">{folder.name}</span>
                  {folder.unreadCount > 0 && (
                    <span className="nav-count">{folder.unreadCount}</span>
                  )}
                </button>
                <span className="row-actions">
                  <button
                    type="button"
                    className="btn-icon"
                    title="Delete folder (keeps feeds)"
                    aria-label={`Delete folder ${folder.name}`}
                    onClick={() => void onDeleteFolder(folder.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </span>
              </div>
              {!isCollapsed && folderSources.map((src) => renderSourceRow(src, false))}
            </div>
          );
        })}

        {uncategorizedSources.length > 0 && (
          <>
            <div className="nav-section-header">
              <span>Subscriptions</span>
            </div>
            {uncategorizedSources.map((src) => renderSourceRow(src, true))}
          </>
        )}
      </div>

      <div className="sidebar-footer">
        <button
          type="button"
          role="switch"
          aria-checked={autoRefreshEnabled}
          className={`auto-refresh-toggle ${autoRefreshEnabled ? "is-on" : ""}`}
          title={
            autoRefreshEnabled
              ? lastAutoRefreshedAt
                ? `Auto-refreshing all feeds every 5 minutes (last: ${formatShortDate(lastAutoRefreshedAt)})`
                : "Auto-refreshing all feeds every 5 minutes"
              : "Enable automatic feed refresh every 5 minutes"
          }
          onClick={onToggleAutoRefresh}
        >
          <span className="auto-refresh-label">
            <RefreshCw size={13} />
            <span>Auto-refresh (5 min)</span>
          </span>
          <span className="toggle-track" aria-hidden="true">
            <span className="toggle-thumb" />
          </span>
        </button>
        <button
          type="button"
          className={`btn-secondary btn-full ${activeView.type === "manage" ? "active" : ""}`}
          onClick={() => onSelectView({ type: "manage" })}
        >
          <SlidersHorizontal size={14} />
          <span>Manage Subscriptions</span>
          {issueCount > 0 && <span className="issue-badge">{issueCount}</span>}
        </button>
        <button type="button" className="btn-secondary btn-full" onClick={onOpenOpml}>
          <Download size={14} />
          OPML Import / Export
        </button>
        <div className="shortcuts-hint">Keys: j/k move · m read · s star · o open</div>
      </div>
    </aside>
  );
}
