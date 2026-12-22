import { useCallback, useEffect, useRef, useState } from "react";

const STORAGE_KEY = "rss-app.auto-refresh-5m.v1";
export const AUTO_REFRESH_INTERVAL_MS = 5 * 60 * 1000;

function readStoredAutoRefresh(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function writeStoredAutoRefresh(enabled: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // Ignore storage errors in restricted browser contexts.
  }
}

interface UseAutoRefreshOptions {
  onRefresh: () => Promise<void>;
  hasSources: boolean;
}

/**
 * Opt-in 5-minute automatic refresh loop persisted in local browser storage.
 * Uses a ref for the refresh callback and a re-entrancy guard so view changes
 * never reset the timer and overlapping refresh ticks never pile up.
 */
export function useAutoRefresh({ onRefresh, hasSources }: UseAutoRefreshOptions) {
  const [enabled, setEnabled] = useState<boolean>(readStoredAutoRefresh);
  const [lastAutoRefreshedAt, setLastAutoRefreshedAt] = useState<string | null>(null);

  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  const hasSourcesRef = useRef(hasSources);
  hasSourcesRef.current = hasSources;

  const inFlightRef = useRef(false);

  const toggle = useCallback(() => {
    setEnabled((prev) => {
      const next = !prev;
      writeStoredAutoRefresh(next);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const runTick = async () => {
      if (inFlightRef.current || !hasSourcesRef.current) {
        return;
      }
      inFlightRef.current = true;
      try {
        await onRefreshRef.current();
        setLastAutoRefreshedAt(new Date().toISOString());
      } finally {
        inFlightRef.current = false;
      }
    };

    const timer = window.setInterval(() => {
      void runTick();
    }, AUTO_REFRESH_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [enabled]);

  return {
    enabled,
    toggle,
    lastAutoRefreshedAt,
  };
}
