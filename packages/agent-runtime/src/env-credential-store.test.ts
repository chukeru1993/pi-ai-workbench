import { describe, expect, it } from "vitest";
import { EnvCredentialStore, reloadDotEnv } from "./env-credential-store.ts";

describe("EnvCredentialStore (B3)", () => {
  it("does not cache keys — env changes are visible immediately", async () => {
    const env: Record<string, string | undefined> = { DEEPSEEK_API_KEY: "key-v1" };
    const store = new EnvCredentialStore(env);
    expect((await store.read("deepseek"))?.key).toBe("key-v1");
    env.DEEPSEEK_API_KEY = "key-v2";
    expect((await store.read("deepseek"))?.key).toBe("key-v2");
  });

  it("runtime override wins and can be cleared", async () => {
    const env: Record<string, string | undefined> = { DEEPSEEK_API_KEY: "original" };
    const store = new EnvCredentialStore(env);
    store.setOverride("deepseek", "override");
    expect((await store.read("deepseek"))?.key).toBe("override");
    store.clearOverride("deepseek");
    expect((await store.read("deepseek"))?.key).toBe("original");
  });

  it("lists only configured providers", () => {
    const store = new EnvCredentialStore({ OPENAI_API_KEY: "x" });
    expect(store.configuredProviders()).toContain("openai");
    expect(store.configuredProviders()).not.toContain("deepseek");
  });

  it("reloadDotEnv parses key=value and updates target", () => {
    const target: Record<string, string | undefined> = { DEEPSEEK_API_KEY: "old" };
    const changed = reloadDotEnv("# comment\nDEEPSEEK_API_KEY=new-key\nPORT=3001\n", target);
    expect(target.DEEPSEEK_API_KEY).toBe("new-key");
    expect(target.PORT).toBe("3001");
    expect(changed).toContain("DEEPSEEK_API_KEY");
  });
});
