import { Download, Upload, X } from "lucide-react";
import { useState } from "react";
import { apiClient } from "../api/client.ts";
import type { OpmlImportResult } from "../api/types.ts";

interface OpmlModalProps {
  onClose: () => void;
  onImported: () => Promise<void>;
}

export function OpmlModal({ onClose, onImported }: OpmlModalProps) {
  const [xml, setXml] = useState("");
  const [fetchAfterImport, setFetchAfterImport] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [result, setResult] = useState<OpmlImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setXml(text);
  };

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!xml.trim()) return;
    setError(null);
    setIsImporting(true);
    try {
      const summary = await apiClient.importOpml(xml, fetchAfterImport);
      setResult(summary);
      await onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to import OPML");
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <dialog open className="modal-card" aria-label="OPML Import and Export">
        <div className="modal-header">
          <h2>OPML 2.0 Import & Export</h2>
          <button type="button" className="btn-icon" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <div className="preview-box">
            <strong>Export Subscriptions</strong>
            <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
              Downloads your folders, feeds, and non-RSS selectors as portable OPML 2.0 XML with
              zero personal metadata.
            </span>
            <div>
              <a
                className="btn-secondary"
                href="/api/v1/opml/export"
                download="rss-app-subscriptions.opml"
                style={{ textDecoration: "none" }}
              >
                <Download size={14} />
                Download OPML
              </a>
            </div>
          </div>

          <form
            onSubmit={(e) => void handleImport(e)}
            style={{ display: "flex", flexDirection: "column", gap: 12 }}
          >
            {error && <div className="status-banner error">{error}</div>}
            {result && (
              <div className="status-banner">
                Imported {result.sourcesCreated} source(s), created {result.foldersCreated}{" "}
                folder(s), skipped {result.sourcesSkipped} duplicate(s).
              </div>
            )}

            <div className="field">
              <label htmlFor="opml-file">Choose .opml / .xml file</label>
              <input
                id="opml-file"
                type="file"
                accept=".opml,.xml,text/xml"
                onChange={(e) => void handleFileChange(e)}
              />
            </div>

            <div className="field">
              <label htmlFor="opml-xml">Or paste OPML XML directly</label>
              <textarea
                id="opml-xml"
                rows={6}
                placeholder='<?xml version="1.0" encoding="UTF-8"?><opml version="2.0">...</opml>'
                value={xml}
                onChange={(e) => setXml(e.target.value)}
              />
            </div>

            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={fetchAfterImport}
                onChange={(e) => setFetchAfterImport(e.target.checked)}
              />
              Fetch articles immediately after import
            </label>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="btn-secondary" onClick={onClose}>
                Close
              </button>
              <button type="submit" className="btn-primary" disabled={isImporting || !xml.trim()}>
                <Upload size={14} />
                {isImporting ? "Importing..." : "Import OPML"}
              </button>
            </div>
          </form>
        </div>
      </dialog>
    </div>
  );
}
