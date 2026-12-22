import {
  CheckCircle2,
  Circle,
  ExternalLink,
  FileText,
  PanelTop,
  RotateCw,
  Star,
  Type,
} from "lucide-react";
import type { Item } from "../../api/types.ts";
import type { ReaderFontFamily } from "../../hooks/useReaderPreferences.ts";

export type ReaderViewMode = "reader" | "feed" | "original";

interface ReaderToolbarProps {
  item: Item;
  viewMode: ReaderViewMode;
  isExtracting: boolean;
  fontFamily: ReaderFontFamily;
  canDecreaseFont: boolean;
  canIncreaseFont: boolean;
  onToggleRead: () => void;
  onToggleStar: () => void;
  onSelectViewMode: (mode: ReaderViewMode) => void;
  onRefetchFullArticle: () => void;
  onToggleFontFamily: () => void;
  onStepFontSize: (delta: -1 | 1) => void;
}

export function ReaderToolbar({
  item,
  viewMode,
  isExtracting,
  fontFamily,
  canDecreaseFont,
  canIncreaseFont,
  onToggleRead,
  onToggleStar,
  onSelectViewMode,
  onRefetchFullArticle,
  onToggleFontFamily,
  onStepFontSize,
}: ReaderToolbarProps) {
  return (
    <div className="reader-toolbar">
      <div className="reader-toolbar-group">
        <button type="button" className="btn-secondary" onClick={onToggleRead}>
          {item.isRead ? <Circle size={13} /> : <CheckCircle2 size={13} />}
          {item.isRead ? "Mark unread" : "Mark read"}
        </button>

        <button
          type="button"
          className={`btn-secondary ${item.isStarred ? "active" : ""}`}
          onClick={onToggleStar}
        >
          <Star
            size={13}
            color={item.isStarred ? "var(--star)" : "currentColor"}
            fill={item.isStarred ? "var(--star)" : "none"}
          />
          {item.isStarred ? "Starred" : "Star"}
        </button>

        <fieldset className="view-switcher" aria-label="Article view mode">
          <button
            type="button"
            className={`view-switch-btn ${viewMode === "reader" ? "active" : ""}`}
            onClick={() => onSelectViewMode("reader")}
          >
            <FileText size={13} />
            Reader
          </button>
          {item.hasFullContent && item.contentHtml && (
            <button
              type="button"
              className={`view-switch-btn ${viewMode === "feed" ? "active" : ""}`}
              onClick={() => onSelectViewMode("feed")}
            >
              Feed
            </button>
          )}
          <button
            type="button"
            className={`view-switch-btn ${viewMode === "original" ? "active" : ""}`}
            title="Open original webpage inside this reading pane"
            onClick={() => onSelectViewMode("original")}
          >
            <PanelTop size={13} />
            Original
          </button>
        </fieldset>

        {viewMode !== "original" && (
          <button
            type="button"
            className="btn-icon"
            title={
              item.hasFullContent ? "Re-fetch and re-parse full article" : "Fetch full article text"
            }
            aria-label="Fetch full article"
            disabled={isExtracting}
            onClick={onRefetchFullArticle}
          >
            <RotateCw size={14} className={isExtracting ? "spin-icon" : undefined} />
          </button>
        )}
      </div>

      <div className="reader-toolbar-group">
        {viewMode !== "original" && (
          <fieldset className="reader-type-controls" aria-label="Reading typography">
            <button
              type="button"
              className="btn-icon"
              title={`Switch to ${fontFamily === "serif" ? "sans-serif" : "serif"} font`}
              aria-label="Toggle reading font"
              onClick={onToggleFontFamily}
            >
              <Type size={14} />
            </button>
            <button
              type="button"
              className="btn-icon type-size-btn"
              title="Decrease text size"
              aria-label="Decrease text size"
              disabled={!canDecreaseFont}
              onClick={() => onStepFontSize(-1)}
            >
              A-
            </button>
            <button
              type="button"
              className="btn-icon type-size-btn"
              title="Increase text size"
              aria-label="Increase text size"
              disabled={!canIncreaseFont}
              onClick={() => onStepFontSize(1)}
            >
              A+
            </button>
          </fieldset>
        )}

        <a
          className="btn-secondary btn-link"
          href={item.url}
          target="_blank"
          rel="noopener noreferrer nofollow"
          title="Open original article in a new browser tab"
        >
          <ExternalLink size={13} />
          New Tab
        </a>
      </div>
    </div>
  );
}
