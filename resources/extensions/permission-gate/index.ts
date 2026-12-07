import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/**
 * Permission gate (adapted from Pi's official permission-gate.ts example).
 *
 * Blocks high-risk bash commands before execution. This Workbench runs headless
 * (no TUI), so there is no interactive confirmation: we FAIL CLOSED and block
 * every match, logging it to stderr. Enabling the `bash` tool without this
 * extension is unsafe.
 */
const DANGEROUS_PATTERNS = [
  /\brm\s+(-rf?|--recursive)/i,
  /\bsudo\b/i,
  /\b(chmod|chown)\b.*777/i,
  /\b(dd|mkfs|fdisk)\b/i,
  />\s*\/dev\/(sd|nvme|disk)/i,
  /\bcurl\b.*\|\s*(ba)?sh\b/i,
];

export default function (pi: ExtensionAPI) {
  pi.on("tool_call", async (event) => {
    if (event.toolName !== "bash") return undefined;
    const command = (event.input as { command?: string }).command ?? "";
    const matched = DANGEROUS_PATTERNS.some((pattern) => pattern.test(command));
    if (!matched) return undefined;
    process.stderr.write(`[permission-gate] BLOCKED: ${command}\n`);
    return { block: true, reason: "Dangerous command blocked by permission-gate" };
  });
}
