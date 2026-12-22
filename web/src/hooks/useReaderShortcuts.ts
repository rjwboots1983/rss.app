import { useEffect } from "react";
import type { Item } from "../api/types.ts";

interface ReaderShortcutsOptions {
  enabled: boolean;
  items: readonly Item[];
  selectedItemId: string | null;
  selectedItem: Item | null;
  onSelectItem: (item: Item) => void;
  onToggleRead: (item: Item) => Promise<void>;
  onToggleStar: (item: Item) => Promise<void>;
  onRefresh: () => Promise<void>;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    target.isContentEditable
  );
}

/**
 * Classic Google Reader keyboard triage:
 * j/k navigate, m toggle read, s toggle star, o open original, r refresh.
 */
export function useReaderShortcuts({
  enabled,
  items,
  selectedItemId,
  selectedItem,
  onSelectItem,
  onToggleRead,
  onToggleStar,
  onRefresh,
}: ReaderShortcutsOptions): void {
  useEffect(() => {
    if (!enabled) {
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        isEditableElement(e.target) ||
        document.querySelector("dialog[open]")
      ) {
        return;
      }

      if (e.key === "j" || e.key === "k") {
        if (items.length === 0) return;
        e.preventDefault();
        const currentIdx = items.findIndex((i) => i.id === selectedItemId);
        const nextIdx =
          e.key === "j"
            ? Math.min(items.length - 1, currentIdx + 1)
            : Math.max(0, currentIdx <= 0 ? 0 : currentIdx - 1);
        const targetItem = items[nextIdx];
        if (targetItem) {
          onSelectItem(targetItem);
        }
      } else if (e.key === "m" && selectedItem) {
        e.preventDefault();
        void onToggleRead(selectedItem);
      } else if (e.key === "s" && selectedItem) {
        e.preventDefault();
        void onToggleStar(selectedItem);
      } else if (e.key === "o" && selectedItem) {
        e.preventDefault();
        window.open(selectedItem.url, "_blank", "noopener,noreferrer");
      } else if (e.key === "r") {
        e.preventDefault();
        void onRefresh();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    enabled,
    items,
    selectedItemId,
    selectedItem,
    onSelectItem,
    onToggleRead,
    onToggleStar,
    onRefresh,
  ]);
}
