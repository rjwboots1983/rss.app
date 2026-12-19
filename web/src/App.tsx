import { useCallback, useEffect, useMemo, useState } from "react";
import { apiClient } from "./api/client.ts";
import type { Folder, Item, LibrarySummary, Source } from "./api/types.ts";
import { AddSourceModal } from "./components/AddSourceModal.tsx";
import { ItemList } from "./components/ItemList.tsx";
import { ManageSubscriptionsView } from "./components/ManageSubscriptionsView.tsx";
import { OpmlModal } from "./components/OpmlModal.tsx";
import { ReaderPane } from "./components/ReaderPane.tsx";
import { type ActiveView, Sidebar } from "./components/Sidebar.tsx";

const EMPTY_SUMMARY: LibrarySummary = {
  totalItems: 0,
  unreadItems: 0,
  starredItems: 0,
  sourceCount: 0,
};

export function App() {
  const [folders, setFolders] = useState<Folder[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [summary, setSummary] = useState<LibrarySummary>(EMPTY_SUMMARY);
  const [items, setItems] = useState<Item[]>([]);
  const [activeView, setActiveView] = useState<ActiveView>({ type: "all" });
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [isLoadingItems, setIsLoadingItems] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isExtracting, setIsExtracting] = useState(false);
  const [showAddSource, setShowAddSource] = useState(false);
  const [showOpml, setShowOpml] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const loadNavigation = useCallback(async () => {
    const [folderRes, sourceRes] = await Promise.all([
      apiClient.listFolders(),
      apiClient.listSources(),
    ]);
    setFolders(folderRes.folders);
    setSources(sourceRes.sources);
    setSummary(sourceRes.summary);
  }, []);

  const loadItems = useCallback(async () => {
    if (activeView.type === "manage") {
      return;
    }
    setIsLoadingItems(true);
    try {
      const page = await apiClient.listItems({
        folderId: activeView.type === "folder" ? activeView.folderId : null,
        sourceId: activeView.type === "source" ? activeView.sourceId : null,
        starredOnly: activeView.type === "starred",
        unreadOnly,
        limit: 100,
        offset: 0,
      });
      setItems(page.items);
      setSelectedItemId((current) => {
        if (current && page.items.some((i) => i.id === current)) {
          return current;
        }
        return page.items[0]?.id ?? null;
      });
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to load articles");
    } finally {
      setIsLoadingItems(false);
    }
  }, [activeView, unreadOnly]);

  const reloadAll = useCallback(async () => {
    setBannerError(null);
    try {
      await Promise.all([loadNavigation(), loadItems()]);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to connect to local backend");
    }
  }, [loadNavigation, loadItems]);

  useEffect(() => {
    void loadNavigation().catch((err) => {
      setBannerError(err instanceof Error ? err.message : "Failed to load subscriptions");
    });
  }, [loadNavigation]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const selectedItem = useMemo(
    () => items.find((i) => i.id === selectedItemId) ?? null,
    [items, selectedItemId],
  );

  const activeTitle = useMemo(() => {
    if (activeView.type === "all") return "All Items";
    if (activeView.type === "starred") return "Starred";
    if (activeView.type === "manage") return "Manage Subscriptions";
    if (activeView.type === "folder") {
      return folders.find((f) => f.id === activeView.folderId)?.name ?? "Folder";
    }
    return sources.find((s) => s.id === activeView.sourceId)?.title ?? "Feed";
  }, [activeView, folders, sources]);

  const handleSelectItem = useCallback(
    (item: Item) => {
      setSelectedItemId(item.id);
      if (!item.isRead) {
        setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, isRead: true } : it)));
        void apiClient
          .updateItemState(item.id, { isRead: true })
          .then(() => loadNavigation())
          .catch(() => {});
      }
    },
    [loadNavigation],
  );

  const handleToggleRead = useCallback(
    async (item: Item) => {
      const updated = await apiClient.updateItemState(item.id, { isRead: !item.isRead });
      setItems((prev) => prev.map((it) => (it.id === item.id ? updated : it)));
      await loadNavigation();
    },
    [loadNavigation],
  );

  const handleToggleStar = useCallback(
    async (item: Item) => {
      const updated = await apiClient.updateItemState(item.id, { isStarred: !item.isStarred });
      setItems((prev) => prev.map((it) => (it.id === item.id ? updated : it)));
      await loadNavigation();
    },
    [loadNavigation],
  );

  const handleExtractFullText = useCallback(async (item: Item) => {
    setBannerError(null);
    setIsExtracting(true);
    try {
      const enriched = await apiClient.extractItemFullText(item.id);
      setItems((prev) => prev.map((it) => (it.id === item.id ? enriched : it)));
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Could not extract article text");
    } finally {
      setIsExtracting(false);
    }
  }, []);

  const handleRefresh = useCallback(async () => {
    setBannerError(null);
    setIsRefreshing(true);
    try {
      if (activeView.type === "source") {
        await apiClient.refreshSource(activeView.sourceId);
      } else {
        await apiClient.refreshAllSources();
      }
      await reloadAll();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Refresh failed");
    } finally {
      setIsRefreshing(false);
    }
  }, [activeView, reloadAll]);

  const handleMarkAllRead = useCallback(async () => {
    await apiClient.markAllRead({
      folderId: activeView.type === "folder" ? activeView.folderId : null,
      sourceId: activeView.type === "source" ? activeView.sourceId : null,
    });
    await reloadAll();
  }, [activeView, reloadAll]);

  const handleCreateFolder = async (name: string) => {
    try {
      await apiClient.createFolder(name);
      await loadNavigation();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to create folder");
      throw err;
    }
  };

  const handleRenameFolder = async (folderId: string, name: string) => {
    await apiClient.renameFolder(folderId, name);
    await loadNavigation();
  };

  const handleDeleteFolder = async (folderId: string) => {
    await apiClient.deleteFolder(folderId);
    if (activeView.type === "folder" && activeView.folderId === folderId) {
      setActiveView({ type: "all" });
    }
    await reloadAll();
  };

  const handleUpdateSource = async (
    sourceId: string,
    patch: { title?: string; folderId?: string | null; cssSelector?: string | null },
  ) => {
    await apiClient.updateSource(sourceId, patch);
    await reloadAll();
  };

  const handleRefreshSingleSource = async (sourceId: string) => {
    setIsRefreshing(true);
    try {
      await apiClient.refreshSource(sourceId);
      await reloadAll();
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleDeleteSource = async (sourceId: string) => {
    await apiClient.deleteSource(sourceId);
    if (activeView.type === "source" && activeView.sourceId === sourceId) {
      setActiveView({ type: "all" });
    }
    await reloadAll();
  };

  // Classic Google Reader keyboard triage: j/k navigate, m read, s star, o open, r refresh
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (showAddSource || showOpml || activeView.type === "manage") return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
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
          handleSelectItem(targetItem);
        }
      } else if (e.key === "m" && selectedItem) {
        e.preventDefault();
        void handleToggleRead(selectedItem);
      } else if (e.key === "s" && selectedItem) {
        e.preventDefault();
        void handleToggleStar(selectedItem);
      } else if (e.key === "o" && selectedItem) {
        e.preventDefault();
        window.open(selectedItem.url, "_blank", "noopener,noreferrer");
      } else if (e.key === "r") {
        e.preventDefault();
        void handleRefresh();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    showAddSource,
    showOpml,
    activeView.type,
    items,
    selectedItemId,
    selectedItem,
    handleSelectItem,
    handleToggleRead,
    handleToggleStar,
    handleRefresh,
  ]);

  const isManageMode = activeView.type === "manage";

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh" }}>
      {bannerError && (
        <div className="status-banner error">
          <span>{bannerError}</span>
          <button type="button" className="btn-secondary" onClick={() => setBannerError(null)}>
            Dismiss
          </button>
        </div>
      )}

      <div className={`app-shell ${isManageMode ? "manage-mode" : ""}`} style={{ flex: 1 }}>
        <Sidebar
          folders={folders}
          sources={sources}
          summary={summary}
          activeView={activeView}
          onSelectView={setActiveView}
          onOpenAddSource={() => setShowAddSource(true)}
          onOpenOpml={() => setShowOpml(true)}
          onCreateFolder={handleCreateFolder}
          onDeleteFolder={handleDeleteFolder}
          onRefreshSource={handleRefreshSingleSource}
          onDeleteSource={handleDeleteSource}
        />

        {isManageMode ? (
          <ManageSubscriptionsView
            folders={folders}
            sources={sources}
            isRefreshing={isRefreshing}
            onClose={() => setActiveView({ type: "all" })}
            onOpenAddSource={() => setShowAddSource(true)}
            onOpenOpml={() => setShowOpml(true)}
            onSelectSource={(sourceId) => setActiveView({ type: "source", sourceId })}
            onUpdateSource={handleUpdateSource}
            onRefreshSource={handleRefreshSingleSource}
            onRefreshAll={handleRefresh}
            onDeleteSource={handleDeleteSource}
            onCreateFolder={handleCreateFolder}
            onRenameFolder={handleRenameFolder}
            onDeleteFolder={handleDeleteFolder}
          />
        ) : (
          <>
            <ItemList
              title={activeTitle}
              items={items}
              selectedItemId={selectedItemId}
              unreadOnly={unreadOnly}
              isLoading={isLoadingItems}
              isRefreshing={isRefreshing}
              onToggleUnreadOnly={() => setUnreadOnly((prev) => !prev)}
              onRefresh={handleRefresh}
              onMarkAllRead={handleMarkAllRead}
              onSelectItem={handleSelectItem}
              onToggleStar={handleToggleStar}
            />

            <ReaderPane
              key={selectedItem?.id ?? "empty"}
              item={selectedItem}
              isExtracting={isExtracting}
              onToggleRead={handleToggleRead}
              onToggleStar={handleToggleStar}
              onExtractFullText={handleExtractFullText}
            />
          </>
        )}
      </div>

      {showAddSource && (
        <AddSourceModal
          folders={folders}
          onClose={() => setShowAddSource(false)}
          onSubscribed={reloadAll}
        />
      )}

      {showOpml && <OpmlModal onClose={() => setShowOpml(false)} onImported={reloadAll} />}
    </div>
  );
}
