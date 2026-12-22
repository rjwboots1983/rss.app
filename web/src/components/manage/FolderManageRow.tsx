import { Check, Folder as FolderIcon, Trash2 } from "lucide-react";
import { useState } from "react";
import type { Folder } from "../../api/types.ts";
import { getErrorMessage } from "../../utils/format.ts";

interface FolderManageRowProps {
  folder: Folder;
  onRenameFolder: (folderId: string, name: string) => Promise<void>;
  onDeleteFolder: (folderId: string) => Promise<void>;
}

export function FolderManageRow({ folder, onRenameFolder, onDeleteFolder }: FolderManageRowProps) {
  const [name, setName] = useState(folder.name);
  const [isSaving, setIsSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isDirty = name.trim() !== "" && name.trim() !== folder.name;

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isDirty) return;
    setError(null);
    setIsSaving(true);
    try {
      await onRenameFolder(folder.id, name.trim());
    } catch (err) {
      setError(getErrorMessage(err, "Failed to rename folder"));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="manage-card">
      <form className="manage-folder-row" onSubmit={(e) => void handleRename(e)}>
        <FolderIcon size={16} color="var(--text-secondary)" />
        <input
          type="text"
          value={name}
          maxLength={80}
          aria-label={`Folder name for ${folder.name}`}
          onChange={(e) => setName(e.target.value)}
        />
        <span className="manage-meta-text">
          {folder.sourceCount} source{folder.sourceCount === 1 ? "" : "s"} · {folder.unreadCount}{" "}
          unread
        </span>
        <button type="submit" className="btn-primary" disabled={!isDirty || isSaving}>
          <Check size={13} />
          Rename
        </button>

        {confirmDelete ? (
          <div className="reader-toolbar-group">
            <button
              type="button"
              className="btn-danger"
              onClick={() => void onDeleteFolder(folder.id)}
            >
              Delete folder
            </button>
            <button type="button" className="btn-secondary" onClick={() => setConfirmDelete(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="btn-secondary"
            title="Delete folder (subscriptions remain uncategorized)"
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2 size={13} />
            Delete
          </button>
        )}
      </form>
      {error && <div className="manage-inline-alert error">{error}</div>}
    </div>
  );
}
