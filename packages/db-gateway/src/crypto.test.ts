import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, loadOrCreateKey } from "./crypto.ts";
import { sanitizeDbError } from "./gateway.ts";

describe("db-gateway credentials", () => {
  let dir: string | null = null;

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  it("encrypts and decrypts without leaving plaintext", () => {
    const key = Buffer.alloc(32, 7);
    const encrypted = encryptSecret("p@ss word", key);
    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(encrypted).not.toContain("p@ss word");
    expect(decryptSecret(encrypted, key)).toBe("p@ss word");
  });

  it("creates a 0600 key file and reuses it", () => {
    dir = mkdtempSync(join(tmpdir(), "db-gateway-key-"));
    const file = join(dir, ".db-connection-key");
    const previous = process.env.DB_CONNECTION_KEY;
    delete process.env.DB_CONNECTION_KEY;
    try {
      const first = loadOrCreateKey(file);
      const second = loadOrCreateKey(file);
      expect(first).toHaveLength(32);
      expect(second.equals(first)).toBe(true);
      expect(statSync(file).mode & 0o777).toBe(0o600);
    } finally {
      if (previous === undefined) delete process.env.DB_CONNECTION_KEY;
      else process.env.DB_CONNECTION_KEY = previous;
    }
  });

  it("redacts long passwords without mangling short ones", () => {
    expect(sanitizeDbError(new Error("login failed for user readonly"), "p")).toBe(
      "login failed for user readonly",
    );
    const message = sanitizeDbError(new Error("bad secret-pass value; password=secret-pass"), "secret-pass");
    expect(message).not.toContain("secret-pass");
    expect(message).toContain("***");
  });
});
