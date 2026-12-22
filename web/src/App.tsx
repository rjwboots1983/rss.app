import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiClient } from "./api/client.ts";
import type { Folder, Item, LibrarySummary, Source } from "./api/types.ts";
import { AddSourceModal } from "./components/AddSourceModal.tsx";
import { ItemList } from "./components/ItemList.tsx";
import { ManageSubscriptionsView } from "./components/ManageSubscriptionsView.tsx";
import { OpmlModal } from "./components/OpmlModal.tsx";
import { type ExtractFullTextResult, ReaderPane } from "./components/ReaderPane.tsx";
import { type ActiveView, Sidebar } from "./components/Sidebar.tsx";
import type { SourceUpdatePatch } from "./components/manage/SubscriptionCard.tsx";
import { useAutoRefresh } from "./hooks/useAutoRefresh.ts";
import { useReaderShortcuts } from "./hooks/useReaderShortcuts.ts";
import { getErrorMessage } from "./utils/format.ts";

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
  const [extractingItemId, setExtractingItemId] = useState<string | null>(null);
  const [showAddSource, setShowAddSource] = useState(false);
  const [showOpml, setShowOpml] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const itemsRequestIdRef = useRef(0);
  const refreshInFlightRef = useRef(false);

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
    const requestId = itemsRequestIdRef.current + 1;
    itemsRequestIdRef.current = requestId;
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
      if (requestId !== itemsRequestIdRef.current) {
        return;
      }
      setItems(page.items);
      setSelectedItemId((current) => {
        if (current && page.items.some((i) => i.id === current)) {
          return current;
        }
        return page.items[0]?.id ?? null;
      });
    } catch (err) {
      if (requestId === itemsRequestIdRef.current) {
        setBannerError(getErrorMessage(err, "Failed to load articles"));
      }
    } finally {
      if (requestId === itemsRequestIdRef.current) {
        setIsLoadingItems(false);
      }
    }
  }, [activeView, unreadOnly]);

  const reloadAll = useCallback(async () => {
    setBannerError(null);
    try {
      await Promise.all([loadNavigation(), loadItems()]);
    } catch (err) {
      setBannerError(getErrorMessage(err, "Failed to connect to local backend"));
    }
  }, [loadNavigation, loadItems]);

  useEffect(() => {
    void loadNavigation().catch((err) => {
      setBannerError(getErrorMessage(err, "Failed to load subscriptions"));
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
          .catch((err) => {
            setItems((prev) =>
              prev.map((it) => (it.id === item.id ? { ...it, isRead: false } : it)),
            );
            setBannerError(getErrorMessage(err, "Failed to mark article as read"));
          });
      }
    },
    [loadNavigation],
  );

  const handleToggleRead = useCallback(
    async (item: Item) => {
      try {
        const updated = await apiClient.updateItemState(item.id, { isRead: !item.isRead });
        setItems((prev) => prev.map((it) => (it.id === item.id ? updated : it)));
        await loadNavigation();
      } catch (err) {
        setBannerError(getErrorMessage(err, "Failed to update read status"));
      }
    },
    [loadNavigation],
  );

  const handleToggleStar = useCallback(
    async (item: Item) => {
      try {
        const updated = await apiClient.updateItemState(item.id, { isStarred: !item.isStarred });
        setItems((prev) => prev.map((it) => (it.id === item.id ? updated : it)));
        await loadNavigation();
      } catch (err) {
        setBannerError(getErrorMessage(err, "Failed to update star status"));
      }
    },
    [loadNavigation],
  );

  const handleExtractFullText = useCallback(async (item: Item): Promise<ExtractFullTextResult> => {
    setExtractingItemId(item.id);
    try {
      const enriched = await apiClient.extractItemFullText(item.id);
      setItems((prev) => prev.map((it) => (it.id === item.id ? enriched : it)));
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: getErrorMessage(err, "Could not extract article text"),
      };
    } finally {
      setExtractingItemId((current) => (current === item.id ? null : current));
    }
  }, []);

  const refreshAllInternal = useCallback(async () => {
    if (refreshInFlightRef.current) {
      return;
    }
    refreshInFlightRef.current = true;
    setIsRefreshing(true);
    try {
      await apiClient.refreshAllSources();
      await reloadAll();
    } catch (err) {
      setBannerError(getErrorMessage(err, "Refresh failed"));
    } finally {
      refreshInFlightRef.current = false;
      setIsRefreshing(false);
    }
  }, [reloadAll]);

  const handleRefresh = useCallback(async () => {
    if (refreshInFlightRef.current) {
      return;
    }
    setBannerError(null);
    if (activeView.type === "source") {
      refreshInFlightRef.current = true;
      setIsRefreshing(true);
      try {
        await apiClient.refreshSource(activeView.sourceId);
        await reloadAll();
      } catch (err) {
        setBannerError(getErrorMessage(err, "Refresh failed"));
      } finally {
        refreshInFlightRef.current = false;
        setIsRefreshing(false);
      }
      return;
    }
    await refreshAllInternal();
  }, [activeView, reloadAll, refreshAllInternal]);

  const autoRefresh = useAutoRefresh({
    onRefresh: refreshAllInternal,
    hasSources: sources.length > 0,
  });

  const handleMarkAllRead = useCallback(async () => {
    try {
      await apiClient.markAllRead({
        folderId: activeView.type === "folder" ? activeView.folderId : null,
        sourceId: activeView.type === "source" ? activeView.sourceId : null,
      });
      await reloadAll();
    } catch (err) {
      setBannerError(getErrorMessage(err, "Failed to mark articles as read"));
    }
  }, [activeView, reloadAll]);

  const handleCreateFolder = useCallback(
    async (name: string) => {
      try {
        await apiClient.createFolder(name);
        await loadNavigation();
      } catch (err) {
        setBannerError(getErrorMessage(err, "Failed to create folder"));
        throw err;
      }
    },
    [loadNavigation],
  );

  const handleRenameFolder = useCallback(
    async (folderId: string, name: string) => {
      await apiClient.renameFolder(folderId, name);
      await loadNavigation();
    },
    [loadNavigation],
  );

  const handleDeleteFolder = useCallback(
    async (folderId: string) => {
      try {
        await apiClient.deleteFolder(folderId);
        if (activeView.type === "folder" && activeView.folderId === folderId) {
          setActiveView({ type: "all" });
        }
        await reloadAll();
      } catch (err) {
        setBannerError(getErrorMessage(err, "Failed to delete folder"));
      }
    },
    [activeView, reloadAll],
  );

  const handleUpdateSource = useCallback(
    async (sourceId: string, patch: SourceUpdatePatch) => {
      await apiClient.updateSource(sourceId, patch);
      await reloadAll();
    },
    [reloadAll],
  );

  const handleRenameSource = useCallback(
    async (sourceId: string, title: string) => {
      try {
        await apiClient.updateSource(sourceId, { title });
        await reloadAll();
      } catch (err) {
        setBannerError(getErrorMessage(err, "Failed to rename subscription"));
        throw err;
      }
    },
    [reloadAll],
  );

  const handleRefreshSingleSource = useCallback(
    async (sourceId: string) => {
      setIsRefreshing(true);
      try {
        await apiClient.refreshSource(sourceId);
        await reloadAll();
      } catch (err) {
        setBannerError(getErrorMessage(err, "Refresh failed"));
        throw err;
      } finally {
        setIsRefreshing(false);
      }
    },
    [reloadAll],
  );

  const handleDeleteSource = useCallback(
    async (sourceId: string) => {
      try {
        await apiClient.deleteSource(sourceId);
        if (activeView.type === "source" && activeView.sourceId === sourceId) {
          setActiveView({ type: "all" });
        }
        await reloadAll();
      } catch (err) {
        setBannerError(getErrorMessage(err, "Failed to unsubscribe"));
      }
    },
    [activeView, reloadAll],
  );

  const isManageMode = activeView.type === "manage";

  useReaderShortcuts({
    enabled: !showAddSource && !showOpml && !isManageMode,
    items,
    selectedItemId,
    selectedItem,
    onSelectItem: handleSelectItem,
    onToggleRead: handleToggleRead,
    onToggleStar: handleToggleStar,
    onRefresh: handleRefresh,
  });

  return (
    <div className="app-root">
      {bannerError && (
        <div className="status-banner error">
          <span>{bannerError}</span>
          <button type="button" className="btn-secondary" onClick={() => setBannerError(null)}>
            Dismiss
          </button>
        </div>
      )}

      <div className={`app-shell ${isManageMode ? "manage-mode" : ""}`}>
        <Sidebar
          folders={folders}
          sources={sources}
          summary={summary}
          activeView={activeView}
          onSelectView={setActiveView}
          onOpenAddSource={() => setShowAddSource(true)}
          onOpenOpml={() => setShowOpml(true)}
          autoRefreshEnabled={autoRefresh.enabled}
          lastAutoRefreshedAt={autoRefresh.lastAutoRefreshedAt}
          onToggleAutoRefresh={autoRefresh.toggle}
          onCreateFolder={handleCreateFolder}
          onDeleteFolder={handleDeleteFolder}
          onRenameSource={handleRenameSource}
          onRefreshSource={(id) => handleRefreshSingleSource(id).catch(() => {})}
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
              key={activeView.type === "source" ? `src:${activeView.sourceId}` : activeView.type}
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
              {...(activeView.type === "source"
                ? {
                    onRenameActiveSource: (newTitle: string) =>
                      handleRenameSource(activeView.sourceId, newTitle),
                  }
                : {})}
            />

            <ReaderPane
              key={selectedItem?.id ?? "empty"}
              item={selectedItem}
              isExtracting={selectedItem !== null && extractingItemId === selectedItem.id}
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
