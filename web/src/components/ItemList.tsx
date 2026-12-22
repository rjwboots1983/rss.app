import { Check, CheckCheck, Filter, Pencil, RefreshCw, Star, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Item } from "../api/types.ts";
import { formatShortDate } from "../utils/format.ts";

interface ItemListProps {
  title: string;
  items: Item[];
  selectedItemId: string | null;
  unreadOnly: boolean;
  isLoading: boolean;
  isRefreshing: boolean;
  onToggleUnreadOnly: () => void;
  onRefresh: () => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onSelectItem: (item: Item) => void;
  onToggleStar: (item: Item) => Promise<void>;
  onRenameActiveSource?: (newTitle: string) => Promise<void>;
}

export function ItemList({
  title,
  items,
  selectedItemId,
  unreadOnly,
  isLoading,
  isRefreshing,
  onToggleUnreadOnly,
  onRefresh,
  onMarkAllRead,
  onSelectItem,
  onToggleStar,
  onRenameActiveSource,
}: ItemListProps) {
  const [isRenaming, setIsRenaming] = useState(false);
  const [draftTitle, setDraftTitle] = useState(title);
  const [isSavingRename, setIsSavingRename] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isRenaming) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [isRenaming]);

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onRenameActiveSource) {
      setIsRenaming(false);
      return;
    }
    const trimmed = draftTitle.trim();
    if (!trimmed || trimmed === title) {
      setIsRenaming(false);
      return;
    }
    setIsSavingRename(true);
    try {
      await onRenameActiveSource(trimmed);
      setIsRenaming(false);
    } catch {
      // Banner error is surfaced by App.
    } finally {
      setIsSavingRename(false);
    }
  };

  return (
    <section className="stream-column" aria-label="Article stream">
      <div className="stream-header">
        <div className="stream-title-row">
          {isRenaming && onRenameActiveSource ? (
            <form className="stream-rename-form" onSubmit={(e) => void handleRenameSubmit(e)}>
              <input
                ref={inputRef}
                type="text"
                value={draftTitle}
                maxLength={200}
                disabled={isSavingRename}
                aria-label="Rename subscription"
                onChange={(e) => setDraftTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setIsRenaming(false);
                    setDraftTitle(title);
                  }
                }}
              />
              <button
                type="submit"
                className="btn-icon"
                title="Save name"
                aria-label="Save name"
                disabled={isSavingRename || !draftTitle.trim()}
              >
                <Check size={14} />
              </button>
              <button
                type="button"
                className="btn-icon"
                title="Cancel"
                aria-label="Cancel rename"
                disabled={isSavingRename}
                onClick={() => {
                  setIsRenaming(false);
                  setDraftTitle(title);
                }}
              >
                <X size={14} />
              </button>
            </form>
          ) : (
            <div className="stream-title-group">
              <h1 className="stream-title">{title}</h1>
              {onRenameActiveSource && (
                <button
                  type="button"
                  className="btn-icon"
                  title="Rename subscription"
                  aria-label={`Rename ${title}`}
                  onClick={() => {
                    setDraftTitle(title);
                    setIsRenaming(true);
                  }}
                >
                  <Pencil size={13} />
                </button>
              )}
            </div>
          )}
          <span className="nav-count">{items.length}</span>
        </div>
        <div className="stream-toolbar">
          <button
            type="button"
            className={`btn-secondary ${unreadOnly ? "active" : ""}`}
            onClick={onToggleUnreadOnly}
          >
            <Filter size={13} />
            Unread only
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={isRefreshing}
            onClick={() => void onRefresh()}
          >
            <RefreshCw size={13} />
            {isRefreshing ? "Refreshing..." : "Refresh"}
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={items.length === 0}
            onClick={() => void onMarkAllRead()}
          >
            <CheckCheck size={13} />
            Mark all read
          </button>
        </div>
      </div>

      <div className="stream-list">
        {isLoading && items.length === 0 ? (
          <div className="empty-state">Loading articles...</div>
        ) : items.length === 0 ? (
          <div className="empty-state">
            <strong>No articles to display</strong>
            <span>
              {unreadOnly
                ? "All caught up! Toggle off 'Unread only' to view read articles."
                : "Add an RSS feed or non-RSS website from the sidebar to get started."}
            </span>
          </div>
        ) : (
          items.map((item) => {
            const isSelected = item.id === selectedItemId;
            return (
              <div
                key={item.id}
                className={`stream-item ${item.isRead ? "is-read" : ""} ${isSelected ? "selected" : ""}`}
              >
                <div className="stream-item-meta">
                  <span className="stream-item-source">
                    {!item.isRead && <span className="unread-dot" />}
                    <span>{item.sourceTitle}</span>
                  </span>
                  <span className="inline-meta-group">
                    <span>{formatShortDate(item.publishedAt ?? item.fetchedAt)}</span>
                    <button
                      type="button"
                      className="btn-icon"
                      aria-label={item.isStarred ? "Unstar item" : "Star item"}
                      onClick={() => void onToggleStar(item)}
                    >
                      <Star
                        size={13}
                        color={item.isStarred ? "var(--star)" : "currentColor"}
                        fill={item.isStarred ? "var(--star)" : "none"}
                      />
                    </button>
                  </span>
                </div>
                <button
                  type="button"
                  className="stream-item-select"
                  onClick={() => onSelectItem(item)}
                >
                  <div className="stream-item-title">{item.title}</div>
                  {item.summary && <div className="stream-item-summary">{item.summary}</div>}
                </button>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
