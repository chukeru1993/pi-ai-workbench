import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionDescriptor } from "@workbench/shared";
import { Repository } from "@workbench/database";

interface ExtensionManifest {
  name: string;
  version: string;
  description: string;
  entry: string;
  defaultEnabled?: boolean;
}

/**
 * Discovers extensions from resources/extensions/<name>/extension.json and
 * merges per-workspace enabled state from the database. Discovery is read-only;
 * enable/disable writes only the DB, never the manifest.
 */
export class ExtensionManager {
  private readonly descriptors: ExtensionDescriptor[] = [];

  constructor(private readonly root: string) {
    this.scan();
  }

  private scan(): void {
    if (!existsSync(this.root)) return;
    for (const entry of readdirSync(this.root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const manifestPath = join(this.root, entry.name, "extension.json");
      if (!existsSync(manifestPath)) continue;
      try {
        const manifest = JSON.parse(readFileSync(manifestPath, "utf-8")) as ExtensionManifest;
        const entryPath = join(this.root, entry.name, manifest.entry ?? "index.ts");
        if (!existsSync(entryPath)) continue;
        this.descriptors.push({
          name: manifest.name ?? entry.name,
          version: manifest.version ?? "0.0.0",
          description: manifest.description ?? "",
          entry: manifest.entry ?? "index.ts",
          path: join(this.root, entry.name),
          enabled: manifest.defaultEnabled ?? false,
          defaultEnabled: manifest.defaultEnabled ?? false,
        });
      } catch (error) {
        console.error(`[ExtensionManager] bad manifest ${manifestPath}`, error);
      }
    }
  }

  /** All discovered extensions with enabled state for a workspace. */
  list(repo: Repository, workspaceId: string): ExtensionDescriptor[] {
    const stored = new Map(repo.listExtensions(workspaceId).map((item) => [item.name, item.enabled]));
    return this.descriptors.map((descriptor) => ({
      ...descriptor,
      enabled: stored.get(descriptor.name) ?? descriptor.defaultEnabled,
    }));
  }

  /** Enable/disable for a workspace. Returns false if the extension is unknown. */
  setEnabled(repo: Repository, workspaceId: string, name: string, enabled: boolean): boolean {
    const descriptor = this.descriptors.find((item) => item.name === name);
    if (!descriptor) return false;
    repo.setExtensionEnabled(workspaceId, name, enabled, descriptor.description);
    return true;
  }

  /** Enabled extension paths for a workspace (for future resourceLoader wiring). */
  enabledPaths(repo: Repository, workspaceId: string): string[] {
    return this.list(repo, workspaceId).filter((item) => item.enabled).map((item) => item.path);
  }
}
