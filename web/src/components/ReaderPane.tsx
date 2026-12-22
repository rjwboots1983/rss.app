import {
  BookOpen,
  CheckCircle2,
  Circle,
  Clock,
  ExternalLink,
  FileText,
  Globe,
  RotateCw,
  Sparkles,
  Star,
  Type,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Item } from "../api/types.ts";
import { useReaderPreferences } from "../hooks/useReaderPreferences.ts";
import { formatFullDate } from "../utils/format.ts";
import type { LightboxImage } from "./reader/ArticleImage.tsx";
import { ArticleRenderer, useParsedArticle } from "./reader/ArticleRenderer.tsx";
import { ImageLightbox } from "./reader/ImageLightbox.tsx";
import { ReaderErrorBoundary } from "./reader/ReaderErrorBoundary.tsx";

export interface ExtractFullTextResult {
  ok: boolean;
  error?: string;
}

interface ReaderPaneProps {
  item: Item | null;
  isExtracting: boolean;
  onToggleRead: (item: Item) => Promise<void>;
  onToggleStar: (item: Item) => Promise<void>;
  onExtractFullText: (item: Item) => Promise<ExtractFullTextResult>;
}

function extractDomain(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function ReaderPane({
  item,
  isExtracting,
  onToggleRead,
  onToggleStar,
  onExtractFullText,
}: ReaderPaneProps) {
  const [preferFullView, setPreferFullView] = useState(true);
  const [lightboxImage, setLightboxImage] = useState<LightboxImage | null>(null);
  const [extractError, setExtractError] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const autoTriedRef = useRef(false);

  const { prefs, toggleFontFamily, stepFontSize, canDecreaseFont, canIncreaseFont } =
    useReaderPreferences();

  const triggerExtract = useCallback(
    async (targetItem: Item) => {
      setExtractError(null);
      const res = await onExtractFullText(targetItem);
      if (!res.ok) {
        setExtractError(res.error ?? "Could not extract full article from this page.");
      }
    },
    [onExtractFullText],
  );

  // Automatically fetch the full readable article for items that only have an index stub (e.g. non-RSS sites).
  useEffect(() => {
    if (!item || item.hasFullContent || item.contentHtml || autoTriedRef.current) {
      return;
    }
    autoTriedRef.current = true;
    void triggerExtract(item);
  }, [item, triggerExtract]);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
      }
    };
  }, []);

  // Update the reading progress bar directly via rAF to avoid React re-renders while scrolling.
  const handleScroll = useCallback(() => {
    if (rafIdRef.current !== null) {
      return;
    }
    rafIdRef.current = requestAnimationFrame(() => {
      rafIdRef.current = null;
      const el = scrollRef.current;
      const bar = progressBarRef.current;
      if (!el || !bar) return;
      const scrollable = el.scrollHeight - el.clientHeight;
      const pct =
        scrollable <= 20 ? 0 : Math.min(100, Math.max(0, (el.scrollTop / scrollable) * 100));
      bar.style.width = `${pct}%`;
    });
  }, []);

  const handleOpenLightbox = useCallback((image: LightboxImage) => {
    setLightboxImage(image);
  }, []);

  const showingFull = Boolean(item?.fullContentHtml) && preferFullView;
  const activeHtml = item ? (showingFull ? item.fullContentHtml : item.contentHtml) : null;

  const parsedArticle = useParsedArticle(activeHtml, handleOpenLightbox);
  const domain = useMemo(() => (item ? extractDomain(item.url) : null), [item]);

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
              color={item.isStarred ? "var(--star)" : "currentColor"}
              fill={item.isStarred ? "var(--star)" : "none"}
            />
            {item.isStarred ? "Starred" : "Star"}
          </button>

          {item.hasFullContent ? (
            <>
              <button
                type="button"
                className={`btn-secondary ${showingFull ? "active" : ""}`}
                onClick={() => setPreferFullView((prev) => !prev)}
              >
                <FileText size={13} />
                {showingFull ? "Full Article" : "Feed View"}
              </button>
              <button
                type="button"
                className="btn-icon"
                title="Re-fetch and re-parse full article"
                aria-label="Re-parse full article"
                disabled={isExtracting}
                onClick={() => void triggerExtract(item)}
              >
                <RotateCw size={14} />
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn-secondary"
              disabled={isExtracting}
              onClick={() => void triggerExtract(item)}
            >
              <Sparkles size={13} />
              {isExtracting ? "Loading full article..." : "Load Full Article"}
            </button>
          )}
        </div>

        <div className="reader-toolbar-group">
          <fieldset className="reader-type-controls" aria-label="Reading typography">
            <button
              type="button"
              className="btn-icon"
              title={`Switch to ${prefs.fontFamily === "serif" ? "sans-serif" : "serif"} font`}
              aria-label="Toggle reading font"
              onClick={toggleFontFamily}
            >
              <Type size={14} />
            </button>
            <button
              type="button"
              className="btn-icon type-size-btn"
              title="Decrease text size"
              aria-label="Decrease text size"
              disabled={!canDecreaseFont}
              onClick={() => stepFontSize(-1)}
            >
              A-
            </button>
            <button
              type="button"
              className="btn-icon type-size-btn"
              title="Increase text size"
              aria-label="Increase text size"
              disabled={!canIncreaseFont}
              onClick={() => stepFontSize(1)}
            >
              A+
            </button>
          </fieldset>

          <a
            className="btn-secondary btn-link"
            href={item.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
          >
            <ExternalLink size={13} />
            Open original
          </a>
        </div>
      </div>

      <div className="reader-progress-track" aria-hidden="true">
        <div ref={progressBarRef} className="reader-progress-bar" />
      </div>

      <div ref={scrollRef} className="reader-scroll" onScroll={handleScroll}>
        <article
          className="article-container"
          data-font={prefs.fontFamily}
          data-size={prefs.fontSize}
        >
          <header className="article-header">
            <div className="article-kicker">
              <span className="article-source-name">{item.sourceTitle}</span>
              {domain && (
                <span className="article-domain">
                  <Globe size={11} />
                  {domain}
                </span>
              )}
              {showingFull && <span className="reader-mode-pill">Reader View</span>}
            </div>
            <h2 className="article-title">
              <a href={item.url} target="_blank" rel="noopener noreferrer nofollow">
                {item.title}
              </a>
            </h2>
            <div className="article-meta">
              {item.author && <span>By {item.author}</span>}
              <span>{formatFullDate(item.publishedAt ?? item.fetchedAt)}</span>
              {parsedArticle?.readingMinutes !== null &&
                parsedArticle?.readingMinutes !== undefined && (
                  <span className="article-read-time">
                    <Clock size={12} />
                    {parsedArticle.readingMinutes} min read
                  </span>
                )}
            </div>
          </header>

          {extractError && (
            <output className="article-notice">
              <div className="article-notice-body">
                <span>{extractError}</span>
                <div className="reader-toolbar-group">
                  <a
                    className="btn-secondary btn-link btn-compact"
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                  >
                    <ExternalLink size={12} />
                    Open original
                  </a>
                  <button
                    type="button"
                    className="btn-secondary btn-compact"
                    onClick={() => setExtractError(null)}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            </output>
          )}

          {parsedArticle ? (
            <ReaderErrorBoundary key={activeHtml ?? "empty"} articleUrl={item.url}>
              <ArticleRenderer nodes={parsedArticle.nodes} />
            </ReaderErrorBoundary>
          ) : isExtracting ? (
            <div className="article-loading-skeleton" aria-busy="true">
              <div className="skeleton-line wide" />
              <div className="skeleton-line" />
              <div className="skeleton-line medium" />
              <div className="skeleton-block" />
              <div className="skeleton-line" />
              <div className="skeleton-line short" />
            </div>
          ) : (
            <div className="article-body">
              {item.summary ? (
                <p className="article-lead-summary">{item.summary}</p>
              ) : (
                <p>This item was indexed from the site listing without an inline body.</p>
              )}
              <div className="article-extract-callout">
                <div className="reader-toolbar-group">
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={isExtracting}
                    onClick={() => void triggerExtract(item)}
                  >
                    <Sparkles size={14} />
                    {extractError ? "Retry Full Article" : "Load Full Article"}
                  </button>
                  <a
                    className="btn-secondary btn-link"
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                  >
                    <ExternalLink size={13} />
                    Open original
                  </a>
                </div>
              </div>
            </div>
          )}
        </article>
      </div>

      {lightboxImage && (
        <ImageLightbox image={lightboxImage} onClose={() => setLightboxImage(null)} />
      )}
    </main>
  );
}
