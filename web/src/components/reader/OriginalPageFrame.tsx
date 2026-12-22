import { ArrowLeft, ExternalLink, Globe, RotateCw, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { apiClient } from "../../api/client.ts";
import type { EmbedCheckResult, Item } from "../../api/types.ts";

interface OriginalPageFrameProps {
  item: Item;
  onBackToReader: () => void;
}

type FrameCheckState =
  | { kind: "checking" }
  | { kind: "checked"; result: EmbedCheckResult }
  | { kind: "check_error" };

export function OriginalPageFrame({ item, onBackToReader }: OriginalPageFrameProps) {
  const [checkState, setCheckState] = useState<FrameCheckState>({ kind: "checking" });
  const [forceEmbed, setForceEmbed] = useState(false);
  const [frameLoaded, setFrameLoaded] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setCheckState({ kind: "checking" });
    setForceEmbed(false);
    setFrameLoaded(false);

    void apiClient
      .checkItemEmbeddable(item.id)
      .then((result) => {
        if (!cancelled) {
          setCheckState({ kind: "checked", result });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCheckState({ kind: "check_error" });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [item.id]);

  const targetUrl = checkState.kind === "checked" ? checkState.result.finalUrl : item.url;
  const blockedByPolicy =
    checkState.kind === "checked" && !checkState.result.embeddable && !forceEmbed;
  const showIframe =
    forceEmbed ||
    checkState.kind === "check_error" ||
    (checkState.kind === "checked" && checkState.result.embeddable);

  return (
    <div className="original-frame-pane">
      <div className="original-frame-bar">
        <div className="original-frame-url" title={targetUrl}>
          <Globe size={13} />
          <span>{targetUrl}</span>
        </div>
        <div className="reader-toolbar-group">
          {showIframe && (
            <button
              type="button"
              className="btn-secondary btn-compact"
              onClick={() => {
                setFrameLoaded(false);
                setReloadNonce((n) => n + 1);
              }}
            >
              <RotateCw size={12} />
              Reload
            </button>
          )}
          <a
            className="btn-secondary btn-link btn-compact"
            href={item.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
          >
            <ExternalLink size={12} />
            Open in New Tab
          </a>
          <button type="button" className="btn-secondary btn-compact" onClick={onBackToReader}>
            <ArrowLeft size={12} />
            Reader View
          </button>
        </div>
      </div>

      {checkState.kind === "checking" && (
        <div className="original-frame-status">
          <div className="article-loading-skeleton original-frame-skeleton" aria-busy="true">
            <div className="skeleton-line medium" />
            <div className="skeleton-block" />
          </div>
        </div>
      )}

      {blockedByPolicy && (
        <div className="original-frame-status">
          <div className="original-blocked-card">
            <div className="original-blocked-header">
              <ShieldAlert size={20} color="var(--health-warn)" />
              <h3>This site restricts in-pane embedding</h3>
            </div>
            <p>
              The publisher blocks loading this page inside a frame (
              <code>{checkState.result.reason ?? "frame embedding restricted"}</code>). Your browser
              will refuse to display it inline.
            </p>
            <div className="reader-toolbar-group">
              <a
                className="btn-primary btn-link"
                href={item.url}
                target="_blank"
                rel="noopener noreferrer nofollow"
              >
                <ExternalLink size={14} />
                Open in New Tab
              </a>
              <button type="button" className="btn-secondary" onClick={onBackToReader}>
                <ArrowLeft size={14} />
                Back to Reader View
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setFrameLoaded(false);
                  setForceEmbed(true);
                }}
              >
                Try Loading Anyway
              </button>
            </div>
          </div>
        </div>
      )}

      {showIframe && (
        <div className="original-iframe-wrap">
          {!frameLoaded && (
            <div className="original-iframe-loading" aria-live="polite">
              Loading original webpage… If the publisher blocks embedding, use{" "}
              <strong>Open in New Tab</strong>.
            </div>
          )}
          <iframe
            key={`${item.id}:${targetUrl}:${reloadNonce}`}
            src={targetUrl}
            title={item.title}
            className="original-iframe"
            sandbox="allow-scripts allow-same-origin allow-popups allow-forms"
            referrerPolicy="no-referrer"
            onLoad={() => setFrameLoaded(true)}
          />
        </div>
      )}
    </div>
  );
}
