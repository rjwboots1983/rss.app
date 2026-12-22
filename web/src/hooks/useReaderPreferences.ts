import { useCallback, useState } from "react";

export type ReaderFontFamily = "serif" | "sans";
export type ReaderFontSize = "sm" | "md" | "lg";

export interface ReaderPreferences {
  fontFamily: ReaderFontFamily;
  fontSize: ReaderFontSize;
}

const STORAGE_KEY = "rss-app.reader-prefs.v1";
const FONT_SIZE_ORDER: readonly ReaderFontSize[] = ["sm", "md", "lg"];

const DEFAULT_PREFS: ReaderPreferences = {
  fontFamily: "serif",
  fontSize: "md",
};

function readStoredPreferences(): ReaderPreferences {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<ReaderPreferences>;
    return {
      fontFamily: parsed.fontFamily === "sans" ? "sans" : "serif",
      fontSize:
        parsed.fontSize === "sm" || parsed.fontSize === "md" || parsed.fontSize === "lg"
          ? parsed.fontSize
          : "md",
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function writeStoredPreferences(prefs: ReaderPreferences): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors in restricted browser contexts.
  }
}

export function useReaderPreferences() {
  const [prefs, setPrefs] = useState<ReaderPreferences>(readStoredPreferences);

  const updatePrefs = useCallback((updater: (prev: ReaderPreferences) => ReaderPreferences) => {
    setPrefs((prev) => {
      const next = updater(prev);
      writeStoredPreferences(next);
      return next;
    });
  }, []);

  const toggleFontFamily = useCallback(() => {
    updatePrefs((prev) => ({
      ...prev,
      fontFamily: prev.fontFamily === "serif" ? "sans" : "serif",
    }));
  }, [updatePrefs]);

  const stepFontSize = useCallback(
    (delta: -1 | 1) => {
      updatePrefs((prev) => {
        const idx = FONT_SIZE_ORDER.indexOf(prev.fontSize);
        const nextIdx = Math.max(0, Math.min(FONT_SIZE_ORDER.length - 1, idx + delta));
        return {
          ...prev,
          fontSize: FONT_SIZE_ORDER[nextIdx] ?? "md",
        };
      });
    },
    [updatePrefs],
  );

  return {
    prefs,
    toggleFontFamily,
    stepFontSize,
    canDecreaseFont: prefs.fontSize !== "sm",
    canIncreaseFont: prefs.fontSize !== "lg",
  };
}
