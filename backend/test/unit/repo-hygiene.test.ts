import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("Repository privacy & git hygiene invariants", () => {
  test(".gitignore blocks local SQLite databases, data directory, and .env files", () => {
    const gitignorePath = resolve(import.meta.dir, "../../../.gitignore");
    const content = readFileSync(gitignorePath, "utf8");

    expect(content).toContain("data/");
    expect(content).toContain("*.sqlite");
    expect(content).toContain("*.db");
    expect(content).toContain(".env");
  });
});
