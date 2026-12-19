import {
  BookOpen,
  CheckCircle2,
  Circle,
  ExternalLink,
  FileText,
  Sparkles,
  Star,
} from "lucide-react";
import { useState } from "react";
import type { Item } from "../api/types.ts";

interface ReaderPaneProps {
  item: Item | null;
  isExtracting: boolean;
  onToggleRead: (item: Item) => Promise<void>;
  onToggleStar: (item: Item) => Promise<void>;
  onExtractFullText: (item: Item) => Promise<void>;
}

function formatFullDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString([], {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function ReaderPane({
  item,
  isExtracting,
  onToggleRead,
  onToggleStar,
  onExtractFullText,
}: ReaderPaneProps) {
  const [preferFullView, setPreferFullView] = useState(true);

  if (!item) {
    return (
      <main className="reader-pane">
        <div className="empty-state">
          <BookOpen size={32} />
          <strong>Select an article to read</strong>
          <span>
            Articles are sanitized server-side and images are fetched through the local privacy
            proxy.
          </span>
        </div>
      </main>
    );
  }

  const showingFull = Boolean(item.fullContentHtml) && preferFullView;
  const activeHtml = showingFull ? item.fullContentHtml : item.contentHtml;

  return (
    <main className="reader-pane" aria-label="Article reader">
      <div className="reader-toolbar">
        <div className="reader-toolbar-group">
          <button type="button" className="btn-secondary" onClick={() => void onToggleRead(item)}>
            {item.isRead ? <Circle size={13} /> : <CheckCircle2 size={13} />}
            {item.isRead ? "Mark unread" : "Mark read"}
          </button>

          <button
            type="button"
            className={`btn-secondary ${item.isStarred ? "active" : ""}`}
            onClick={() => void onToggleStar(item)}
          >
            <Star
              size={13}
              color={item.isStarred ? "#d49415" : "currentColor"}
              fill={item.isStarred ? "#d49415" : "none"}
            />
            {item.isStarred ? "Starred" : "Star"}
          </button>

          {item.hasFullContent ? (
            <button
              type="button"
              className={`btn-secondary ${showingFull ? "active" : ""}`}
              onClick={() => setPreferFullView((prev) => !prev)}
            >
              <FileText size={13} />
              {showingFull ? "Reader View (Full)" : "Feed Summary"}
            </button>
          ) : (
            <button
              type="button"
              className="btn-secondary"
              disabled={isExtracting}
              onClick={() => void onExtractFullText(item)}
            >
              <Sparkles size={13} />
              {isExtracting ? "Parsing article..." : "Parse Full Article"}
            </button>
          )}
        </div>

        <a
          className="btn-secondary"
          href={item.url}
          target="_blank"
          rel="noopener noreferrer nofollow"
          style={{ textDecoration: "none" }}
        >
          <ExternalLink size={13} />
          Open original
        </a>
      </div>

      <div className="reader-scroll">
        <article className="article-container">
          <header className="article-header">
            <h2 className="article-title">
              <a href={item.url} target="_blank" rel="noopener noreferrer nofollow">
                {item.title}
              </a>
            </h2>
            <div className="article-meta">
              <strong>{item.sourceTitle}</strong>
              {item.author && <span>by {item.author}</span>}
              <span>{formatFullDate(item.publishedAt ?? item.fetchedAt)}</span>
            </div>
          </header>

          {activeHtml ? (
            <div
              className="article-body"
              // biome-ignore lint/security/noDangerouslySetInnerHtml: HTML is strictly sanitized server-side via fail-closed allowlist DOM sanitizer and images are routed through HMAC-signed local media proxy.
              dangerouslySetInnerHTML={{ __html: activeHtml }}
            />
          ) : (
            <div className="article-body">
              {item.summary ? (
                <p>{item.summary}</p>
              ) : (
                <p>This non-RSS item was indexed from the site listing without an inline body.</p>
              )}
              <p>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={isExtracting}
                  onClick={() => void onExtractFullText(item)}
                >
                  <Sparkles size={14} />
                  {isExtracting ? "Parsing full article..." : "Parse Full Article in Reader View"}
                </button>
              </p>
            </div>
          )}
        </article>
      </div>
    </main>
  );
}
