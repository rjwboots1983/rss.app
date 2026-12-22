import { AlertTriangle, ExternalLink, Globe, RefreshCw, Save, Trash2 } from "lucide-react";
import { useState } from "react";
import { apiClient } from "../../api/client.ts";
import type { Folder, Source } from "../../api/types.ts";
import { formatHealthLabel, formatLastFetched, getErrorMessage } from "../../utils/format.ts";

export interface SourceUpdatePatch {
  title?: string;
  folderId?: string | null;
  cssSelector?: string | null;
}

interface SubscriptionCardProps {
  source: Source;
  folders: Folder[];
  onSelectSource: (sourceId: string) => void;
  onUpdateSource: (sourceId: string, patch: SourceUpdatePatch) => Promise<void>;
  onRefreshSource: (sourceId: string) => Promise<void>;
  onDeleteSource: (sourceId: string) => Promise<void>;
}

export function SubscriptionCard({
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
        text: getErrorMessage(err, "Failed to save subscription"),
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
        text: getErrorMessage(err, "Refresh failed"),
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
        text: getErrorMessage(err, "Selector test failed"),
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
            className="btn-secondary btn-compact"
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
        <div className="field field-wide">
          <label htmlFor={`src-title-${source.id}`}>Title</label>
          <input
            id={`src-title-${source.id}`}
            type="text"
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div className="field field-grow">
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
