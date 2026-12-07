import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/**
 * Example Extension: logs tool execution to stderr.
 * Demonstrates the Extension mechanism (pi.on event interception) without
 * changing core. Disabled by default; enable via the extension management API.
 */
export default function (pi: ExtensionAPI) {
  pi.on("tool_execution_start", async (event) => {
    process.stderr.write(`[audit-logger] tool start: ${event.toolName}\n`);
  });
  pi.on("tool_execution_end", async (event) => {
    process.stderr.write(`[audit-logger] tool end: ${event.toolName} (isError=${event.isError})\n`);
  });
}
