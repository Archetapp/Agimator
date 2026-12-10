import { useEffect, useState, type ReactElement } from "react";
import { Icon } from "./icons.js";
import {
  cancelProviderLogin,
  connectBridge,
  logoutProviderAccount,
  refreshProviders,
  removeProviderKey,
  saveProviderKey,
  selectProvider,
  startProviderLogin,
  toast,
  updateDock,
  useStudio,
  type ProviderId,
  type ProviderStatus,
} from "./store.js";

export const PROVIDER_META: Record<ProviderId, { color: string; short: string; tagline: string }> = {
  claude: { color: "#d97757", short: "C", tagline: "Anthropic · Claude account or API key" },
  chatgpt: { color: "#10a37f", short: "G", tagline: "OpenAI · ChatGPT account or API key" },
  google: { color: "#4285f4", short: "G", tagline: "Google · Google account or Gemini API key" },
};

function ProviderBrandDot({ provider, size = 18 }: { provider: ProviderId; size?: number }): ReactElement {
  const meta = PROVIDER_META[provider];
  return (
    <span
      className={`provider-dot provider-${provider}`}
      style={{ width: size, height: size, background: meta.color }}
      aria-hidden="true"
    >
      {provider === "claude" ? "✦" : provider === "chatgpt" ? "◎" : "◆"}
    </span>
  );
}

/** Shown in the Agent Dock when hosted Studio (agimator.com/studio) is in Browser Sandbox mode. */
function SandboxBridgeCard({ onClose }: { onClose?: () => void }): ReactElement {
  const { connection } = useStudio();
  const [urlInput, setUrlInput] = useState(connection.url || "http://127.0.0.1:4142");

  useEffect(() => {
    setUrlInput(connection.url || "http://127.0.0.1:4142");
  }, [connection.url]);

  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        agimator: {
          command: "npx",
          args: ["-y", "agimator", "mcp"],
          env: { BBA_EDITOR_URL: urlInput || "http://127.0.0.1:4142" },
        },
      },
    },
    null,
    2,
  );

  return (
    <div className="provider-quick-card">
      <div className="provider-quick-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
        <div>
          <b>Connect local bridge for AI &amp; MCP</b>
          <span className="note" style={{ display: "block", marginTop: 2 }}>
            Claude, ChatGPT, and Google sign-in run locally so your credentials and repo never leave your machine.
          </span>
        </div>
        {onClose ? (
          <button type="button" className="provider-mini-btn" onClick={onClose}>
            Done
          </button>
        ) : null}
      </div>

      <div className="bridge-cmd" style={{ marginTop: 8 }}>
        <code>npx agimator studio</code>
        <button
          type="button"
          className="bridge-mini"
          onClick={() => {
            void navigator.clipboard?.writeText("npx agimator studio");
            toast("Copied npx agimator studio");
          }}
        >
          Copy
        </button>
      </div>

      <form
        className="bridge-form"
        onSubmit={(e) => {
          e.preventDefault();
          void connectBridge(urlInput);
        }}
      >
        <input
          type="url"
          className="bridge-input"
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          placeholder="http://127.0.0.1:4142"
        />
        <button type="submit" className="bridge-btn primary" disabled={connection.connecting}>
          {connection.connecting ? "…" : "Connect"}
        </button>
      </form>

      {connection.error ? <div className="bridge-error">{connection.error}</div> : null}

      <div className="bridge-footer" style={{ marginTop: 8, paddingTop: 8 }}>
        <span className="note" style={{ fontSize: 11 }}>Or wire Claude Code / Cursor via MCP:</span>
        <button
          type="button"
          className="bridge-mini"
          onClick={() => {
            void navigator.clipboard?.writeText(mcpSnippet);
            toast("Copied .mcp.json config");
          }}
        >
          Copy .mcp.json
        </button>
      </div>
    </div>
  );
}

