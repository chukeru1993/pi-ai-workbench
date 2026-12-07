/**
 * In-memory credential store backed by environment variables.
 *
 * Why: Pi's default file-backed credential store uses proper-lockfile on
 * auth.json. Under WorkBuddy's sandbox that lock write is denied, which makes
 * every model call fail with "Credential store read failed ... auth.json.lock".
 * Providing our own CredentialStore avoids all filesystem locking, keeps keys
 * in process memory only, and is structurally compatible with Pi's
 * `CredentialStore` interface (no Pi type import needed).
 *
 * B3: keys are NEVER cached. Each read() resolves from runtime overrides or
 * the live process.env, so rotating a key (via .env reload + refresh API, or
 * a runtime override) takes effect on the next model request without restart.
 */
const PROVIDER_ENV: Record<string, string> = {
  deepseek: "DEEPSEEK_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GOOGLE_API_KEY",
};

type Credential =
  | { type: "api_key"; key?: string; env?: Record<string, string> }
  | { type: "oauth"; refresh: string; access: string; expires: number; [key: string]: unknown };

export class EnvCredentialStore {
  /** Runtime overrides win over process.env. Used by the refresh/set APIs. */
  private readonly overrides = new Map<string, Credential>();

  constructor(private readonly env: Record<string, string | undefined> = process.env) {}

  private envVarFor(providerId: string): string {
    return PROVIDER_ENV[providerId] ?? `${providerId.toUpperCase()}_API_KEY`;
  }

  /** Explicitly set a runtime credential (never persisted to disk). */
  setOverride(providerId: string, key: string): void {
    this.overrides.set(providerId, { type: "api_key", key });
  }

  clearOverride(providerId: string): void {
    this.overrides.delete(providerId);
  }

  configuredProviders(): string[] {
    const providers = new Set([...Object.keys(PROVIDER_ENV), ...this.overrides.keys()]);
    return [...providers].filter((providerId) => {
      if (this.overrides.has(providerId)) return true;
      return Boolean(this.env[this.envVarFor(providerId)]);
    });
  }

  async read(providerId: string): Promise<Credential | undefined> {
    const override = this.overrides.get(providerId);
    if (override) return override;
    const key = this.env[this.envVarFor(providerId)];
    if (!key) return undefined;
    return { type: "api_key", key };
  }

  async list(): Promise<readonly { providerId: string; type: Credential["type"] }[]> {
    return this.configuredProviders().map((providerId) => ({ providerId, type: "api_key" as const }));
  }

  async modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
  ): Promise<Credential | undefined> {
    const next = await fn(await this.read(providerId));
    if (next) this.overrides.set(providerId, next);
    return next;
  }

  async delete(providerId: string): Promise<void> {
    this.overrides.delete(providerId);
  }
}

/**
 * Parse a dotenv file into process.env without restarting the process.
 * Returns the names of the variables that changed. Existing values are
 * overwritten so key rotation takes effect immediately.
 */
export function reloadDotEnv(content: string, target: Record<string, string | undefined> = process.env): string[] {
  const changed: string[] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    const [, name, rawValue] = match;
    const value = rawValue.replace(/^["']|["']$/g, "").trim();
    if (target[name] !== value) {
      target[name] = value;
      changed.push(name);
    }
  }
  return changed;
}
