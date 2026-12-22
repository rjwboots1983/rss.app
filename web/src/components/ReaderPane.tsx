import { BookOpen, Clock, ExternalLink, Globe, PanelTop, Sparkles } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Item } from "../api/types.ts";
import { useReaderPreferences } from "../hooks/useReaderPreferences.ts";
import { formatFullDate } from "../utils/format.ts";
import type { LightboxImage } from "./reader/ArticleImage.tsx";
import {
  ArticleRenderer,
  isShortFeedExcerpt,
  useParsedArticle,
} from "./reader/ArticleRenderer.tsx";
import { ImageLightbox } from "./reader/ImageLightbox.tsx";
import { OriginalPageFrame } from "./reader/OriginalPageFrame.tsx";
import { ReaderErrorBoundary } from "./reader/ReaderErrorBoundary.tsx";
import { ReaderToolbar, type ReaderViewMode } from "./reader/ReaderToolbar.tsx";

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

const AUTO_EXTRACT_DEBOUNCE_MS = 250;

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
  const [viewMode, setViewMode] = useState<ReaderViewMode>("reader");
  const [lightboxImage, setLightboxImage] = useState<LightboxImage | null>(null);
  const [extractNotice, setExtractNotice] = useState<{
    message: string;
    isAuto: boolean;
  } | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const autoTriedRef = useRef(false);
  const mountedRef = useRef(true);

  const { prefs, toggleFontFamily, stepFontSize, canDecreaseFont, canIncreaseFont } =
    useReaderPreferences();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
      }
    };
  }, []);

  const triggerExtract = useCallback(
    async (targetItem: Item, isAuto = false) => {
      setExtractNotice(null);
      const res = await onExtractFullText(targetItem);
      if (!mountedRef.current) {
        return;
      }
      if (!res.ok) {
        setExtractNotice({
          message: res.error ?? "Could not extract full article from this page.",
          isAuto,
        });
      }
    },
    [onExtractFullText],
  );

  // Automatically fetch the full readable article after a brief debounce (so rapid j/k
  // keyboard triage never spams publishers) when an item has no body or only a short RSS teaser.
  useEffect(() => {
    if (!item || viewMode !== "reader" || item.hasFullContent || autoTriedRef.current) {
      return;
    }
    if (!isShortFeedExcerpt(item.contentHtml)) {
      return;
    }
    const timer = window.setTimeout(() => {
      autoTriedRef.current = true;
      void triggerExtract(item, true);
    }, AUTO_EXTRACT_DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [item, viewMode, triggerExtract]);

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

  const handleSelectViewMode = useCallback(
    (mode: ReaderViewMode) => {
      setViewMode(mode);
      if (mode === "reader" && item && !item.hasFullContent && !isExtracting) {
        autoTriedRef.current = true;
        void triggerExtract(item, false);
      }
    },
    [item, isExtracting, triggerExtract],
  );

  const showingFull = viewMode === "reader" && Boolean(item?.fullContentHtml);
  const activeHtml =
    !item || viewMode === "original" ? null : showingFull ? item.fullContentHtml : item.contentHtml;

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
      <ReaderToolbar
        item={item}
        viewMode={viewMode}
        isExtracting={isExtracting}
        fontFamily={prefs.fontFamily}
        canDecreaseFont={canDecreaseFont}
        canIncreaseFont={canIncreaseFont}
        onToggleRead={() => void onToggleRead(item)}
        onToggleStar={() => void onToggleStar(item)}
        onSelectViewMode={handleSelectViewMode}
        onRefetchFullArticle={() => {
          setViewMode("reader");
          autoTriedRef.current = true;
          void triggerExtract(item, false);
        }}
        onToggleFontFamily={toggleFontFamily}
        onStepFontSize={stepFontSize}
      />

      {viewMode === "original" ? (
        <OriginalPageFrame item={item} onBackToReader={() => setViewMode("reader")} />
      ) : (
        <>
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
                  {showingFull && <span className="reader-mode-pill">Full Article</span>}
                  {isExtracting && (
                    <span className="reader-loading-pill">Loading full article…</span>
                  )}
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

              {extractNotice && (
                <output
                  className={`article-notice ${extractNotice.isAuto && parsedArticle ? "subtle" : ""}`}
                >
                  <div className="article-notice-body">
                    <span>{extractNotice.message}</span>
                    <div className="reader-toolbar-group">
                      <button
                        type="button"
                        className="btn-secondary btn-compact"
                        onClick={() => setViewMode("original")}
                      >
                        <PanelTop size={12} />
                        Open in Pane
                      </button>
                      <a
                        className="btn-secondary btn-link btn-compact"
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                      >
                        <ExternalLink size={12} />
                        Open in New Tab
                      </a>
                      <button
                        type="button"
                        className="btn-secondary btn-compact"
                        onClick={() => setExtractNotice(null)}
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
                        onClick={() => void triggerExtract(item, false)}
                      >
                        <Sparkles size={14} />
                        {extractNotice ? "Retry Full Article" : "Load Full Article"}
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => setViewMode("original")}
                      >
                        <PanelTop size={13} />
                        Open in Pane
                      </button>
                      <a
                        className="btn-secondary btn-link"
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                      >
                        <ExternalLink size={13} />
                        Open in New Tab
                      </a>
                    </div>
                  </div>
                </div>
              )}
            </article>
          </div>
        </>
      )}

      {lightboxImage && (
        <ImageLightbox image={lightboxImage} onClose={() => setLightboxImage(null)} />
      )}
    </main>
  );
}