/** Compact header button in the Agent Dock to inspect or switch the active provider. */
export function ProviderTrigger({ compact = false }: { compact?: boolean }): ReactElement {
  const { dock, connection } = useStudio();
  const isSandbox = connection.mode === "sandbox";
  const active = dock.provider ? dock.providers.find((p) => p.id === dock.provider) : undefined;
  return (
    <button
      type="button"
      className={`provider-trigger${compact ? " compact" : ""}${dock.authOpen ? " on" : ""}${active ? " connected" : ""}`}
      title={
        isSandbox
          ? "Connect local Agimator bridge (`npx agimator studio`) to sign in with Claude, ChatGPT, or Google"
          : active
            ? `${active.label} · ${active.model} — click to switch provider or model`
            : "Switch AI provider or manage sign-in (Claude, ChatGPT, Google)"
      }
      onClick={() => updateDock({ authOpen: !dock.authOpen })}
    >
      {isSandbox ? (
        <>
          <span className="bridge-dot" />
          <span className="provider-trigger-text">
            <b>Connect bridge</b>
            {!compact ? <span className="muted">Local AI &amp; MCP</span> : null}
          </span>
        </>
      ) : active ? (
        <>
          <ProviderBrandDot provider={active.id} size={compact ? 13 : 15} />
          <span className="provider-trigger-text">
            {!compact ? <b>{active.label}</b> : null}
            <span className={compact ? "provider-model-name" : "muted"}>{active.model}</span>
          </span>
        </>
      ) : (
        <>
          <span className="provider-status-dot off" />
          <span className="provider-trigger-text">
            <b>{dock.providersLoading ? "Checking…" : "Sign in"}</b>
            {!compact ? <span className="muted">Claude · ChatGPT · Google</span> : null}
          </span>
        </>
      )}
      <span className={`provider-chevron${dock.authOpen ? " open" : ""}`}>
        <Icon name="chevronDown" size={11} />
      </span>
    </button>
  );
}

