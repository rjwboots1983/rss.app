import { Globe, Rss, Search, X } from "lucide-react";
import { useState } from "react";
import { apiClient } from "../api/client.ts";
import type { Folder, PreviewSourceResponse, SourceKind } from "../api/types.ts";
import { useEscapeKey } from "../hooks/useEscapeKey.ts";
import { getErrorMessage } from "../utils/format.ts";

interface AddSourceModalProps {
  folders: Folder[];
  onClose: () => void;
  onSubscribed: () => Promise<void>;
}

export function AddSourceModal({ folders, onClose, onSubscribed }: AddSourceModalProps) {
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [folderId, setFolderId] = useState<string>("");
  const [kind, setKind] = useState<SourceKind | "auto">("auto");
  const [cssSelector, setCssSelector] = useState("");
  const [preview, setPreview] = useState<PreviewSourceResponse | null>(null);
  const [isProbing, setIsProbing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscapeKey(onClose, !isSubmitting);

  const handleProbe = async (overrideUrl?: string, preferHtmlScrape = false) => {
    const targetUrl = (overrideUrl ?? url).trim();
    if (!targetUrl) return;

    setError(null);
    setIsProbing(true);
    try {
      const result = await apiClient.previewSource({
        url: targetUrl,
        cssSelector: cssSelector.trim() || null,
        preferHtmlScrape,
      });
      setPreview(result);
      setUrl(result.resolvedUrl);
      if (!title.trim() || overrideUrl) {
        setTitle(result.suggestedTitle);
      }
      setKind(result.detectedKind);
      if (
        result.detectedKind === "html_scrape" &&
        result.suggestedCssSelector &&
        !cssSelector.trim()
      ) {
        setCssSelector(result.suggestedCssSelector);
      }
    } catch (err) {
      setError(getErrorMessage(err, "Failed to inspect URL"));
    } finally {
      setIsProbing(false);
    }
  };

  const handleSubscribe = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetUrl = url.trim();
    if (!targetUrl) return;

    setError(null);
    setIsSubmitting(true);
    try {
      await apiClient.createSource({
        url: targetUrl,
        title: title.trim() || null,
        folderId: folderId || null,
        kind: kind === "auto" ? null : kind,
        cssSelector: kind === "html_scrape" ? cssSelector.trim() || null : null,
      });
      await onSubscribed();
      onClose();
    } catch (err) {
      setError(getErrorMessage(err, "Failed to subscribe"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) {
          onClose();
        }
      }}
    >
      <dialog open className="modal-card" aria-label="Add Feed or Site">
        <div className="modal-header">
          <h2>Add RSS Feed or Non-RSS Website</h2>
          <button type="button" className="btn-icon" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubscribe(e)}>
          <div className="modal-body">
            {error && <div className="status-banner error">{error}</div>}

            <div className="field">
              <label htmlFor="source-url">Feed URL or Website URL</label>
              <div className="input-row">
                <input
                  id="source-url"
                  type="url"
                  required
                  placeholder="https://example.org/ or https://example.org/rss.xml"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                />
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={isProbing || !url.trim()}
                  onClick={() => void handleProbe(undefined, kind === "html_scrape")}
                >
                  <Search size={14} />
                  {isProbing ? "Probing..." : "Preview"}
                </button>
              </div>
            </div>

            {preview &&
              preview.discoveredFeeds.length > 0 &&
              preview.detectedKind === "html_scrape" && (
                <div className="preview-box">
                  <strong className="preview-heading">
                    Discovered feeds on this page (click to switch to native feed):
                  </strong>
                  {preview.discoveredFeeds.map((feed) => (
                    <button
                      key={feed.url}
                      type="button"
                      className="discovered-feed-btn"
                      onClick={() => void handleProbe(feed.url, false)}
                    >
                      <span className="inline-meta-group">
                        <Rss size={13} />
                        <span>{feed.title}</span>
                      </span>
                      <span className="kind-chip">{feed.kind}</span>
                    </button>
                  ))}
                </div>
              )}

            <div className="field">
              <label htmlFor="source-title">Display Title (optional)</label>
              <input
                id="source-title"
                type="text"
                placeholder="Auto-detected from feed or page title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div className="input-row">
              <div className="field field-grow">
                <label htmlFor="source-folder">Folder</label>
                <select
                  id="source-folder"
                  value={folderId}
                  onChange={(e) => setFolderId(e.target.value)}
                >
                  <option value="">Uncategorized</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field field-grow">
                <label htmlFor="source-kind">Mode</label>
                <select
                  id="source-kind"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as SourceKind | "auto")}
                >
                  <option value="auto">Auto-detect</option>
                  <option value="rss">RSS</option>
                  <option value="atom">Atom</option>
                  <option value="json_feed">JSON Feed</option>
                  <option value="html_scrape">Non-RSS HTML Site</option>
                </select>
              </div>
            </div>

            {kind === "html_scrape" && (
              <div className="field">
                <label htmlFor="css-selector">
                  CSS Selector for article links (optional — leave blank for auto heuristics)
                </label>
                <div className="input-row">
                  <input
                    id="css-selector"
                    type="text"
                    placeholder="e.g. main article h2 a"
                    value={cssSelector}
                    onChange={(e) => setCssSelector(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={isProbing || !url.trim()}
                    onClick={() => void handleProbe(undefined, true)}
                  >
                    <Globe size={13} />
                    Test selector
                  </button>
                </div>
              </div>
            )}

            {preview && (
              <div className="preview-box">
                <div className="preview-header-row">
                  <strong>
                    Detected {preview.previewItems.length} preview article
                    {preview.previewItems.length === 1 ? "" : "s"}
                  </strong>
                  <span className="kind-chip">{preview.detectedKind}</span>
                </div>
                {preview.previewItems.length > 0 ? (
                  <ul className="preview-list">
                    {preview.previewItems.slice(0, 6).map((item) => (
                      <li key={item.url}>{item.title}</li>
                    ))}
                  </ul>
                ) : (
                  <span className="muted-copy">
                    No articles matched yet. Try supplying a custom CSS selector above.
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="modal-footer">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={isSubmitting || !url.trim()}>
              {isSubmitting ? "Subscribing..." : "Subscribe"}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
