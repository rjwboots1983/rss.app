import type { Source } from "../api/types.ts";

export function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

export function isUnhealthySource(source: Source): boolean {
  return (
    source.healthStatus === "degraded" ||
    source.healthStatus === "broken_selector" ||
    source.healthStatus === "error"
  );
}

export function formatHealthLabel(status: Source["healthStatus"]): string {
  switch (status) {
    case "healthy":
      return "Healthy";
    case "degraded":
      return "Degraded";
    case "broken_selector":
      return "Broken selector";
    case "error":
      return "Error";
    case "pending":
      return "Pending";
  }
}

export function formatShortDate(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

export function formatFullDate(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString([], {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function formatLastFetched(iso: string | null): string {
  return formatFullDate(iso) || "Never fetched";
}
