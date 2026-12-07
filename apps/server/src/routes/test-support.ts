import { randomUUID } from "node:crypto";
import { Repository, type WorkbenchDatabase } from "@workbench/database";

/**
 * Members can only start sessions from a published capability. Tests seed one
 * directly (bypassing the admin publish gate, which depends on credentials).
 */
export function seedPublishedCapability(database: WorkbenchDatabase, workspaceId = "team"): string {
  const repo = new Repository(database);
  const id = randomUUID();
  const profileId = `cap-${id}`;
  repo.upsertAgentProfile({ id: profileId, workspaceId, name: "测试能力" });
  repo.createCapability({ id, workspaceId, name: "测试能力", profileId });
  repo.updateCapability(id, { status: "published" });
  return id;
}
