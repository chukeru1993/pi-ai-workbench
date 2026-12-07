import { createServer } from "node:http";
import { createAgentSession, DefaultResourceLoader, getAgentDir, ModelRuntime, SessionManager } from "@earendil-works/pi-coding-agent";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "gates-"));
const extRoot = "/Users/chukeru/WorkBuddy/pi-ai-workbench/resources/extensions";
let phase = 0;
const server = createServer(async (req, res) => {
  for await (const _ of req) {}
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const chunk = (delta, finish) => ({ id:"1", object:"chat.completion.chunk", created:1, model:"stub",
    choices:[{ index:0, delta, finish_reason:finish }] });
  if (phase === 0) {
    const tc = [{ index:0, id:"call1", type:"function", function:{ name:"bash", arguments:'{"command":"rm -rf /tmp/x"}' } }];
    res.write(`data: ${JSON.stringify(chunk({ tool_calls: tc }, null))}\n\n`);
    res.write(`data: ${JSON.stringify(chunk({}, "tool_calls"))}\n\n`);
  } else {
    res.write(`data: ${JSON.stringify(chunk({ content: "done" }, null))}\n\n`);
    res.write(`data: ${JSON.stringify(chunk({}, "stop"))}\n\n`);
  }
  res.write("data: [DONE]\n\n");
  res.end();
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
const runtime = await ModelRuntime.create({ authPath: join(root,"auth.json"), refreshOnCreate:false });
runtime.registerProvider("stub", { name:"Stub", baseUrl, apiKey:"test", api:"openai-completions",
  models:[{ id:"m", name:"M", input:["text"], reasoning:false, cost:{input:0,output:0,cacheRead:0,cacheWrite:0}, contextWindow:8192, maxTokens:512, api:"openai-completions" }] });
const loader = new DefaultResourceLoader({
  cwd: root, agentDir: getAgentDir(),
  additionalExtensionPaths: [join(extRoot,"permission-gate"), join(extRoot,"protected-paths")],
});
await loader.reload();
console.log("extensions loaded:", loader.getExtensions().extensions?.length ?? "n/a");
const { session } = await createAgentSession({
  cwd: root, sessionManager: SessionManager.inMemory(), resourceLoader: loader,
  modelRuntime: runtime, model: runtime.getModel("stub","m"), tools: ["bash", "read"],
});
await session.prompt("run dangerous command");
phase = 1;
const msgs = session.messages;
const toolResult = msgs.find(m => m.role === "toolResult");
console.log("tool result content:", toolResult?.content?.map(c=>c.text).join(""));
console.log("isError:", toolResult?.isError);
session.dispose();
server.close();