/** Inline quick-connect footer shown when no provider is signed in yet. */
export function ProviderQuickConnect({ onPick }: { onPick: (provider: ProviderId) => void }): ReactElement {
  const { dock, connection } = useStudio();
  if (connection.mode === "sandbox") {
    return <SandboxBridgeCard />;
  }
  const providers: ProviderId[] = ["claude", "chatgpt", "google"];
  return (
    <div className="provider-quick-card">
      <div className="provider-quick-head">
        <b>Sign in to an AI provider</b>
        <span className="note">Connect Claude, ChatGPT, or Google in one click — no restart needed.</span>
      </div>
      <div className="provider-quick-grid">
        {providers.map((id) => {
          const info = dock.providers.find((p) => p.id === id);
          const label = info?.label ?? (id === "claude" ? "Claude" : id === "chatgpt" ? "ChatGPT" : "Google");
          const canBrowserLogin = info?.account.cliInstalled ?? false;
          return (
            <button
              key={id}
              type="button"
              className="provider-quick-btn"
              onClick={() => {
                onPick(id);
                updateDock({ authOpen: true });
                if (canBrowserLogin && !info?.account.loggedIn) {
                  void startProviderLogin(id);
                }
              }}
            >
              <ProviderBrandDot provider={id} size={18} />
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Full provider switcher & sign-in drawer rendered inside the Agent Dock. */
export function ProviderAuthPanel({
  initialProvider,
  onClose,
}: {
  initialProvider?: ProviderId | null;
  onClose: () => void;
}): ReactElement {
  const { dock, connection } = useStudio();
  const [selectedId, setSelectedId] = useState<ProviderId>(initialProvider ?? dock.provider ?? "claude");
  const [keyInput, setKeyInput] = useState("");
  const [gcpInput, setGcpInput] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (initialProvider) setSelectedId(initialProvider);
  }, [initialProvider]);

  useEffect(() => {
    if (connection.mode === "sandbox") return;
    if (dock.providers.length === 0 && !dock.providersLoading) {
      void refreshProviders(false);
    }
  }, [connection.mode, dock.providers.length, dock.providersLoading]);

  if (connection.mode === "sandbox") {
    return (
      <div className="provider-panel">
        <SandboxBridgeCard onClose={onClose} />
      </div>
    );
  }

  const selected: ProviderStatus | undefined =
    dock.providers.find((p) => p.id === selectedId) ?? dock.providers[0];

  useEffect(() => {
    setKeyInput("");
    setGcpInput(selected?.extra.googleCloudProject ?? "");
  }, [selected?.id, selected?.extra.googleCloudProject]);

  const loginForSelected = dock.login && dock.login.provider === selectedId ? dock.login : null;
  const isPending = dock.login?.status === "pending";

  const handleCardClick = (provider: ProviderStatus) => {
    setSelectedId(provider.id);
    if (provider.connected && dock.provider !== provider.id) {
      void selectProvider(provider.id).then((ok) => {
        if (ok) toast(`Switched to ${provider.label}`);
      });
    }
  };

  const handleSaveKey = async () => {
    if (!selected || !keyInput.trim() || savingKey) return;
    setSavingKey(true);
    try {
      const ok = await saveProviderKey(selected.id, keyInput.trim());
      if (ok) setKeyInput("");
    } finally {
      setSavingKey(false);
    }
  };

  const handleSaveGcp = async () => {
    if (!selected) return;
    const ok = await selectProvider("google", { googleCloudProject: gcpInput.trim() });
    if (ok) toast(gcpInput.trim() ? `Saved Google Cloud Project: ${gcpInput.trim()}` : "Cleared Google Cloud Project");
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshProviders(true);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="provider-panel">
      {dock.providersError ? (
        <div className="provider-login-banner error">
          <div className="provider-login-msg">{dock.providersError}</div>
          <div className="provider-login-actions">
            <button type="button" className="button quiet sm" disabled={refreshing} onClick={() => void handleRefresh()}>
              Retry
            </button>
          </div>
        </div>
      ) : null}

      {dock.providers.length === 0 && !dock.providersError ? (
        <div className="note" style={{ padding: "6px 2px" }}>
          Checking Claude, ChatGPT, and Google sign-in status…
        </div>
      ) : null}

      {/* 3-Provider Selector Strip */}
      {dock.providers.length > 0 ? (
        <>
          <div className="provider-strip-head">
            <span className="note">Pick a provider to use or sign in</span>
            <span className="spacer" />
            <button
              type="button"
              className="provider-mini-btn"
              title="Re-check Claude, ChatGPT, and Google sign-in status"
              disabled={refreshing}
              onClick={() => void handleRefresh()}
            >
              <Icon name="refresh" size={11} /> {refreshing ? "Checking…" : "Refresh"}
            </button>
            <button type="button" className="provider-mini-btn" onClick={onClose}>
              Done
            </button>
          </div>
          <div className="provider-cards">
            {dock.providers.map((provider) => {
              const isSelected = provider.id === selectedId;
              const isActive = provider.id === dock.provider && provider.connected;
              return (
                <button
                  key={provider.id}
                  type="button"
                  className={`provider-card${isSelected ? " selected" : ""}${isActive ? " active" : ""}`}
                  onClick={() => handleCardClick(provider)}
                >
                  <div className="provider-card-top">
                    <ProviderBrandDot provider={provider.id} size={18} />
                    <span className={`provider-status-dot${provider.connected ? " on" : " off"}`} />
                  </div>
                  <b className="provider-card-name">{provider.label}</b>
                  <span className="provider-card-meta">
                    {isActive ? "Active" : provider.connected ? "Ready" : "Sign in"}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      ) : null}

      {selected ? (
        <div className="provider-detail">
          {/* Active OAuth login banner */}
          {loginForSelected ? (
            <div className={`provider-login-banner ${loginForSelected.status}`}>
              <div className="provider-login-msg">{loginForSelected.message}</div>
              {loginForSelected.code ? (
                <div className="provider-login-code">
                  Code: <code>{loginForSelected.code}</code>
                </div>
              ) : null}
              <div className="provider-login-actions">
                {loginForSelected.url ? (
                  <a className="button quiet sm" href={loginForSelected.url} target="_blank" rel="noreferrer">
                    Open sign-in page <Icon name="external" size={11} />
                  </a>
                ) : null}
                {loginForSelected.status === "pending" ? (
                  <button type="button" className="button quiet sm" onClick={() => void cancelProviderLogin()}>
                    Cancel
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Option 1: Account Sign-In (OAuth via CLI) */}
          <div className="provider-section">
            <div className="provider-section-head">
              <b>Account sign-in</b>
              {selected.account.loggedIn ? (
                <span className="provider-badge ok">Signed in</span>
              ) : selected.account.cliInstalled ? (
                <span className="provider-badge">Browser OAuth</span>
              ) : (
                <span className="provider-badge">CLI optional</span>
              )}
            </div>

            {selected.account.loggedIn ? (
              <div className="provider-connected-box">
                <div className="provider-connected-info">
                  <span className="provider-account-detail">{selected.account.detail ?? `${selected.label} account`}</span>
                  <span className="note">Uses your {selected.label} subscription directly</span>
                </div>
                <div className="provider-btn-row">
                  {!(dock.provider === selected.id && selected.activeMethod === "account") ? (
                    <button
                      type="button"
                      className="button agent-apply sm"
                      onClick={() => void selectProvider(selected.id, { preferredMethod: "account" })}
                    >
                      Use account
                    </button>
                  ) : (
                    <span className="provider-in-use">
                      <Icon name="check" size={11} /> In use
                    </span>
                  )}
                  <button
                    type="button"
                    className="button quiet sm"
                    disabled={isPending}
                    onClick={() => void startProviderLogin(selected.id, true)}
                  >
                    Switch
                  </button>
                  <button
                    type="button"
                    className="button quiet sm"
                    onClick={() => void logoutProviderAccount(selected.id)}
                  >
                    Sign out
                  </button>
                </div>
              </div>
            ) : selected.account.cliInstalled ? (
              <div className="provider-action-stack">
                <button
                  type="button"
                  className="button agent-apply provider-oauth-btn"
                  disabled={isPending}
                  onClick={() => void startProviderLogin(selected.id)}
                >
                  <ProviderBrandDot provider={selected.id} size={15} />
                  {isPending && dock.login?.provider === selected.id
                    ? `Waiting for ${selected.label} sign-in…`
                    : `Sign in with ${selected.label}`}
                </button>
                <span className="note">Opens {selected.label} in your browser. No API key required.</span>
              </div>
            ) : (
              <div className="provider-cli-missing">
                <span className="note">
                  Install the {selected.label} CLI to sign in with your browser account, or paste an API key below:
                </span>
                <button
                  type="button"
                  className="provider-copy-cmd"
                  title="Copy install command"
                  onClick={() => {
                    void navigator.clipboard?.writeText(selected.account.installHint);
                    toast(`Copied: ${selected.account.installHint}`);
                  }}
                >
                  <code>{selected.account.installHint}</code>
                  <Icon name="copy" size={11} />
                </button>
              </div>
            )}

            {/* Optional Google Cloud Project field for Gemini CLI Workspace accounts */}
            {selected.id === "google" && selected.account.cliInstalled && selected.vendor !== "Antigravity" ? (
              <div className="provider-extra-row">
                <label className="note" htmlFor="agimator-gcp-project">
                  Google Cloud Project ID (required by some Google / Workspace accounts)
                </label>
                <div className="provider-input-row">
                  <input
                    id="agimator-gcp-project"
                    type="text"
                    value={gcpInput}
                    placeholder="my-gcp-project-id"
                    onChange={(event) => setGcpInput(event.target.value)}
                    onKeyDown={(event) => {
                      event.stopPropagation();
                      if (event.key === "Enter") void handleSaveGcp();
                    }}
                  />
                  <button type="button" className="button quiet sm" onClick={() => void handleSaveGcp()}>
                    Save
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          {/* Option 2: API Key */}
          <div className="provider-section">
            <div className="provider-section-head">
              <b>API key</b>
              <a className="provider-link" href={selected.apiKey.keyUrl} target="_blank" rel="noreferrer">
                Get key <Icon name="external" size={10} />
              </a>
            </div>

            {selected.apiKey.configured ? (
              <div className="provider-connected-box">
                <div className="provider-connected-info">
                  <code>{selected.apiKey.masked}</code>
                  <span className="note">
                    {selected.apiKey.source === "stored" ? "Saved locally (~/.config/agimator/auth.json)" : "Loaded from environment"}
                  </span>
                </div>
                <div className="provider-btn-row">
                  {!(dock.provider === selected.id && selected.activeMethod === "api_key") ? (
                    <button
                      type="button"
                      className="button agent-apply sm"
                      onClick={() => void selectProvider(selected.id, { preferredMethod: "api_key" })}
                    >
                      Use API key
                    </button>
                  ) : (
                    <span className="provider-in-use">
                      <Icon name="check" size={11} /> In use
                    </span>
                  )}
                  {selected.apiKey.source === "stored" ? (
                    <button
                      type="button"
                      className="button quiet sm"
                      onClick={() => void removeProviderKey(selected.id)}
                    >
                      Remove
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div className="provider-input-row">
              <input
                type="password"
                value={keyInput}
                placeholder={selected.apiKey.configured ? "Replace with new API key…" : selected.apiKey.placeholder}
                onChange={(event) => setKeyInput(event.target.value)}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (event.key === "Enter") void handleSaveKey();
                }}
              />
              <button
                type="button"
                className="button agent-apply sm"
                disabled={!keyInput.trim() || savingKey}
                onClick={() => void handleSaveKey()}
              >
                {savingKey ? "Saving…" : "Connect"}
              </button>
            </div>
          </div>

          {/* Model Selection */}
          <div className="provider-section provider-model-row">
            <label htmlFor="agimator-provider-model">
              <b>Model</b>
            </label>
            <select
              id="agimator-provider-model"
              value={selected.model}
              onChange={(event) => {
                void selectProvider(selected.id, { model: event.target.value });
              }}
            >
              {selected.models.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
              {!selected.models.some((option) => option.id === selected.model) ? (
                <option value={selected.model}>{selected.model}</option>
              ) : null}
            </select>
          </div>
        </div>
      ) : null}
    </div>
  );
}
