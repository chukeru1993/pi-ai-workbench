import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deleteSessionFiles } from "./session-cleanup.ts";
import type { UploadInfo } from "@workbench/shared";

describe("deleteSessionFiles", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "workbench-session-cleanup-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const upload = (sessionId: string, name = "shot.png"): UploadInfo => {
    const storedPath = join("uploads", "user-1", sessionId, name);
    mkdirSync(join(dir, storedPath, ".."), { recursive: true });
    writeFileSync(join(dir, storedPath), "png");
    return {
      id: `up-${name}`,
      workspaceId: "team",
      userId: "user-1",
      sessionId,
      filename: name,
      storedPath,
      mimeType: "image/png",
      sizeBytes: 3,
      createdAt: new Date().toISOString(),
    };
  };

  it("removes the session's upload files, upload dir and workspace dir", () => {
    const sessionId = "s-1";
    const info = upload(sessionId);
    const workspaceDir = join(dir, "workspaces", "team", sessionId);
    mkdirSync(workspaceDir, { recursive: true });
    writeFileSync(join(workspaceDir, "scratch.txt"), "x");

    const result = deleteSessionFiles({ dataRoot: dir, workspaceId: "team", sessionId, uploads: [info] });

    expect(result.deletedFiles).toBe(1);
    expect(existsSync(join(dir, storedPathOf(info)))).toBe(false);
    expect(existsSync(join(dir, "uploads", "user-1", sessionId))).toBe(false);
    expect(existsSync(workspaceDir)).toBe(false);
  });

  it("never touches paths outside the data root", () => {
    const outside = join(tmpdir(), "outside-cleanup-guard.txt");
    writeFileSync(outside, "keep me");
    const info = {
      ...upload("s-2"),
      storedPath: outside, // crafted row pointing outside the data root
    } as UploadInfo;

    const result = deleteSessionFiles({ dataRoot: dir, workspaceId: "team", sessionId: "s-2", uploads: [info] });

    expect(result.deletedFiles).toBe(0);
    expect(existsSync(outside)).toBe(true);
    rmSync(outside, { force: true });
  });

  it("refuses to expand the blast radius when the session id is not a path segment", () => {
    const victim = join(dir, "workspaces", "team");
    mkdirSync(victim, { recursive: true });
    writeFileSync(join(victim, "keep.txt"), "x");

    deleteSessionFiles({ dataRoot: dir, workspaceId: "team", sessionId: "..", uploads: [] });

    expect(existsSync(join(victim, "keep.txt"))).toBe(true);
  });
});

function storedPathOf(info: UploadInfo): string {
  return info.storedPath;
}
