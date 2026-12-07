import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/**
 * Protected paths (adapted from Pi's official protected-paths.ts example).
 * Blocks write/edit operations targeting sensitive files and directories.
 * Fails closed: any match is rejected, no interactive prompt in headless mode.
 */
const PROTECTED_SEGMENTS = [
  ".env",
  ".git/",
  "node_modules/",
  ".ssh/",
  "id_rsa",
  "id_ed25519",
  ".npmrc",
  "credentials",
];

export default function (pi: ExtensionAPI) {
  pi.on("tool_call", async (event) => {
    if (event.toolName !== "write" && event.toolName !== "edit") return undefined;
    const path = (event.input as { path?: string }).path ?? "";
    const blocked = PROTECTED_SEGMENTS.some((segment) => path.includes(segment));
    if (!blocked) return undefined;
    process.stderr.write(`[protected-paths] BLOCKED: ${path}\n`);
    return { block: true, reason: `Path "${path}" is protected` };
  });
}
