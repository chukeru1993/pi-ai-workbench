import { describe, expect, it } from "vitest";
import type { Message } from "@earendil-works/pi-ai";
import { mapHistoryMessage } from "./pi-adapter.ts";

describe("mapHistoryMessage", () => {
  it("keeps assistant tool calls structured and hides the [toolCall] placeholder", () => {
    const message = {
      role: "assistant",
      content: [
        { type: "text", text: "我先查一下日志" },
        { type: "toolCall", id: "tc1", name: "read", arguments: { path: "/tmp/a.log" } },
      ],
      timestamp: Date.parse("2026-12-04T00:00:00Z"),
    } as unknown as Message;

    const mapped = mapHistoryMessage("s1", message, 3);

    expect(mapped.id).toBe("s1-3");
    expect(mapped.content).toBe("我先查一下日志");
    expect(mapped.toolCalls).toEqual([{ id: "tc1", name: "read", args: { path: "/tmp/a.log" } }]);
  });

  it("links tool results to their call id", () => {
    const message = {
      role: "toolResult",
      toolCallId: "tc1",
      toolName: "read",
      content: [{ type: "text", text: "file body" }],
      isError: false,
      durationMs: 12,
      timestamp: Date.parse("2026-12-04T00:00:01Z"),
    } as unknown as Message;

    const mapped = mapHistoryMessage("s1", message, 4);

    expect(mapped).toMatchObject({
      role: "tool",
      content: "file body",
      toolName: "read",
      toolCallId: "tc1",
      isError: false,
      durationMs: 12,
    });
  });
});
