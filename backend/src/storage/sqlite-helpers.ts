export function isUniqueConstraintError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false;
  }
  const code = (err as { code?: unknown }).code;
  if (typeof code === "string" && code.startsWith("SQLITE_CONSTRAINT_UNIQUE")) {
    return true;
  }
  return err.message.toLowerCase().includes("unique constraint failed");
}
