import { execFile, spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type ProviderId = "claude" | "chatgpt" | "google";
export type AuthMethod = "account" | "api_key";

export interface ProviderModelOption {
  id: string;
  label: string;
}

export interface ProviderCatalogEntry {
  id: ProviderId;
  label: string;
  vendor: string;
  cliCommand: string;
  cliExtraPaths: string[];
  cliInstallHint: string;
  keyPlaceholder: string;
  keyUrl: string;
  envVars: string[];
  defaultModel: string;
  models: ProviderModelOption[];
}

export const PROVIDER_IDS: readonly ProviderId[] = ["claude", "chatgpt", "google"];

export const PROVIDER_CATALOG: Record<ProviderId, ProviderCatalogEntry> = {
  claude: {
    id: "claude",
    label: "Claude",
    vendor: "Anthropic",
    cliCommand: "claude",
    cliExtraPaths: [join(homedir(), ".local/bin/claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude"],
    cliInstallHint: "curl -fsSL https://claude.ai/install.sh | bash",
    keyPlaceholder: "sk-ant-api03-...",
    keyUrl: "https://console.anthropic.com/settings/keys",
    envVars: ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_PROFILE", "ANTHROPIC_IDENTITY_TOKEN", "ANTHROPIC_IDENTITY_TOKEN_FILE"],
    defaultModel: "claude-opus-5-5",
    models: [
      { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
      { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6" },
      { id: "claude-opus-4-6", label: "Claude Opus 4.6" },
      { id: "claude-haiku-4-5", label: "Claude Haiku 4.5" },
    ],
  },
  chatgpt: {
    id: "chatgpt",
    label: "ChatGPT",
    vendor: "OpenAI",
    cliCommand: "codex",
    cliExtraPaths: [join(homedir(), ".npm-global/bin/codex"), "/opt/homebrew/bin/codex", "/usr/local/bin/codex"],
    cliInstallHint: "npm install -g @openai/codex",
    keyPlaceholder: "sk-proj-...",
    keyUrl: "https://platform.openai.com/api-keys",
    envVars: ["OPENAI_API_KEY"],
    defaultModel: "gpt-5.4",
    models: [
      { id: "gpt-5.4", label: "GPT-5.4" },
      { id: "gpt-5.4-mini", label: "GPT-5.4 Mini" },
      { id: "gpt-4.1", label: "GPT-4.1" },
      { id: "o3", label: "o3" },
    ],
  },
  google: {
    id: "google",
    label: "Google",
    vendor: "Gemini",
    cliCommand: "gemini",
    cliExtraPaths: ["/opt/homebrew/bin/gemini", "/usr/local/bin/gemini", join(homedir(), ".npm-global/bin/gemini")],
    cliInstallHint: "npm install -g @google/gemini-cli",
    keyPlaceholder: "AIzaSy...",
    keyUrl: "https://aistudio.google.com/apikey",
    envVars: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
    defaultModel: "gemini-2.5-pro",
    models: [
      { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro" },
      { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash" },
      { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash-Lite" },
    ],
  },
};

export interface StoredProviderConfig {
  apiKey?: string;
  model?: string;
  preferredMethod?: AuthMethod;
  googleCloudProject?: string;
}

export interface StoredAuthConfig {
  activeProvider?: ProviderId;
  providers?: Partial<Record<ProviderId, StoredProviderConfig>>;
}

export interface ProviderStatus {
  id: ProviderId;
  label: string;
  vendor: string;
  connected: boolean;
  activeMethod: AuthMethod | null;
  preferredMethod: AuthMethod | null;
  model: string;
  models: ProviderModelOption[];
  account: {
    cliInstalled: boolean;
    loggedIn: boolean;
    detail: string | null;
    installHint: string;
  };
  apiKey: {
    configured: boolean;
    source: "stored" | "env" | null;
    masked: string | null;
    keyUrl: string;
    placeholder: string;
  };
  extra: {
    googleCloudProject?: string;
  };
}

export interface LoginSession {
  id: string;
  provider: ProviderId;
  status: "pending" | "success" | "error" | "cancelled";
  message: string;
  url?: string;
  code?: string;
  startedAt: number;
}

export interface ProvidersSnapshot {
  activeProvider: ProviderId | null;
  providers: ProviderStatus[];
  login: LoginSession | null;
}

export interface ResolvedExecution {
  provider: ProviderId;
  label: string;
  method: AuthMethod;
  model: string;
  apiKey?: string;
  cliPath?: string;
  cliKind?: "antigravity" | "gemini";
  googleCloudProject?: string;
  detail: string;
}

export function isProviderId(value: unknown): value is ProviderId {
  return value === "claude" || value === "chatgpt" || value === "google";
}

export function maskSecret(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 8) return "••••";
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

/** Extracts the first OAuth/login URL and optional device code from CLI output. */
export function parseLoginHints(output: string): { url?: string; code?: string } {
  const urlMatch = output.match(/https?:\/\/[^\s"'<>)\]]+/);
  const codeMatch = output.match(/\b([A-Z0-9]{4}-[A-Z0-9]{4,5})\b/);
  return {
    ...(urlMatch ? { url: urlMatch[0].replace(/[.,;]+$/, "") } : {}),
    ...(codeMatch ? { code: codeMatch[1] } : {}),
  };
}

function defaultConfigPath(): string {
  return process.env.AGIMATOR_AUTH_FILE ?? join(homedir(), ".config/agimator/auth.json");
}

/** Finds an executable on PATH or known macOS/npm/local install locations. */
export async function findExecutable(command: string, extraPaths: string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(process.platform === "win32" ? "where" : "which", [command], { timeout: 2500 });
    const first = stdout.trim().split(/\r?\n/)[0]?.trim();
    if (first && existsSync(first)) return first;
  } catch {
    // Fall back to known locations below
  }
  for (const candidate of extraPaths) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

const ANTIGRAVITY_EXTRA_PATHS = [
  join(homedir(), ".local/bin/agy"),
  "/opt/homebrew/bin/agy",
  "/usr/local/bin/agy",
];

const ANTIGRAVITY_DEFAULT_MODELS: ProviderModelOption[] = [
  { id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" },
  { id: "gemini-4-neon-medium", label: "Gemini 4 Neon (Medium)" },
  { id: "gemini-4-carbon-medium", label: "Gemini 4 Carbon (Medium)" },
  { id: "gemini-4-hydrogen-high", label: "Gemini 4 Hydrogen (High)" },
  { id: "gemini-4-hydrogen-medium", label: "Gemini 4 Hydrogen (Medium)" },
];

/** Parses `agy models` stdout into Gemini model options for the Google provider. */
export function parseAntigravityGeminiModels(output: string): ProviderModelOption[] {
  const models: ProviderModelOption[] = [];
  for (const rawLine of output.split(/[\r\n]+/)) {
    const line = rawLine.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "").trim();
    const match = /^(gemini-\S+)\s{2,}(.+)$/.exec(line);
    if (!match) continue;
    const id = match[1]!.trim();
    const label = match[2]!.trim();
    if (id.includes("orchestrator")) continue;
    models.push({ id, label });
  }
  return models;
}

interface AccountProbeResult {
  cliInstalled: boolean;
  cliPath: string | null;
  loggedIn: boolean;
  detail: string | null;
  cliKind?: "antigravity" | "gemini";
  models?: ProviderModelOption[];
}

async function probeClaudeAccount(): Promise<AccountProbeResult> {
  const cliPath = await findExecutable(PROVIDER_CATALOG.claude.cliCommand, PROVIDER_CATALOG.claude.cliExtraPaths);
  if (cliPath) {
    try {
      const { stdout } = await execFileAsync(cliPath, ["auth", "status"], { timeout: 4000 });
      const parsed = JSON.parse(stdout.trim()) as {
        loggedIn?: boolean;
        email?: string;
        orgName?: string;
        authMethod?: string;
        subscriptionType?: string;
      };
      if (parsed.loggedIn) {
        const parts = [parsed.email, parsed.orgName].filter(Boolean);
        const detail = parts.length > 0 ? parts.join(" · ") : (parsed.authMethod ?? "Claude account");
        return { cliInstalled: true, cliPath, loggedIn: true, detail };
      }
      return { cliInstalled: true, cliPath, loggedIn: false, detail: null };
    } catch {
      return { cliInstalled: true, cliPath, loggedIn: false, detail: null };
    }
  }
  return { cliInstalled: false, cliPath: null, loggedIn: false, detail: null };
}

async function probeChatGptAccount(): Promise<AccountProbeResult> {
  const cliPath = await findExecutable(PROVIDER_CATALOG.chatgpt.cliCommand, PROVIDER_CATALOG.chatgpt.cliExtraPaths);
  if (!cliPath) return { cliInstalled: false, cliPath: null, loggedIn: false, detail: null };
  try {
    const { stdout, stderr } = await execFileAsync(cliPath, ["login", "status"], { timeout: 4000 });
    const combined = `${stdout}\n${stderr}`.trim();
    const match = combined.match(/Logged in(?:\s+using\s+(.+))?/i);
    if (match) {
      const detail = match[1]?.trim() ? `${match[1].trim()} account` : "ChatGPT account";
      return { cliInstalled: true, cliPath, loggedIn: true, detail };
    }
    return { cliInstalled: true, cliPath, loggedIn: false, detail: null };
  } catch {
    return { cliInstalled: true, cliPath, loggedIn: false, detail: null };
  }
}

function detectLocalGoogleCloudProject(): string | undefined {
  const geminiEnvPath = join(homedir(), ".gemini", ".env");
  if (existsSync(geminiEnvPath)) {
    try {
      const content = readFileSync(geminiEnvPath, "utf8");
      const match = /^\s*(?:export\s+)?GOOGLE_CLOUD_PROJECT(?:_ID)?\s*=\s*["']?([^"'\s#]+)["']?/m.exec(content);
      if (match?.[1]) return match[1].trim();
    } catch {
      // Ignore unreadable file
    }
  }
  const gcloudConfigPath = join(homedir(), ".config", "gcloud", "configurations", "config_default");
  if (existsSync(gcloudConfigPath)) {
    try {
      const content = readFileSync(gcloudConfigPath, "utf8");
      const match = /^\s*project\s*=\s*(\S+)/m.exec(content);
      if (match?.[1]) return match[1].trim();
    } catch {
      // Ignore unreadable file
    }
  }
  return undefined;
}

async function probeGoogleAccount(): Promise<AccountProbeResult> {
  // Prefer Google Antigravity CLI (`agy`) when installed & signed in — works directly with Google account quota without needing GOOGLE_CLOUD_PROJECT.
  const agyPath = await findExecutable("agy", ANTIGRAVITY_EXTRA_PATHS);
  if (agyPath) {
    try {
      const { stdout } = await execFileAsync(agyPath, ["usage", "--json"], { timeout: 6000 });
      const parsed = JSON.parse(stdout.trim()) as {
        status?: string;
        command?: {
          data?: {
            groups?: Array<{
              name?: string;
              buckets?: Array<{ id?: string; remaining_fraction?: number }>;
            }>;
          };
        };
      };
      if (parsed.status === "SUCCESS") {
        const geminiGroup = parsed.command?.data?.groups?.find((g) => /gemini/i.test(g.name ?? ""));
        const weekly = geminiGroup?.buckets?.find((b) => b.id?.includes("weekly"));
        const pct = typeof weekly?.remaining_fraction === "number" ? Math.round(weekly.remaining_fraction * 100) : null;
        const detail = pct !== null ? `Antigravity · ${pct}% weekly` : "Antigravity";
        let models = ANTIGRAVITY_DEFAULT_MODELS;
        try {
          const modelsOut = await execFileAsync(agyPath, ["models"], { timeout: 6000 });
          const discovered = parseAntigravityGeminiModels(modelsOut.stdout);
          if (discovered.length > 0) models = discovered;
        } catch {
          // Use default Antigravity Gemini model list
        }
        return { cliInstalled: true, cliPath: agyPath, loggedIn: true, detail, cliKind: "antigravity", models };
      }
    } catch {
      // Fall through to Gemini CLI probe below
    }
  }

  const cliPath = await findExecutable(PROVIDER_CATALOG.google.cliCommand, PROVIDER_CATALOG.google.cliExtraPaths);
  const geminiDir = join(homedir(), ".gemini");
  const oauthPath = join(geminiDir, "oauth_creds.json");
  const accountsPath = join(geminiDir, "google_accounts.json");
  let loggedIn = false;
  let detail: string | null = null;
  if (existsSync(oauthPath)) {
    try {
      const raw = readFileSync(oauthPath, "utf8").trim();
      const creds = JSON.parse(raw) as Record<string, unknown>;
      if (creds && (typeof creds.refresh_token === "string" || typeof creds.access_token === "string")) {
        loggedIn = true;
      }
    } catch {
      loggedIn = false;
    }
  }
  if (loggedIn && existsSync(accountsPath)) {
    try {
      const accounts = JSON.parse(readFileSync(accountsPath, "utf8")) as { active?: string };
      if (typeof accounts.active === "string" && accounts.active.trim()) {
        detail = accounts.active.trim();
      }
    } catch {
      // Ignore malformed accounts file
    }
  }
  if (loggedIn && !detail) detail = "Google account";
  if (cliPath && loggedIn) {
    return { cliInstalled: true, cliPath, loggedIn: true, detail, cliKind: "gemini" };
  }
  if (agyPath) {
    return { cliInstalled: true, cliPath: agyPath, loggedIn: false, detail: null, cliKind: "antigravity", models: ANTIGRAVITY_DEFAULT_MODELS };
  }
  return { cliInstalled: Boolean(cliPath), cliPath, loggedIn: false, detail: null, cliKind: "gemini" };
}

export interface ProviderAuthOptions {
  configPath?: string;
  onChange?: (snapshot: ProvidersSnapshot) => void;
  /** Disables probing local CLIs (useful in isolated unit tests). */
  skipCliProbes?: boolean;
}

/**
 * Manages provider authentication, account OAuth flows, API key persistence,
 * and active provider/model selection across Claude, ChatGPT, and Google.
 */
export class ProviderAuthManager {
  private readonly configPath: string;
  private readonly onChange?: (snapshot: ProvidersSnapshot) => void;
  private readonly skipCliProbes: boolean;
  private config: StoredAuthConfig;
  private probes: Partial<Record<ProviderId, AccountProbeResult>> = {};
  private probeTime = 0;
  private activeLogin: LoginSession | null = null;
  private loginChild: ChildProcess | null = null;

  constructor(options: ProviderAuthOptions = {}) {
    this.configPath = options.configPath ?? defaultConfigPath();
    this.onChange = options.onChange;
    this.skipCliProbes = options.skipCliProbes ?? false;
    this.config = this.readConfig();
  }

  private readConfig(): StoredAuthConfig {
    if (!existsSync(this.configPath)) return {};
    try {
      const parsed = JSON.parse(readFileSync(this.configPath, "utf8")) as StoredAuthConfig;
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  private writeConfig(): void {
    const dir = dirname(this.configPath);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(this.configPath, `${JSON.stringify(this.config, null, 2)}\n`, { mode: 0o600 });
    try {
      chmodSync(this.configPath, 0o600);
    } catch {
      // Ignore chmod issues on platforms that don't support POSIX modes
    }
  }

  private providerConfig(id: ProviderId): StoredProviderConfig {
    return this.config.providers?.[id] ?? {};
  }

  private setProviderConfig(id: ProviderId, patch: Partial<StoredProviderConfig>): void {
    this.config.providers ??= {};
    const next: StoredProviderConfig = { ...(this.config.providers[id] ?? {}), ...patch };
    for (const key of Object.keys(next) as Array<keyof StoredProviderConfig>) {
      if (next[key] === undefined) delete next[key];
    }
    this.config.providers[id] = next;
    this.writeConfig();
  }

  private envApiKey(id: ProviderId): { value: string | null; hasProfile: boolean } {
    const entry = PROVIDER_CATALOG[id];
    for (const name of entry.envVars) {
      const value = process.env[name]?.trim();
      if (value) return { value, hasProfile: name !== "ANTHROPIC_API_KEY" && name !== "OPENAI_API_KEY" && name !== "GEMINI_API_KEY" && name !== "GOOGLE_API_KEY" };
    }
    if (id === "claude" && existsSync(join(homedir(), ".config/anthropic"))) {
      return { value: null, hasProfile: true };
    }
    return { value: null, hasProfile: false };
  }

  async refresh(force = false): Promise<ProvidersSnapshot> {
    if (!this.skipCliProbes && (force || Date.now() - this.probeTime > 4000)) {
      const [claude, chatgpt, google] = await Promise.all([
        probeClaudeAccount(),
        probeChatGptAccount(),
        probeGoogleAccount(),
      ]);
      this.probes = { claude, chatgpt, google };
      this.probeTime = Date.now();
    }
    return this.snapshot();
  }

  snapshot(): ProvidersSnapshot {
    const providers = PROVIDER_IDS.map((id) => this.statusFor(id));
    const preferred = this.config.activeProvider;
    const preferredConnected = preferred ? providers.find((p) => p.id === preferred && p.connected) : undefined;
    const firstConnected = providers.find((p) => p.connected);
    const activeProvider = preferredConnected?.id ?? firstConnected?.id ?? preferred ?? null;
    return {
      activeProvider: activeProvider && providers.some((p) => p.id === activeProvider && p.connected) ? activeProvider : null,
      providers,
      login: this.activeLogin,
    };
  }

  private statusFor(id: ProviderId): ProviderStatus {
    const entry = PROVIDER_CATALOG[id];
    const stored = this.providerConfig(id);
    const probe = this.probes[id] ?? { cliInstalled: false, cliPath: null, loggedIn: false, detail: null };
    const envKey = this.envApiKey(id);
    const storedKey = stored.apiKey?.trim() || null;
    const apiConfigured = Boolean(storedKey || envKey.value || envKey.hasProfile);
    const apiSource: "stored" | "env" | null = storedKey ? "stored" : (envKey.value || envKey.hasProfile ? "env" : null);
    const masked = storedKey ? maskSecret(storedKey) : (envKey.value ? maskSecret(envKey.value) : (envKey.hasProfile ? "Env profile" : null));

    const accountReady = probe.loggedIn;
    const preferred = stored.preferredMethod ?? null;
    let activeMethod: AuthMethod | null = null;
    if (preferred === "api_key" && apiConfigured) activeMethod = "api_key";
    else if (preferred === "account" && accountReady) activeMethod = "account";
    else if (accountReady) activeMethod = "account";
    else if (apiConfigured) activeMethod = "api_key";

    const googleCloudProject =
      stored.googleCloudProject ??
      process.env.GOOGLE_CLOUD_PROJECT ??
      process.env.GOOGLE_CLOUD_PROJECT_ID ??
      detectLocalGoogleCloudProject();

    const useAntigravityModels = id === "google" && probe.cliKind === "antigravity" && activeMethod !== "api_key";
    const models = useAntigravityModels
      ? (probe.models && probe.models.length > 0 ? probe.models : ANTIGRAVITY_DEFAULT_MODELS)
      : entry.models;
    const storedModel = stored.model?.trim() || "";
    const resolvedModel =
      storedModel && (!useAntigravityModels || models.some((m) => m.id === storedModel))
        ? storedModel
        : (models[0]?.id ?? entry.defaultModel);

    return {
      id,
      label: entry.label,
      vendor: useAntigravityModels ? "Antigravity" : entry.vendor,
      connected: activeMethod !== null,
      activeMethod,
      preferredMethod: preferred,
      model: resolvedModel,
      models,
      account: {
        cliInstalled: probe.cliInstalled,
        loggedIn: probe.loggedIn,
        detail: probe.detail,
        installHint: entry.cliInstallHint,
      },
      apiKey: {
        configured: apiConfigured,
        source: apiSource,
        masked,
        keyUrl: entry.keyUrl,
        placeholder: entry.keyPlaceholder,
      },
      extra: id === "google" && googleCloudProject ? { googleCloudProject } : {},
    };
  }

  /** Resolves the active provider, auth method, credentials, and model for a chat turn. */
  async resolveExecution(): Promise<ResolvedExecution | null> {
    let snap = this.snapshot();
    if (!snap.activeProvider || (!this.skipCliProbes && this.probeTime === 0)) {
      snap = await this.refresh(false);
    }
    if (!snap.activeProvider) return null;
    const status = snap.providers.find((p) => p.id === snap.activeProvider);
    if (!status || !status.connected || !status.activeMethod) return null;
    const stored = this.providerConfig(status.id);
    const probe = this.probes[status.id];

    if (status.activeMethod === "account") {
      if (!probe?.cliPath) return null;
      return {
        provider: status.id,
        label: status.label,
        method: "account",
        model: status.model,
        cliPath: probe.cliPath,
        ...(probe.cliKind ? { cliKind: probe.cliKind } : {}),
        googleCloudProject: status.extra.googleCloudProject,
        detail: probe.detail ? `${status.label} (${probe.detail})` : `${status.label} account`,
      };
    }

    const envKey = this.envApiKey(status.id);
    const apiKey = stored.apiKey?.trim() || envKey.value || undefined;
    return {
      provider: status.id,
      label: status.label,
      method: "api_key",
      model: status.model,
      apiKey,
      detail: `${status.model}`,
    };
  }

  private notify(): void {
    this.onChange?.(this.snapshot());
  }

  async selectProvider(
    provider: ProviderId,
    options: { model?: string; preferredMethod?: AuthMethod; googleCloudProject?: string } = {},
  ): Promise<ProvidersSnapshot> {
    this.config.activeProvider = provider;
    const patch: Partial<StoredProviderConfig> = {};
    if (options.model !== undefined) patch.model = options.model.trim() || undefined;
    if (options.preferredMethod !== undefined) patch.preferredMethod = options.preferredMethod;
    if (options.googleCloudProject !== undefined) patch.googleCloudProject = options.googleCloudProject.trim() || undefined;
    this.setProviderConfig(provider, patch);
    await this.refresh(false);
    this.notify();
    return this.snapshot();
  }

  async saveApiKey(provider: ProviderId, apiKey: string, model?: string): Promise<ProvidersSnapshot> {
    const trimmed = apiKey.trim();
    if (!trimmed) throw new Error("API key cannot be empty");
    this.config.activeProvider = provider;
    this.setProviderConfig(provider, {
      apiKey: trimmed,
      preferredMethod: "api_key",
      ...(model !== undefined ? { model: model.trim() || undefined } : {}),
    });
    await this.refresh(false);
    this.notify();
    return this.snapshot();
  }

  async removeApiKey(provider: ProviderId): Promise<ProvidersSnapshot> {
    const current = this.providerConfig(provider);
    this.setProviderConfig(provider, {
      apiKey: undefined,
      preferredMethod: current.preferredMethod === "api_key" ? undefined : current.preferredMethod,
    });
    await this.refresh(false);
    this.notify();
    return this.snapshot();
  }

  async logoutAccount(provider: ProviderId): Promise<ProvidersSnapshot> {
    await this.refresh(true);
    const probe = this.probes[provider];
    if (provider === "claude" && probe?.cliPath) {
      await execFileAsync(probe.cliPath, ["auth", "logout"], { timeout: 6000 }).catch(() => undefined);
    } else if (provider === "chatgpt" && probe?.cliPath) {
      await execFileAsync(probe.cliPath, ["logout"], { timeout: 6000 }).catch(() => undefined);
    } else if (provider === "google" && probe?.cliKind !== "antigravity") {
      const oauthPath = join(homedir(), ".gemini/oauth_creds.json");
      if (existsSync(oauthPath)) rmSync(oauthPath, { force: true });
    }
    const current = this.providerConfig(provider);
    if (current.preferredMethod === "account") {
      this.setProviderConfig(provider, { preferredMethod: undefined });
    }
    await this.refresh(true);
    this.notify();
    return this.snapshot();
  }

  cancelLogin(): ProvidersSnapshot {
    if (this.loginChild) {
      this.loginChild.kill("SIGTERM");
      this.loginChild = null;
    }
    if (this.activeLogin && this.activeLogin.status === "pending") {
      this.activeLogin = { ...this.activeLogin, status: "cancelled", message: "Sign-in cancelled." };
    }
    this.notify();
    return this.snapshot();
  }

  /**
   * Starts the browser OAuth sign-in flow for a provider using its official CLI.
   * Returns immediately with a pending LoginSession; progress and completion are
   * broadcast via `onChange`.
   */
  async startAccountLogin(provider: ProviderId, options: { forceSwitch?: boolean } = {}): Promise<ProvidersSnapshot> {
    this.cancelLogin();
    await this.refresh(true);
    const entry = PROVIDER_CATALOG[provider];
    const probe = this.probes[provider];

    if (!probe?.cliPath) {
      this.activeLogin = {
        id: `login_${Date.now().toString(36)}`,
        provider,
        status: "error",
        message: `${entry.label} CLI (${entry.cliCommand}) is not installed. Install it with \`${entry.cliInstallHint}\`, or paste an API key below.`,
        startedAt: Date.now(),
      };
      this.notify();
      return this.snapshot();
    }

    // If already logged in and not forcing a switch, just activate it right away.
    if (probe.loggedIn && !options.forceSwitch) {
      this.config.activeProvider = provider;
      this.setProviderConfig(provider, { preferredMethod: "account" });
      this.activeLogin = {
        id: `login_${Date.now().toString(36)}`,
        provider,
        status: "success",
        message: `Connected to ${entry.label}${probe.detail ? ` (${probe.detail})` : ""}.`,
        startedAt: Date.now(),
      };
      this.notify();
      return this.snapshot();
    }

    if (provider === "google" && probe.cliKind === "antigravity") {
      this.activeLogin = {
        id: `login_${Date.now().toString(36)}`,
        provider,
        status: "error",
        message: "Run `agy` in a terminal to sign in or switch your Antigravity Google account, then click Refresh.",
        startedAt: Date.now(),
      };
      this.notify();
      return this.snapshot();
    }

    const sessionId = `login_${Date.now().toString(36)}`;
    this.activeLogin = {
      id: sessionId,
      provider,
      status: "pending",
      message: `Opening ${entry.label} sign-in in your browser…`,
      startedAt: Date.now(),
    };
    this.notify();

    let args: string[];
    const env: NodeJS.ProcessEnv = { ...process.env };
    let tempSettingsFile: string | null = null;

    if (provider === "claude") {
      args = ["auth", "login"];
    } else if (provider === "chatgpt") {
      args = ["login"];
    } else {
      // Google Gemini CLI: clear cached creds when switching, force oauth-personal, and trigger OAuth flow
      const oauthPath = join(homedir(), ".gemini/oauth_creds.json");
      if (options.forceSwitch && existsSync(oauthPath)) {
        rmSync(oauthPath, { force: true });
      }
      tempSettingsFile = join(tmpdir(), `agimator-gemini-login-${sessionId}.json`);
      writeFileSync(tempSettingsFile, JSON.stringify({ security: { auth: { selectedType: "oauth-personal" } } }), { mode: 0o600 });
      env.GEMINI_CLI_SYSTEM_SETTINGS_PATH = tempSettingsFile;
      const gcp = this.providerConfig("google").googleCloudProject;
      if (gcp) env.GOOGLE_CLOUD_PROJECT = gcp;
      args = ["-p", "Reply with OK"];
    }

    const child = spawn(probe.cliPath, args, {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.loginChild = child;

    let buffer = "";
    const handleChunk = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      if (!this.activeLogin || this.activeLogin.id !== sessionId) return;
      const hints = parseLoginHints(buffer);
      const changed = (hints.url && hints.url !== this.activeLogin.url) || (hints.code && hints.code !== this.activeLogin.code);
      if (changed) {
        this.activeLogin = {
          ...this.activeLogin,
          ...(hints.url ? { url: hints.url } : {}),
          ...(hints.code ? { code: hints.code } : {}),
          message: hints.code
            ? `Finish signing in to ${entry.label} in your browser (code: ${hints.code}).`
            : `Finish signing in to ${entry.label} in your browser…`,
        };
        this.notify();
      }
    };

    child.stdout?.on("data", handleChunk);
    child.stderr?.on("data", handleChunk);

    child.on("error", (error) => {
      if (tempSettingsFile) rmSync(tempSettingsFile, { force: true });
      if (this.loginChild === child) this.loginChild = null;
      if (!this.activeLogin || this.activeLogin.id !== sessionId) return;
      this.activeLogin = {
        ...this.activeLogin,
        status: "error",
        message: `Could not launch ${entry.cliCommand}: ${error.message}`,
      };
      this.notify();
    });

    child.on("close", (code) => {
      if (tempSettingsFile) rmSync(tempSettingsFile, { force: true });
      if (this.loginChild === child) this.loginChild = null;
      if (!this.activeLogin || this.activeLogin.id !== sessionId || this.activeLogin.status === "cancelled") return;
      void this.finishLogin(sessionId, provider, code, buffer);
    });

    return this.snapshot();
  }

  private async finishLogin(sessionId: string, provider: ProviderId, exitCode: number | null, output: string): Promise<void> {
    await this.refresh(true);
    if (!this.activeLogin || this.activeLogin.id !== sessionId) return;
    const entry = PROVIDER_CATALOG[provider];
    const probe = this.probes[provider];

    if (probe?.loggedIn) {
      this.config.activeProvider = provider;
      this.setProviderConfig(provider, { preferredMethod: "account" });
      this.activeLogin = {
        ...this.activeLogin,
        status: "success",
        message: `Signed in to ${entry.label}${probe.detail ? ` (${probe.detail})` : ""}!`,
      };
      this.notify();
      return;
    }

    const cleanOutput = output
      .replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "")
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .slice(-3)
      .join(" ");

    this.activeLogin = {
      ...this.activeLogin,
      status: "error",
      message: cleanOutput || `${entry.label} sign-in did not complete (exit ${exitCode ?? "unknown"}).`,
    };
    this.notify();
  }
}
