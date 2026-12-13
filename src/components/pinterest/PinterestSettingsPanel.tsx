'use client';

import React, { useState } from 'react';
import {
  Activity,
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FolderCog,
  KeyRound,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Stethoscope,
  Trash2,
} from 'lucide-react';
import {
  PINTEREST_DEV_PORTAL_URL,
  PINTEREST_SYNC_INTERVAL_OPTIONS,
  PinterestApiEnvironment,
  PinterestPublicConfigResponse,
  PinterestSyncInterval,
} from '../../lib/pinterestTypes';
import { PinterestSyncProgress } from '../../lib/usePinterest';
import { sanitizeSafeImageSrc } from '../../lib/urlSafety';
import { PinterestIcon } from '../icons/PinterestIcon';
import { PinterestConnectOptions } from './PinterestConnectOptions';

interface PinterestSettingsPanelProps {
  config: PinterestPublicConfigResponse | null;
  loadingConfig: boolean;
  isConnecting: boolean;
  connectingTimedHint: boolean;
  lastOAuthUrl: string | null;
  syncProgress: PinterestSyncProgress;
  onConnect: () => void;
  onCancelConnect: () => void;
  onFetchOAuthUrl: () => Promise<{ authUrl: string; redirectUri: string }>;
  onConnectWithToken: (input: {
    accessToken: string;
    apiEnvironment?: PinterestApiEnvironment | 'auto';
  }) => Promise<unknown>;
  onCompleteManualOAuth: (callbackInput: string) => Promise<unknown>;
  onDisconnect: () => Promise<void>;
  onTestConnection: () => Promise<{ ok: boolean; message?: string; username?: string | null }>;
  onSaveCredentials: (input: {
    appId: string;
    appSecret: string;
    redirectUriOverride?: string;
  }) => Promise<unknown>;
  onClearCredentials: () => Promise<unknown>;
  onUpdatePreferences: (patch: {
    autoSyncEnabled?: boolean;
    syncInterval?: PinterestSyncInterval;
  }) => Promise<void>;
  onSyncNow: () => void;
  onManageBoards: () => void;
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return 'Never';
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const PinterestSettingsPanel: React.FC<PinterestSettingsPanelProps> = ({
  config,
  loadingConfig,
  isConnecting,
  connectingTimedHint,
  lastOAuthUrl,
  syncProgress,
  onConnect,
  onCancelConnect,
  onFetchOAuthUrl,
  onConnectWithToken,
  onCompleteManualOAuth,
  onDisconnect,
  onTestConnection,
  onSaveCredentials,
  onClearCredentials,
  onUpdatePreferences,
  onSyncNow,
  onManageBoards,
}) => {
  const [appIdInput, setAppIdInput] = useState('');
  const [appSecretInput, setAppSecretInput] = useState('');
  const [redirectOverrideInput, setRedirectOverrideInput] = useState(
    config?.redirectUriOverride || ''
  );
  const [savingCreds, setSavingCreds] = useState(false);
  const [credFeedback, setCredFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [copiedUri, setCopiedUri] = useState<string | null>(null);

  const copyText = (value: string, key: string) => {
    navigator.clipboard.writeText(value).then(() => {
      setCopiedUri(key);
      window.setTimeout(() => setCopiedUri(null), 2000);
    }).catch(() => {});
  };

  const handleSaveCreds = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCreds(true);
    setCredFeedback(null);
    try {
      await onSaveCredentials({
        appId: appIdInput.trim(),
        appSecret: appSecretInput.trim(),
        redirectUriOverride: redirectOverrideInput.trim() || undefined,
      });
      setAppIdInput('');
      setAppSecretInput('');
      setCredFeedback({ ok: true, text: 'Pinterest App credentials saved securely on the server.' });
    } catch (err: unknown) {
      const e2 = err as { message?: string };
      setCredFeedback({ ok: false, text: e2?.message || 'Failed to save credentials.' });
    } finally {
      setSavingCreds(false);
    }
  };

  const handleClearCreds = async () => {
    setSavingCreds(true);
    setCredFeedback(null);
    try {
      await onClearCredentials();
      setRedirectOverrideInput('');
      setCredFeedback({ ok: true, text: 'Saved Pinterest App credentials removed.' });
    } catch (err: unknown) {
      const e2 = err as { message?: string };
      setCredFeedback({ ok: false, text: e2?.message || 'Could not remove credentials.' });
    } finally {
      setSavingCreds(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await onTestConnection();
      setTestResult({
        ok: Boolean(res.ok),
        text: res.message || 'Pinterest connection verified.',
      });
    } catch (err: unknown) {
      const e = err as { message?: string };
      setTestResult({
        ok: false,
        text: e?.message || 'Connection test failed.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    try {
      await onDisconnect();
      setConfirmDisconnect(false);
      setTestResult(null);
    } finally {
      setDisconnecting(false);
    }
  };

  if (loadingConfig && !config) {
    return (
      <div className="flex items-center justify-center py-12 gap-2 text-xs text-white/55">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>Loading Pinterest integration settings...</span>
      </div>
    );
  }

  const avatarSrc = sanitizeSafeImageSrc(config?.account?.profileImage);

  return (
    <div className="space-y-4">
      {/* 1. Account & Connection Status */}
      <div className="p-3.5 rounded-[14px] bg-white/[0.04] border border-white/[0.08] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <PinterestIcon className="w-4 h-4 text-[#E60023]" />
            <span className="text-xs font-semibold text-white">Pinterest Account</span>
          </div>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${
              config?.connected
                ? config.connectionValid
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                  : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                : 'bg-white/[0.06] border-white/15 text-white/60'
            }`}
          >
            {config?.connected
              ? config.connectionValid
                ? `Connected (${config.account?.apiEnvironment === 'sandbox' ? 'Sandbox' : 'Read-Only'})`
                : 'Reconnect Needed'
              : 'Not Connected'}
          </span>
        </div>

        {config?.connected && config.account ? (
          <div className="flex items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-2.5 min-w-0">
              {avatarSrc ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={avatarSrc}
                  alt={config.account.username || 'Pinterest profile'}
                  referrerPolicy="no-referrer"
                  className="w-9 h-9 rounded-full object-cover border border-white/15 shrink-0"
                />
              ) : (
                <div className="w-9 h-9 rounded-full bg-white/[0.08] border border-white/15 flex items-center justify-center shrink-0">
                  <PinterestIcon className="w-4 h-4 text-[#E60023]" />
                </div>
              )}
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white truncate">
                  {config.account.username
                    ? `@${config.account.username}`
                    : config.account.name || 'Connected Pinterest Account'}
                </div>
                <div className="text-[10.5px] text-white/50 truncate">
                  {config.account.authMethod === 'token' ? 'Token auth · ' : ''}
                  {config.account.apiEnvironment === 'sandbox' ? 'Sandbox API · ' : ''}
                  Scopes: {config.account.scope || 'boards:read, pins:read'}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleTest}
                disabled={testing}
                className="px-2.5 py-1.5 rounded-[8px] glass-control text-[11px] font-medium text-white/85 hover:text-white flex items-center gap-1 cursor-pointer"
              >
                {testing ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Stethoscope className="w-3 h-3" />
                )}
                <span>Test</span>
              </button>

              {!config.connectionValid && (
                <button
                  type="button"
                  onClick={onConnect}
                  disabled={isConnecting}
                  className="px-2.5 py-1.5 rounded-[8px] bg-white text-black text-[11px] font-semibold cursor-pointer"
                >
                  Reconnect
                </button>
              )}

              <button
                type="button"
                onClick={() => setConfirmDisconnect(true)}
                className="px-2.5 py-1.5 rounded-[8px] border border-red-500/25 bg-red-500/10 text-red-300 hover:bg-red-500/20 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
              >
                <LogOut className="w-3 h-3" />
                <span>Disconnect</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5 pt-1">
            <p className="text-[11px] text-white/55">
              Connect your Pinterest account to browse selected boards in an isolated workspace.
            </p>
            <PinterestConnectOptions
              compact
              configured={Boolean(config?.configured)}
              isConnecting={isConnecting}
              connectingTimedHint={connectingTimedHint}
              lastOAuthUrl={lastOAuthUrl}
              onConnectOAuth={onConnect}
              onCancelConnect={onCancelConnect}
              onFetchOAuthUrl={onFetchOAuthUrl}
              onConnectWithToken={onConnectWithToken}
              onCompleteManualOAuth={onCompleteManualOAuth}
            />
          </div>
        )}

        {confirmDisconnect && (
          <div className="p-2.5 rounded-[10px] bg-red-500/10 border border-red-500/30 space-y-2">
            <p className="text-[11px] text-red-200">
              Disconnect Pinterest? This removes your stored Pinterest OAuth tokens and clears synced
              Pinterest boards from ThumbFeed. Your ThumbFeed thumbnails are untouched.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDisconnect(false)}
                className="px-2.5 py-1 rounded-[7px] glass-control text-[11px] text-white/75 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDisconnect}
                disabled={disconnecting}
                className="px-3 py-1 rounded-[7px] bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold cursor-pointer"
              >
                {disconnecting ? 'Disconnecting...' : 'Confirm Disconnect'}
              </button>
            </div>
          </div>
        )}

        {testResult && (
          <div
            className={`px-2.5 py-2 rounded-[9px] text-[11px] flex items-center gap-2 border ${
              testResult.ok
                ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
                : 'bg-red-500/10 border-red-500/25 text-red-200'
            }`}
          >
            {testResult.ok ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{testResult.text}</span>
          </div>
        )}
      </div>

      {/* 2. Sync Controls & Frequency */}
      {config?.connected && (
        <div className="p-3.5 rounded-[14px] bg-white/[0.04] border border-white/[0.08] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white">Sync &amp; Boards</span>
            <span className="text-[11px] text-white/50 tabular-nums">
              {config.preferences.selectedBoardIds.length} board
              {config.preferences.selectedBoardIds.length === 1 ? '' : 's'} selected
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="flex items-center justify-between gap-2 p-2.5 rounded-[10px] bg-white/[0.03] border border-white/[0.06] cursor-pointer">
              <div>
                <div className="text-[11.5px] font-medium text-white">Automatic Sync</div>
                <div className="text-[10px] text-white/45">Checks when opening Pinterest</div>
              </div>
              <input
                type="checkbox"
                checked={config.preferences.autoSyncEnabled}
                onChange={(e) =>
                  void onUpdatePreferences({ autoSyncEnabled: e.target.checked })
                }
                className="w-4 h-4 accent-white rounded cursor-pointer"
              />
            </label>

            <div className="p-2.5 rounded-[10px] bg-white/[0.03] border border-white/[0.06]">
              <label
                htmlFor="pinterest-sync-interval"
                className="text-[10.5px] font-medium text-white/55 block mb-1"
              >
                Sync Interval (24h recommended)
              </label>
              <select
                id="pinterest-sync-interval"
                value={config.preferences.syncInterval}
                onChange={(e) =>
                  void onUpdatePreferences({
                    syncInterval: e.target.value as PinterestSyncInterval,
                  })
                }
                className="w-full rounded-[8px] glass-input px-2 py-1 text-xs text-white bg-black/50 outline-none cursor-pointer"
              >
                {PINTEREST_SYNC_INTERVAL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value} className="bg-[#0a0a0e] text-white">
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="text-[10.5px] text-white/50 space-y-0.5">
              <div>Last synced: {formatDateTime(config.preferences.lastSyncAt)}</div>
              {config.preferences.autoSyncEnabled && config.preferences.nextAutoSyncAt && (
                <div>Next eligible check: {formatDateTime(config.preferences.nextAutoSyncAt)}</div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onManageBoards}
                className="px-3 py-1.5 rounded-[9px] glass-control text-[11px] font-medium text-white/85 hover:text-white flex items-center gap-1.5 cursor-pointer"
              >
                <FolderCog className="w-3.5 h-3.5" />
                <span>Manage Boards</span>
              </button>
              <button
                type="button"
                onClick={onSyncNow}
                disabled={syncProgress.active || config.preferences.selectedBoardIds.length === 0}
                className="px-3 py-1.5 rounded-[9px] bg-white text-black hover:bg-white/90 disabled:opacity-40 text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncProgress.active ? 'animate-spin' : ''}`} />
                <span>{syncProgress.active ? 'Syncing...' : 'Sync Now'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3. API Usage & Rate Limits */}
      <div className="p-3.5 rounded-[14px] bg-white/[0.04] border border-white/[0.08] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-white/70" />
            <span className="text-xs font-semibold text-white">API Usage &amp; Trial Quota</span>
          </div>
          <span className="text-[10.5px] font-mono tabular-nums text-white/60">
            {config?.rateLimit?.estimatedRequestsToday ?? 0} est. req today
          </span>
        </div>

        <p className="text-[11px] text-white/55 leading-relaxed">
          Counts above are tracked locally per day ({config?.rateLimit?.requestsDayKey || 'today'}).
          Pinterest Trial apps have a documented 1,000 requests/day quota.
        </p>

        {config?.rateLimit?.lastHeaders && (
          <div className="grid grid-cols-3 gap-2 pt-1 text-[10.5px]">
            <div className="p-2 rounded-[8px] bg-white/[0.03] border border-white/[0.06]">
              <div className="text-white/45">Header Limit</div>
              <div className="font-mono text-white tabular-nums">
                {config.rateLimit.lastHeaders.limit ?? '—'}
              </div>
            </div>
            <div className="p-2 rounded-[8px] bg-white/[0.03] border border-white/[0.06]">
              <div className="text-white/45">Remaining</div>
              <div className="font-mono text-white tabular-nums">
                {config.rateLimit.lastHeaders.remaining ?? '—'}
              </div>
            </div>
            <div className="p-2 rounded-[8px] bg-white/[0.03] border border-white/[0.06]">
              <div className="text-white/45">Reset</div>
              <div className="font-mono text-white tabular-nums truncate">
                {config.rateLimit.lastHeaders.resetSeconds !== null
                  ? `${config.rateLimit.lastHeaders.resetSeconds}s`
                  : '—'}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 4. Developer Credentials & Redirect URIs */}
      <div className="p-3.5 rounded-[14px] bg-white/[0.04] border border-white/[0.08] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <KeyRound className="w-3.5 h-3.5 text-white/70" />
            <span className="text-xs font-semibold text-white">Pinterest App Setup</span>
          </div>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/[0.06] border border-white/12 text-white/70">
            <ShieldCheck className="w-3 h-3" />
            <span>
              {config?.credentialSource === 'env'
                ? 'Configured via Env'
                : config?.credentialSource === 'settings'
                  ? `Saved (${config.maskedAppId})`
                  : 'Not Configured'}
            </span>
          </span>
        </div>

        {/* Redirect URIs to register in Pinterest Developer Portal */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-white/70">
              OAuth Redirect URI (add in Pinterest Developer Portal)
            </span>
            <a
              href={PINTEREST_DEV_PORTAL_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[10.5px] font-medium text-white/75 hover:text-white underline"
            >
              <span>Developer Portal</span>
              <ExternalLink className="w-2.5 h-2.5" />
            </a>
          </div>

          {config?.activeRedirectUri && (
            <div className="flex items-center gap-1.5 p-2 rounded-[9px] glass-input">
              <code className="flex-1 text-[10.5px] font-mono text-white/85 truncate">
                {config.activeRedirectUri}
              </code>
              <button
                type="button"
                onClick={() => copyText(config.activeRedirectUri, 'active')}
                className="px-2 py-1 rounded-[6px] glass-control text-[10.5px] text-white/80 hover:text-white flex items-center gap-1 shrink-0 cursor-pointer"
              >
                {copiedUri === 'active' ? (
                  <Check className="w-3 h-3 text-emerald-400" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>{copiedUri === 'active' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          )}

          {config?.knownRedirectUris && (
            <details className="text-[10.5px] text-white/55">
              <summary className="cursor-pointer hover:text-white/80 select-none">
                Show all environment callback URLs (Dev, Shared &amp; thumbfeed.ai.studio)
              </summary>
              <div className="mt-2 space-y-1.5 pl-1">
                {(
                  [
                    ['Dev Preview', config.knownRedirectUris.development],
                    ['Shared App', config.knownRedirectUris.shared],
                    ['thumbfeed.ai.studio', config.knownRedirectUris.customDomain],
                  ] as const
                ).map(([label, uri]) => (
                  <div
                    key={label}
                    className="flex items-center justify-between gap-2 p-1.5 rounded-[8px] bg-black/30 border border-white/[0.06]"
                  >
                    <div className="min-w-0">
                      <span className="text-white/75 font-medium mr-1.5">{label}:</span>
                      <code className="font-mono text-[10px] text-white/55 break-all">{uri}</code>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText(uri, label)}
                      className="p-1 rounded text-white/60 hover:text-white shrink-0 cursor-pointer"
                      title={`Copy ${label} Redirect URI`}
                    >
                      {copiedUri === label ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </button>
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>

        {/* Admin-only App ID / Secret Form */}
        {config?.isAdmin ? (
          config.credentialSource === 'env' ? (
            <p className="text-[11px] text-emerald-300/85 bg-emerald-500/10 border border-emerald-500/20 rounded-[9px] px-2.5 py-2">
              Pinterest App ID &amp; App Secret are active from server environment variables.
            </p>
          ) : (
            <form onSubmit={handleSaveCreds} className="space-y-2.5 pt-1 border-t border-white/[0.08]">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[10.5px] font-medium text-white/65 block">
                    Pinterest App ID
                  </label>
                  <input
                    type="text"
                    value={appIdInput}
                    onChange={(e) => setAppIdInput(e.target.value)}
                    placeholder={config.maskedAppId || 'e.g. 1509842'}
                    required
                    className="w-full rounded-[9px] glass-input px-2.5 py-1.5 text-xs text-white placeholder:text-white/30 outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10.5px] font-medium text-white/65 block">
                    Pinterest App Secret
                  </label>
                  <input
                    type="password"
                    value={appSecretInput}
                    onChange={(e) => setAppSecretInput(e.target.value)}
                    placeholder="Enter App Secret"
                    required
                    className="w-full rounded-[9px] glass-input px-2.5 py-1.5 text-xs text-white placeholder:text-white/30 outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[10.5px] font-medium text-white/65 block">
                  Optional Redirect URI Override (leave blank for automatic current domain)
                </label>
                <input
                  type="url"
                  value={redirectOverrideInput}
                  onChange={(e) => setRedirectOverrideInput(e.target.value)}
                  placeholder={config.activeRedirectUri}
                  className="w-full rounded-[9px] glass-input px-2.5 py-1.5 text-xs text-white placeholder:text-white/30 outline-none"
                />
              </div>

              {credFeedback && (
                <p
                  className={`text-[11px] rounded-[8px] px-2.5 py-1.5 border ${
                    credFeedback.ok
                      ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
                      : 'bg-red-500/10 border-red-500/25 text-red-200'
                  }`}
                >
                  {credFeedback.text}
                </p>
              )}

              <div className="flex items-center justify-between gap-2">
                {config.credentialSource === 'settings' ? (
                  <button
                    type="button"
                    onClick={handleClearCreds}
                    disabled={savingCreds}
                    className="px-2.5 py-1.5 rounded-[8px] text-[11px] text-red-300 hover:bg-red-500/10 flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Clear Saved</span>
                  </button>
                ) : (
                  <span />
                )}

                <button
                  type="submit"
                  disabled={savingCreds}
                  className="px-3.5 py-1.5 rounded-[9px] bg-white text-black hover:bg-white/90 disabled:opacity-50 text-[11.5px] font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  {savingCreds && <Loader2 className="w-3 h-3 animate-spin" />}
                  <span>Save Credentials</span>
                </button>
              </div>
            </form>
          )
        ) : (
          !config?.configured && (
            <p className="text-[11px] text-white/50">
              Ask a ThumbFeed administrator to configure the Pinterest App credentials.
            </p>
          )
        )}
      </div>
    </div>
  );
};

export default PinterestSettingsPanel;
