import { CheckCheck, Filter, RefreshCw, Star } from "lucide-react";
import type { Item } from "../api/types.ts";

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
}

function formatShortDate(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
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
}: ItemListProps) {
  return (
    <section className="stream-column" aria-label="Article stream">
      <div className="stream-header">
        <div className="stream-title-row">
          <h1 className="stream-title">{title}</h1>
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
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <span>{formatShortDate(item.publishedAt ?? item.fetchedAt)}</span>
                    <button
                      type="button"
                      className="btn-icon"
                      aria-label={item.isStarred ? "Unstar item" : "Star item"}
                      onClick={() => void onToggleStar(item)}
                    >
                      <Star
                        size={13}
                        color={item.isStarred ? "#d49415" : "currentColor"}
                        fill={item.isStarred ? "#d49415" : "none"}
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
