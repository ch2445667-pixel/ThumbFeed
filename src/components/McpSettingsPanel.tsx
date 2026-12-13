'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Stethoscope,
  Terminal,
  Trash2,
  Wrench,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { useAuth } from '../lib/authContext';
import type {
  MaskedMcpApiKey,
  MaskedMcpOAuthClient,
  MaskedMcpOAuthGrant,
  McpAuditLogEntry,
  McpPermission,
  McpPermissionDefinition,
  McpPermissionPreset,
  McpServerSettings,
  McpToolCatalogEntry,
  OAuthDiagnosticResult,
  OAuthTokenEndpointAuthMethod,
} from '../lib/mcpTypes';
import {
  EDITOR_PERMISSIONS,
  NON_ADMIN_ALLOWED_PERMISSIONS,
  READ_ONLY_PERMISSIONS,
} from '../lib/mcpTypes';

interface McpSettingsResponse {
  settings: McpServerSettings;
  isAdmin: boolean;
  health: {
    status: 'available' | 'disabled';
    transport: string;
    protocol: string;
    storageConnected: boolean;
    toolCount: number;
    isDevPreviewHost: boolean;
    oauthStatus?: 'enabled' | 'disabled';
    signingMode?: 'hmac-env' | 'ephemeral-rsa';
  };
  endpoints: {
    currentOrigin: string;
    currentMcpUrl: string;
    sharedAppMcpUrl: string;
    devPreviewMcpUrl: string;
    recommendedExternalUrl: string;
    oauthProtectedResourceUrl?: string;
    oauthAuthorizationServerUrl?: string;
    oauthAuthorizeUrl?: string;
    oauthTokenUrl?: string;
    oauthRegisterUrl?: string;
    oauthRevokeUrl?: string;
    oauthJwksUrl?: string;
  };
  permissions: McpPermissionDefinition[];
  tools: McpToolCatalogEntry[];
}

type McpSubTab = 'oauth' | 'keys' | 'connect' | 'tools' | 'logs';
type AgentClientId =
  | 'freebuff'
  | 'opencode'
  | 'claude'
  | 'cursor'
  | 'universal'
  | 'gemini'
  | 'codex'
  | 'http';

interface McpSettingsPanelProps {
  isActive: boolean;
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

export const McpSettingsPanel: React.FC<McpSettingsPanelProps> = ({ isActive }) => {
  const { user, getIdToken } = useAuth();
  const [subTab, setSubTab] = useState<McpSubTab>('connect');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [meta, setMeta] = useState<McpSettingsResponse | null>(null);
  const [keys, setKeys] = useState<MaskedMcpApiKey[]>([]);
  const [logs, setLogs] = useState<McpAuditLogEntry[]>([]);

  // OAuth Clients, Grants & Diagnostics state
  const [oauthClients, setOauthClients] = useState<MaskedMcpOAuthClient[]>([]);
  const [oauthGrants, setOauthGrants] = useState<MaskedMcpOAuthGrant[]>([]);
  const [oauthDiag, setOauthDiag] = useState<OAuthDiagnosticResult | null>(null);
  const [runningOauthDiag, setRunningOauthDiag] = useState(false);
  const [revealedOAuthCredentials, setRevealedOAuthCredentials] = useState<{
    clientName: string;
    clientId: string;
    clientSecret?: string;
  } | null>(null);
  const [showOAuthClientForm, setShowOAuthClientForm] = useState(false);
  const [newClientName, setNewClientName] = useState('');
  const [newClientAuthMethod, setNewClientAuthMethod] =
    useState<OAuthTokenEndpointAuthMethod>('client_secret_post');
  const [newClientCallbacks, setNewClientCallbacks] = useState<string[]>([
    'https://chatgpt.com/connector_platform_oauth_redirect',
  ]);
  const [newCallbackInput, setNewCallbackInput] = useState('');
  const [creatingOAuthClient, setCreatingOAuthClient] = useState(false);
  const [oauthBusyId, setOauthBusyId] = useState<string | null>(null);
  const [editingClientCallbacksId, setEditingClientCallbacksId] = useState<string | null>(null);
  const [editingCallbacksText, setEditingCallbacksText] = useState('');
  const [editingGrantId, setEditingGrantId] = useState<string | null>(null);
  const [editingGrantPerms, setEditingGrantPerms] = useState<McpPermission[]>([]);
  const [oauthGuidePlatform, setOauthGuidePlatform] = useState<'chatgpt' | 'claude'>('chatgpt');

  // One-time revealed secret when creating or regenerating a key
  const [revealedSecret, setRevealedSecret] = useState<{
    keyName: string;
    secret: string;
  } | null>(null);
  const [showRevealedText, setShowRevealedText] = useState(true);

  // Copy feedback state
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Toggle MCP server / OAuth settings state
  const [savingSettings, setSavingSettings] = useState(false);

  // Create API key form state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newKeyName, setNewKeyName] = useState('');
  const [newKeyPreset, setNewKeyPreset] = useState<McpPermissionPreset>('readonly');
  const [newKeyPerms, setNewKeyPerms] = useState<McpPermission[]>([...READ_ONLY_PERMISSIONS]);
  const [newKeyExpiry, setNewKeyExpiry] = useState('');
  const [creatingKey, setCreatingKey] = useState(false);
  const [keyActionBusyId, setKeyActionBusyId] = useState<string | null>(null);

  // Client setup & test connection state
  const [selectedClient, setSelectedClient] = useState<AgentClientId>('freebuff');
  const [includeCreatedSecretInSnippet, setIncludeCreatedSecretInSnippet] = useState(false);
  const [testApiKeyInput, setTestApiKeyInput] = useState('');
  const [testingConn, setTestingConn] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    latencyMs?: number;
    toolCount?: number;
    protocolVersion?: string;
  } | null>(null);
  const [testingImages, setTestingImages] = useState(false);
  const [imageDiagResult, setImageDiagResult] = useState<{
    ok: boolean;
    checkedAt: string;
    origin: string;
    persistentSigning: boolean;
    checks: Array<{
      id: string;
      label: string;
      ok: boolean;
      statusCode?: number;
      detail: string;
    }>;
  } | null>(null);

  // Tools filter
  const [toolSearch, setToolSearch] = useState('');

  // Logs filter
  const [logSearch, setLogSearch] = useState('');
  const [logStatusFilter, setLogStatusFilter] = useState<'all' | 'success' | 'error' | 'denied'>('all');
  const [loadingLogs, setLoadingLogs] = useState(false);

  const copyText = useCallback((id: string, value: string) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 1800);
  }, []);

  const authFetch = useCallback(
    async (url: string, init?: RequestInit) => {
      const token = await getIdToken();
      if (!token) throw new Error('Authentication required');
      const headers = new Headers(init?.headers || {});
      headers.set('Authorization', `Bearer ${token}`);
      if (init?.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      return fetch(url, { ...init, headers });
    },
    [getIdToken]
  );

  const loadAllData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const [settingsRes, keysRes, logsRes, clientsRes, grantsRes] = await Promise.all([
        authFetch('/api/mcp-settings'),
        authFetch('/api/mcp-settings/keys'),
        authFetch('/api/mcp-settings/logs?limit=100'),
        authFetch('/api/mcp-settings/oauth/clients'),
        authFetch('/api/mcp-settings/oauth/grants'),
      ]);

      if (!settingsRes.ok) throw new Error('Failed to load MCP configuration');
      const settingsJson = (await settingsRes.json()) as McpSettingsResponse;
      setMeta(settingsJson);

      if (keysRes.ok) {
        const keysJson = await keysRes.json();
        setKeys(Array.isArray(keysJson.keys) ? keysJson.keys : []);
      }

      if (logsRes.ok) {
        const logsJson = await logsRes.json();
        setLogs(Array.isArray(logsJson.logs) ? logsJson.logs : []);
      }

      if (clientsRes.ok) {
        const clientsJson = await clientsRes.json();
        setOauthClients(Array.isArray(clientsJson.clients) ? clientsJson.clients : []);
      }

      if (grantsRes.ok) {
        const grantsJson = await grantsRes.json();
        setOauthGrants(Array.isArray(grantsJson.grants) ? grantsJson.grants : []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load MCP integrations');
    } finally {
      setLoading(false);
    }
  }, [user, authFetch]);

  useEffect(() => {
    if (isActive && user) {
      loadAllData();
    }
  }, [isActive, user, loadAllData]);

  const handlePatchMcpSettings = async (
    patch: Partial<
      Pick<
        McpServerSettings,
        | 'enabled'
        | 'allowPublicReadOnly'
        | 'oauthEnabled'
        | 'oauthAllowDynamicRegistration'
        | 'oauthAllowCimd'
      >
    >
  ) => {
    if (!meta?.isAdmin || savingSettings) return;
    setSavingSettings(true);
    setError(null);
    try {
      const res = await authFetch('/api/mcp-settings', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update MCP settings');
      setMeta((prev) =>
        prev
          ? {
              ...prev,
              settings: json.settings,
              health: {
                ...prev.health,
                status: json.settings.enabled ? 'available' : 'disabled',
                oauthStatus:
                  json.settings.enabled && json.settings.oauthEnabled ? 'enabled' : 'disabled',
              },
            }
          : prev
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update MCP setting');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleToggleMcpServer = () =>
    handlePatchMcpSettings({ enabled: !meta?.settings.enabled });

  const handleRunOAuthDiagnostics = async () => {
    if (runningOauthDiag) return;
    setRunningOauthDiag(true);
    setError(null);
    try {
      const res = await authFetch('/api/mcp-settings/oauth/diagnostics', {
        method: 'POST',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Diagnostics failed');
      setOauthDiag(json as OAuthDiagnosticResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run OAuth diagnostics');
    } finally {
      setRunningOauthDiag(false);
    }
  };

  const addNewClientCallbackPreset = (url: string) => {
    const clean = url.trim();
    if (!clean) return;
    setNewClientCallbacks((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
  };

  const handleCreateOAuthClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newClientName.trim() || newClientCallbacks.length === 0 || creatingOAuthClient) return;
    setCreatingOAuthClient(true);
    setError(null);
    try {
      const res = await authFetch('/api/mcp-settings/oauth/clients', {
        method: 'POST',
        body: JSON.stringify({
          clientName: newClientName.trim(),
          redirectUris: newClientCallbacks,
          tokenEndpointAuthMethod: newClientAuthMethod,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to create OAuth client');
      setOauthClients((prev) => [json.client, ...prev]);
      setRevealedOAuthCredentials({
        clientName: json.client.clientName,
        clientId: json.client.clientId,
        clientSecret: json.clientSecret,
      });
      setNewClientName('');
      setNewCallbackInput('');
      setShowOAuthClientForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register OAuth client');
    } finally {
      setCreatingOAuthClient(false);
    }
  };

  const handleOAuthClientAction = async (
    clientId: string,
    action: 'enable' | 'disable' | 'rotate_secret'
  ) => {
    setOauthBusyId(clientId);
    setError(null);
    try {
      const res = await authFetch(`/api/mcp-settings/oauth/clients/${clientId}`, {
        method: 'PATCH',
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'OAuth client action failed');
      setOauthClients((prev) => prev.map((c) => (c.id === clientId ? json.client : c)));
      if (action === 'rotate_secret' && json.clientSecret) {
        setRevealedOAuthCredentials({
          clientName: json.client.clientName,
          clientId: json.client.clientId,
          clientSecret: json.clientSecret,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update OAuth client');
    } finally {
      setOauthBusyId(null);
    }
  };

  const handleSaveClientCallbacks = async (client: MaskedMcpOAuthClient) => {
    const uris = editingCallbacksText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    if (uris.length === 0) {
      setError('Provide at least one authorized callback URL.');
      return;
    }
    setOauthBusyId(client.id);
    setError(null);
    try {
      const res = await authFetch(`/api/mcp-settings/oauth/clients/${client.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'update', redirectUris: uris }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update callback URLs');
      setOauthClients((prev) => prev.map((c) => (c.id === client.id ? json.client : c)));
      setEditingClientCallbacksId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update callback URLs');
    } finally {
      setOauthBusyId(null);
    }
  };

  const handleDeleteOAuthClient = async (clientId: string) => {
    setOauthBusyId(clientId);
    setError(null);
    try {
      const res = await authFetch(`/api/mcp-settings/oauth/clients/${clientId}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to delete client');
      setOauthClients((prev) => prev.filter((c) => c.id !== clientId));
      // Refresh grants because deleting a client revokes its active grants
      const grantsRes = await authFetch('/api/mcp-settings/oauth/grants');
      if (grantsRes.ok) {
        const grantsJson = await grantsRes.json();
        setOauthGrants(Array.isArray(grantsJson.grants) ? grantsJson.grants : []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete OAuth client');
    } finally {
      setOauthBusyId(null);
    }
  };

  const handleSaveGrantPermissions = async (grantId: string) => {
    if (editingGrantPerms.length === 0) {
      setError('Select at least one permission for this connected app.');
      return;
    }
    setOauthBusyId(grantId);
    setError(null);
    try {
      const res = await authFetch(`/api/mcp-settings/oauth/grants/${grantId}`, {
        method: 'PATCH',
        body: JSON.stringify({ permissions: editingGrantPerms }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to update permissions');
      setOauthGrants((prev) => prev.map((g) => (g.id === grantId ? json.grant : g)));
      setEditingGrantId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update app permissions');
    } finally {
      setOauthBusyId(null);
    }
  };

  const handleRevokeOAuthGrant = async (grantId: string) => {
    setOauthBusyId(grantId);
    setError(null);
    try {
      const res = await authFetch(`/api/mcp-settings/oauth/grants/${grantId}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to revoke access');
      setOauthGrants((prev) =>
        prev.map((g) =>
          g.id === grantId ? { ...g, status: 'revoked', revokedAt: new Date().toISOString() } : g
        )
      );
      if (editingGrantId === grantId) setEditingGrantId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke application access');
    } finally {
      setOauthBusyId(null);
    }
  };

  const handlePresetChange = (preset: McpPermissionPreset) => {
    setNewKeyPreset(preset);
    const isAdmin = Boolean(meta?.isAdmin);
    if (preset === 'readonly') {
      setNewKeyPerms([...READ_ONLY_PERMISSIONS]);
    } else if (preset === 'editor') {
      setNewKeyPerms(
        isAdmin
          ? [...EDITOR_PERMISSIONS]
          : [...READ_ONLY_PERMISSIONS, 'collections:manage']
      );
    }
  };

  const togglePermission = (perm: McpPermission) => {
    setNewKeyPreset('custom');
    setNewKeyPerms((prev) =>
      prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]
    );
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKeyName.trim() || creatingKey) return;
    setCreatingKey(true);
    setError(null);
    try {
      const res = await authFetch('/api/mcp-settings/keys', {
        method: 'POST',
        body: JSON.stringify({
          name: newKeyName.trim(),
          preset: newKeyPreset,
          permissions: newKeyPerms,
          expiresAt: newKeyExpiry ? new Date(newKeyExpiry).toISOString() : null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to create API key');
      setKeys((prev) => [json.key, ...prev]);
      setRevealedSecret({ keyName: json.key.name, secret: json.secret });
      setTestApiKeyInput(json.secret);
      setNewKeyName('');
      setNewKeyExpiry('');
      setNewKeyPreset('readonly');
      setNewKeyPerms([...READ_ONLY_PERMISSIONS]);
      setShowCreateForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create API key');
    } finally {
      setCreatingKey(false);
    }
  };

  const handleKeyAction = async (
    keyId: string,
    action: 'revoke' | 'activate' | 'regenerate'
  ) => {
    setKeyActionBusyId(keyId);
    setError(null);
    try {
      const res = await authFetch(`/api/mcp-settings/keys/${keyId}`, {
        method: 'PATCH',
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `Failed to ${action} key`);
      setKeys((prev) => prev.map((k) => (k.id === keyId ? json.key : k)));
      if (action === 'regenerate' && json.secret) {
        setRevealedSecret({ keyName: json.key.name, secret: json.secret });
        setTestApiKeyInput(json.secret);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Key action failed');
    } finally {
      setKeyActionBusyId(null);
    }
  };

  const handleDeleteKey = async (keyId: string) => {
    setKeyActionBusyId(keyId);
    setError(null);
    try {
      const res = await authFetch(`/api/mcp-settings/keys/${keyId}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to delete key');
      setKeys((prev) => prev.filter((k) => k.id !== keyId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete key');
    } finally {
      setKeyActionBusyId(null);
    }
  };

  const handleTestConnection = async () => {
    setTestingConn(true);
    setTestResult(null);
    try {
      const res = await authFetch('/api/mcp-settings/test', {
        method: 'POST',
        body: JSON.stringify({
          apiKey: testApiKeyInput.trim() || undefined,
        }),
      });
      const json = await res.json();
      setTestResult({
        ok: Boolean(json.ok),
        message: json.message || (json.ok ? 'Connection succeeded' : 'Connection check failed'),
        latencyMs: json.latencyMs,
        toolCount: json.toolCount,
        protocolVersion: json.protocolVersion,
      });
      // Refresh logs so test activity or prior calls appear
      const logsRes = await authFetch('/api/mcp-settings/logs?limit=100');
      if (logsRes.ok) {
        const lj = await logsRes.json();
        setLogs(Array.isArray(lj.logs) ? lj.logs : []);
      }
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Connection test failed',
      });
    } finally {
      setTestingConn(false);
    }
  };

  const handleRunImageDiagnostics = async () => {
    if (testingImages) return;
    setTestingImages(true);
    setError(null);
    try {
      const res = await authFetch('/api/mcp-settings/image-diagnostics', {
        method: 'POST',
        body: JSON.stringify({
          apiKey: testApiKeyInput.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Image diagnostics failed');
      setImageDiagResult(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image diagnostics failed');
    } finally {
      setTestingImages(false);
    }
  };

  const refreshLogs = useCallback(async () => {
    setLoadingLogs(true);
    try {
      const params = new URLSearchParams({ limit: '100', status: logStatusFilter });
      if (logSearch.trim()) params.set('search', logSearch.trim());
      const res = await authFetch(`/api/mcp-settings/logs?${params.toString()}`);
      if (res.ok) {
        const json = await res.json();
        setLogs(Array.isArray(json.logs) ? json.logs : []);
      }
    } finally {
      setLoadingLogs(false);
    }
  }, [authFetch, logSearch, logStatusFilter]);

  useEffect(() => {
    if (subTab === 'logs' && isActive && user) {
      refreshLogs();
    }
  }, [subTab, logStatusFilter, isActive, user, refreshLogs]);

  const handleClearLogs = async () => {
    setLoadingLogs(true);
    try {
      const res = await authFetch('/api/mcp-settings/logs', { method: 'DELETE' });
      if (res.ok) setLogs([]);
    } finally {
      setLoadingLogs(false);
    }
  };

  const mcpEndpointUrl = meta?.endpoints.recommendedExternalUrl || '';
  const tokenPlaceholder =
    includeCreatedSecretInSnippet && revealedSecret?.secret
      ? revealedSecret.secret
      : 'YOUR_THUMBFEED_MCP_API_KEY';

  const clientSnippet = useMemo(() => {
    const url = mcpEndpointUrl || 'https://your-thumbfeed-app/api/mcp';
    switch (selectedClient) {
      case 'freebuff':
        return [
          `# Freebuff → Integrations → Custom MCP`,
          `Name: ThumbFeed`,
          `URL:  ${url}`,
          ``,
          `# Bearer token (optional):`,
          `# - Leave BLANK when "Public Read-Only" is enabled (browse & preview thumbnails)`,
          `# - Or paste an API key for full permissions & private collections:`,
          `${tokenPlaceholder}`,
        ].join('\n');
      case 'opencode':
        return JSON.stringify(
          {
            mcp: {
              thumbfeed: {
                type: 'remote',
                url,
                enabled: true,
                headers: {
                  Authorization: `Bearer ${tokenPlaceholder}`,
                },
              },
            },
          },
          null,
          2
        );
      case 'claude':
        return [
          `# Claude Code CLI (HTTP transport)`,
          `claude mcp add --transport http thumbfeed "${url}" \\`,
          `  --header "Authorization: Bearer ${tokenPlaceholder}"`,
          ``,
          `# Or in .mcp.json:`,
          JSON.stringify(
            {
              mcpServers: {
                thumbfeed: {
                  type: 'http',
                  url,
                  headers: {
                    Authorization: `Bearer ${tokenPlaceholder}`,
                  },
                },
              },
            },
            null,
            2
          ),
        ].join('\n');
      case 'cursor':
        return JSON.stringify(
          {
            mcpServers: {
              thumbfeed: {
                url,
                headers: {
                  Authorization: `Bearer ${tokenPlaceholder}`,
                },
              },
            },
          },
          null,
          2
        );
      case 'universal':
        return [
          `# Windsurf (~/.codeium/windsurf/mcp_config.json), VS Code (.vscode/mcp.json), or generic HTTP MCP clients`,
          JSON.stringify(
            {
              mcpServers: {
                thumbfeed: {
                  serverUrl: url,
                  url,
                  type: 'http',
                  headers: {
                    Authorization: `Bearer ${tokenPlaceholder}`,
                  },
                },
              },
            },
            null,
            2
          ),
          ``,
          `# Clients without Bearer headers can also use X-API-Key: ${tokenPlaceholder}`,
          `# Or connect directly to ${url} with no token when Public Read-Only is enabled.`,
        ].join('\n');
      case 'gemini':
        return JSON.stringify(
          {
            mcpServers: {
              thumbfeed: {
                httpUrl: url,
                headers: {
                  Authorization: `Bearer ${tokenPlaceholder}`,
                },
              },
            },
          },
          null,
          2
        );
      case 'codex':
        return [
          `# ~/.codex/config.toml`,
          `[mcp_servers.thumbfeed]`,
          `url = "${url}"`,
          `bearer_token_env_var = "THUMBFEED_MCP_API_KEY"`,
          ``,
          `# Export your token before launching Codex:`,
          `export THUMBFEED_MCP_API_KEY="${tokenPlaceholder}"`,
        ].join('\n');
      case 'http':
      default:
        return [
          `curl -X POST "${url}" \\`,
          `  -H "Content-Type: application/json" \\`,
          `  -H "Accept: application/json" \\`,
          `  -H "Authorization: Bearer ${tokenPlaceholder}" \\`,
          `  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'`,
        ].join('\n');
    }
  }, [mcpEndpointUrl, selectedClient, tokenPlaceholder]);

  const filteredTools = useMemo(() => {
    const tools = meta?.tools || [];
    const q = toolSearch.trim().toLowerCase();
    if (!q) return tools;
    return tools.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.title.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q)
    );
  }, [meta?.tools, toolSearch]);

  if (loading && !meta) {
    return (
      <div className="py-12 flex flex-col items-center justify-center gap-2 text-white/60 text-xs">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span>Loading AI &amp; MCP Integrations...</span>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && (
        <div className="rounded-[12px] border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-300" />
          <span className="flex-1">{error}</span>
        </div>
      )}

      {/* Server Status & Endpoint Card */}
      <section className="rounded-[14px] border border-white/[0.10] bg-white/[0.035] p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-[10px] bg-white/[0.08] border border-white/15 flex items-center justify-center text-white/90 shrink-0">
              <Bot className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-semibold text-white">Private MCP Server</span>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                    meta?.settings.enabled
                      ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                      : 'bg-white/10 border-white/15 text-white/60'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      meta?.settings.enabled ? 'bg-emerald-400' : 'bg-white/40'
                    }`}
                  />
                  {meta?.settings.enabled ? 'Available' : 'Disabled'}
                </span>
                <span className="text-[10px] font-mono text-white/50">
                  {meta?.health.toolCount || meta?.tools.length || 28} tools • Streamable HTTP
                </span>
              </div>
              <p className="text-[10.5px] text-white/55 mt-0.5 leading-snug">
                Let an AI app you choose read and search your thumbnails. Start with Connect apps. Use the switch to turn it off.
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={Boolean(meta?.settings.enabled)}
            disabled={!meta?.isAdmin || savingSettings}
            onClick={handleToggleMcpServer}
            title={
              meta?.isAdmin
                ? 'Enable or disable external MCP server access'
                : 'Only administrators can toggle the global MCP server'
            }
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
              meta?.isAdmin ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'
            } ${
              meta?.settings.enabled
                ? 'bg-white border-white'
                : 'bg-white/15 border-white/25'
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
                meta?.settings.enabled
                  ? 'translate-x-4 bg-black'
                  : 'translate-x-0.5 bg-white'
              }`}
            />
          </button>
        </div>

        {/* Deployed Endpoint URL */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10.5px] text-white/55">
            <span>MCP Server Endpoint URL</span>
            <span className="font-mono text-white/45">
              {meta?.settings.defaultRateLimitPerMin || 90} req/min per token
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="flex-1 min-w-0 rounded-[10px] glass-input px-2.5 py-1.5 font-mono text-[11px] text-white/90 truncate select-all">
              {mcpEndpointUrl || 'Loading...'}
            </div>
            <button
              type="button"
              onClick={() => mcpEndpointUrl && copyText('endpoint', mcpEndpointUrl)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[10px] glass-control text-[11px] font-medium text-white shrink-0 cursor-pointer"
            >
              {copiedId === 'endpoint' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-300" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>

          {meta?.health.isDevPreviewHost && (
            <div className="rounded-[10px] border border-amber-400/25 bg-amber-500/10 px-2.5 py-2 text-[10.5px] text-amber-200/90 leading-relaxed flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-300" />
              <div>
                You are viewing the private AI Studio dev preview (<span className="font-mono">ais-dev-*</span>), which requires a Google browser login cookie. External AI connectors (ChatGPT, Claude.ai) should point to your deployed public URL such as <span className="font-mono">https://thumbfeed.ai.studio/api/mcp</span>.
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Plain-language quick start for non-technical users */}
      <section className="rounded-[14px] border border-white/[0.10] bg-white/[0.035] p-3.5 space-y-2">
        <div className="flex items-center gap-2">
          <Zap className="w-4 h-4 text-amber-300" />
          <span className="text-xs font-semibold text-white">What this does</span>
        </div>
        <p className="text-[11px] text-white/70 leading-relaxed">
          It lets an AI app you choose work with your thumbnail library. The app can search, describe, and show
          thumbnails in the chat. It can add or edit thumbnails only if you allow that. You can turn it off at any time.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
          {[
            { n: '1', t: 'Turn it on', d: 'Use the switch above.' },
            { n: '2', t: 'Connect an app', d: 'Open Connect apps and pick yours.' },
            { n: '3', t: 'Approve access', d: 'Sign in and allow only the actions you want.' },
          ].map((step) => (
            <div
              key={step.n}
              className="rounded-[10px] border border-white/[0.08] bg-white/[0.025] px-2.5 py-2"
            >
              <div className="text-[10px] font-semibold text-emerald-300">Step {step.n}</div>
              <div className="text-[11px] text-white">{step.t}</div>
              <div className="text-[10px] text-white/50 leading-snug">{step.d}</div>
            </div>
          ))}
        </div>
        <p className="text-[10px] text-white/45 leading-snug">
          {meta?.settings.allowPublicReadOnly
            ? 'Right now, anyone with the link can read public previews. Keys and apps below can do more.'
            : 'Right now, an app must sign in or use a key before it can read anything.'}
        </p>
      </section>

      {/* One-time Secret Banner */}
      {revealedSecret && (
        <div className="rounded-[14px] border border-emerald-400/35 bg-emerald-500/10 p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-200">
              <KeyRound className="w-4 h-4 text-emerald-300" />
              <span>Copy API Key for &ldquo;{revealedSecret.keyName}&rdquo;</span>
            </div>
            <button
              type="button"
              onClick={() => setRevealedSecret(null)}
              className="text-[10.5px] text-white/60 hover:text-white cursor-pointer"
            >
              Dismiss
            </button>
          </div>
          <p className="text-[10.5px] text-emerald-100/80">
            For security, ThumbFeed only hashes this key on the server and will not show the full secret again.
          </p>
          <div className="flex items-center gap-1.5">
            <div className="flex-1 min-w-0 rounded-[10px] bg-black/40 border border-white/15 px-2.5 py-1.5 font-mono text-[11px] text-white truncate">
              {showRevealedText
                ? revealedSecret.secret
                : `${revealedSecret.secret.slice(0, 12)}••••••••••••••••••••`}
            </div>
            <button
              type="button"
              onClick={() => setShowRevealedText((v) => !v)}
              className="p-1.5 rounded-[10px] glass-control text-white/80 hover:text-white cursor-pointer"
              title={showRevealedText ? 'Hide key' : 'Show key'}
            >
              {showRevealedText ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => copyText('new-secret', revealedSecret.secret)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[10px] bg-white text-black hover:bg-white/90 text-[11px] font-semibold cursor-pointer shrink-0"
            >
              {copiedId === 'new-secret' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedId === 'new-secret' ? 'Copied' : 'Copy Key'}</span>
            </button>
          </div>
        </div>
      )}

      {/* One-time OAuth Client Credentials Banner */}
      {revealedOAuthCredentials && (
        <div className="rounded-[14px] border border-emerald-400/35 bg-emerald-500/10 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-200">
              <ShieldCheck className="w-4 h-4 text-emerald-300" />
              <span>OAuth Credentials for &ldquo;{revealedOAuthCredentials.clientName}&rdquo;</span>
            </div>
            <button
              type="button"
              onClick={() => setRevealedOAuthCredentials(null)}
              className="text-[10.5px] text-white/60 hover:text-white cursor-pointer"
            >
              Dismiss
            </button>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] text-white/65 w-20 shrink-0">Client ID</span>
              <div className="flex-1 min-w-0 rounded-[9px] bg-black/40 border border-white/15 px-2.5 py-1 font-mono text-[11px] text-white truncate">
                {revealedOAuthCredentials.clientId}
              </div>
              <button
                type="button"
                onClick={() => copyText('oauth-cid', revealedOAuthCredentials.clientId)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-[8px] glass-control text-[10.5px] text-white cursor-pointer shrink-0"
              >
                {copiedId === 'oauth-cid' ? <Check className="w-3 h-3 text-emerald-300" /> : <Copy className="w-3 h-3" />}
                <span>{copiedId === 'oauth-cid' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            {revealedOAuthCredentials.clientSecret && (
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-white/65 w-20 shrink-0">Client Secret</span>
                <div className="flex-1 min-w-0 rounded-[9px] bg-black/40 border border-white/15 px-2.5 py-1 font-mono text-[11px] text-white truncate">
                  {revealedOAuthCredentials.clientSecret}
                </div>
                <button
                  type="button"
                  onClick={() => copyText('oauth-csec', revealedOAuthCredentials.clientSecret || '')}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-[8px] bg-white text-black text-[10.5px] font-semibold cursor-pointer shrink-0"
                >
                  {copiedId === 'oauth-csec' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedId === 'oauth-csec' ? 'Copied' : 'Copy Secret'}</span>
                </button>
              </div>
            )}
          </div>
          {revealedOAuthCredentials.clientSecret && (
            <p className="text-[10px] text-emerald-100/75">
              Save this client secret now. ThumbFeed stores only a SHA-256 hash on the server.
            </p>
          )}
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-1 p-1 rounded-[12px] glass-input">
        {[
          { id: 'connect' as McpSubTab, label: 'Connect apps', icon: Link2 },
          { id: 'keys' as McpSubTab, label: 'Access keys', icon: KeyRound },
          { id: 'oauth' as McpSubTab, label: 'Advanced', icon: ShieldCheck },
          { id: 'tools' as McpSubTab, label: 'Tools', icon: Wrench },
          { id: 'logs' as McpSubTab, label: 'Activity', icon: Activity },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`flex items-center justify-center gap-1 py-1.5 px-2 rounded-[8px] text-[11px] font-medium transition-all cursor-pointer ${
                active ? 'glass-active text-white' : 'text-white/60 hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 0: OAUTH CONNECTIONS (CHATGPT & CLAUDE.AI) */}
      {subTab === 'oauth' && (
        <div className="space-y-4">
          {/* OAuth Controls & Discovery Status */}
          <section className="rounded-[14px] border border-white/[0.10] bg-white/[0.035] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-300" />
                <span className="text-xs font-semibold text-white">OAuth 2.1 Connections</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[9.5px] font-medium border ${
                    meta?.settings.oauthEnabled && meta?.settings.enabled
                      ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                      : 'bg-white/10 border-white/15 text-white/60'
                  }`}
                >
                  {meta?.settings.oauthEnabled && meta?.settings.enabled ? 'OAuth Active' : 'OAuth Off'}
                </span>
              </div>

              <button
                type="button"
                disabled={runningOauthDiag}
                onClick={handleRunOAuthDiagnostics}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[9px] bg-white text-black hover:bg-white/90 disabled:opacity-50 text-[11px] font-semibold cursor-pointer"
              >
                {runningOauthDiag ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Stethoscope className="w-3.5 h-3.5" />
                )}
                <span>{runningOauthDiag ? 'Checking...' : 'Run Diagnostics'}</span>
              </button>
            </div>

            {/* OAuth & Public Access Policy Toggles */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {[
                {
                  key: 'allowPublicReadOnly' as const,
                  label: 'Public Read-Only (No Token)',
                  desc: 'Lets Freebuff & open connectors browse previews without a token',
                  checked: Boolean(meta?.settings.allowPublicReadOnly),
                },
                {
                  key: 'oauthEnabled' as const,
                  label: 'OAuth 2.1 + PKCE',
                  desc: 'ChatGPT & Claude.ai sign-in',
                  checked: Boolean(meta?.settings.oauthEnabled),
                },
                {
                  key: 'oauthAllowDynamicRegistration' as const,
                  label: 'Dynamic Registration',
                  desc: 'Auto-register via DCR',
                  checked: Boolean(meta?.settings.oauthAllowDynamicRegistration),
                },
                {
                  key: 'oauthAllowCimd' as const,
                  label: 'Client ID Metadata',
                  desc: 'HTTPS CIMD documents',
                  checked: Boolean(meta?.settings.oauthAllowCimd),
                },
              ].map((item) => (
                <div
                  key={item.key}
                  className="rounded-[10px] border border-white/[0.08] bg-white/[0.025] px-2.5 py-2 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-white truncate">{item.label}</div>
                    <div className="text-[9.5px] text-white/45 truncate">{item.desc}</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={item.checked}
                    disabled={!meta?.isAdmin || savingSettings}
                    onClick={() => handlePatchMcpSettings({ [item.key]: !item.checked })}
                    className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full border transition-colors ${
                      meta?.isAdmin ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'
                    } ${item.checked ? 'bg-white border-white' : 'bg-white/15 border-white/25'}`}
                  >
                    <span
                      className={`inline-block h-2.5 w-2.5 rounded-full transition-transform ${
                        item.checked ? 'translate-x-3.5 bg-black' : 'translate-x-0.5 bg-white'
                      }`}
                    />
                  </button>
                </div>
              ))}
            </div>

            {/* Discovery & Signing Details */}
            <div className="space-y-1.5 pt-1 border-t border-white/[0.08]">
              <div className="flex items-center justify-between text-[10px] text-white/55">
                <span>OAuth Discovery Endpoints</span>
                <span className="font-mono text-white/45">
                  Signing: {meta?.health.signingMode === 'hmac-env' ? 'MCP_SIGNING_SECRET (HS256)' : 'Auto JWKS (RS256)'}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {[
                  {
                    id: 'disc-pr',
                    label: 'Protected Resource',
                    url: meta?.endpoints.oauthProtectedResourceUrl || '',
                  },
                  {
                    id: 'disc-as',
                    label: 'Auth Server Metadata',
                    url: meta?.endpoints.oauthAuthorizationServerUrl || '',
                  },
                ].map((ep) => (
                  <div key={ep.id} className="flex items-center gap-1.5">
                    <span className="text-[10px] text-white/50 w-28 shrink-0">{ep.label}</span>
                    <div className="flex-1 min-w-0 rounded-[8px] glass-input px-2 py-1 font-mono text-[10px] text-white/80 truncate">
                      {ep.url}
                    </div>
                    <button
                      type="button"
                      onClick={() => ep.url && copyText(ep.id, ep.url)}
                      className="p-1.5 rounded-[8px] glass-control text-white/75 hover:text-white cursor-pointer shrink-0"
                      title="Copy URL"
                    >
                      {copiedId === ep.id ? <Check className="w-3 h-3 text-emerald-300" /> : <Copy className="w-3 h-3" />}
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {oauthDiag && (
              <div className="rounded-[11px] border border-white/15 bg-black/30 p-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-[10.5px] font-semibold">
                  <span className={oauthDiag.ok ? 'text-emerald-300' : 'text-amber-300'}>
                    {oauthDiag.ok ? 'All OAuth discovery checks passed' : 'Some OAuth checks need attention'}
                  </span>
                  <span className="font-mono text-[9.5px] text-white/45">
                    {formatDateTime(oauthDiag.checkedAt)}
                  </span>
                </div>
                {oauthDiag.checks.map((chk) => (
                  <div key={chk.id} className="flex items-start gap-2 text-[10.5px]">
                    {chk.ok ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <span className="font-medium text-white">{chk.label}</span>
                      <span className="text-white/55 ml-1.5">{chk.detail}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* ChatGPT & Claude.ai Setup Instructions */}
          <section className="rounded-[14px] border border-white/[0.10] bg-white/[0.035] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Globe className="w-4 h-4 text-white/85" />
                <span className="text-xs font-semibold text-white">ChatGPT &amp; Claude.ai Setup Guide</span>
              </div>
              <div className="flex gap-1">
                {[
                  { id: 'chatgpt' as const, label: 'ChatGPT' },
                  { id: 'claude' as const, label: 'Claude.ai' },
                ].map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setOauthGuidePlatform(p.id)}
                    className={`px-2.5 py-1 rounded-[8px] text-[10.5px] font-medium border cursor-pointer ${
                      oauthGuidePlatform === p.id
                        ? 'glass-active text-white'
                        : 'border-white/10 bg-white/[0.02] text-white/60 hover:text-white'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {oauthGuidePlatform === 'chatgpt' ? (
              <div className="space-y-2 text-[11px] text-white/75 leading-relaxed">
                <ol className="list-decimal list-inside space-y-1">
                  <li>
                    In ChatGPT, enable <strong className="text-white">Developer mode</strong> (Settings → Apps &amp; Connectors → Advanced) and click <strong className="text-white">Create / Add Custom MCP</strong>.
                  </li>
                  <li>
                    Enter MCP Server URL: <code className="px-1.5 py-0.5 rounded bg-black/50 text-white font-mono text-[10.5px]">{mcpEndpointUrl || 'https://thumbfeed.ai.studio/api/mcp'}</code>
                  </li>
                  <li>
                    Select <strong className="text-white">Authentication: OAuth</strong>. ChatGPT automatically discovers OAuth metadata and connects via Client ID Metadata Document (CIMD) or Dynamic Client Registration (DCR).
                  </li>
                  <li>
                    If entering OAuth credentials manually, create a Manual Client below using callback <code className="px-1 py-0.5 rounded bg-black/50 text-emerald-300 font-mono text-[10px]">https://chatgpt.com/connector_platform_oauth_redirect</code> and paste its Client ID &amp; Secret.
                  </li>
                  <li>
                    Sign in with Google on ThumbFeed&apos;s consent prompt and approve the requested permissions.
                  </li>
                </ol>
              </div>
            ) : (
              <div className="space-y-2 text-[11px] text-white/75 leading-relaxed">
                <ol className="list-decimal list-inside space-y-1">
                  <li>
                    In Claude.ai, open <strong className="text-white">Settings → Connectors → Add custom connector</strong>.
                  </li>
                  <li>
                    Paste Remote MCP Server URL: <code className="px-1.5 py-0.5 rounded bg-black/50 text-white font-mono text-[10.5px]">{mcpEndpointUrl || 'https://thumbfeed.ai.studio/api/mcp'}</code>
                  </li>
                  <li>
                    Leave Client ID/Secret blank to connect automatically via Client ID Metadata Document (CIMD) or Dynamic Client Registration (DCR), or expand <strong className="text-white">Advanced settings</strong> and paste a Manual Client ID &amp; Secret created below with callback <code className="px-1 py-0.5 rounded bg-black/50 text-emerald-300 font-mono text-[10px]">https://claude.ai/api/mcp/auth_callback</code>.
                  </li>
                  <li>
                    Click <strong className="text-white">Connect</strong>, sign in with your ThumbFeed Google account, and approve permissions.
                  </li>
                </ol>
              </div>
            )}
          </section>

          {/* Connected AI Applications (Active & Revoked Grants) */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-white/55">
                Connected AI Applications ({oauthGrants.length})
              </h3>
            </div>

            {oauthGrants.length === 0 ? (
              <div className="rounded-[14px] border border-dashed border-white/15 bg-white/[0.02] p-5 text-center space-y-1.5">
                <Link2 className="w-5 h-5 text-white/40 mx-auto" />
                <div className="text-xs font-medium text-white/80">No connected OAuth apps yet</div>
                <p className="text-[10.5px] text-white/50 max-w-sm mx-auto">
                  When you approve ChatGPT or Claude.ai on ThumbFeed&apos;s consent screen, the active connection will appear here with per-app permission editing and one-click revocation.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {oauthGrants.map((grant) => {
                  const busy = oauthBusyId === grant.id;
                  const editing = editingGrantId === grant.id;
                  return (
                    <div
                      key={grant.id}
                      className="rounded-[12px] border border-white/[0.10] bg-white/[0.03] p-3 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-semibold text-white truncate">
                              {grant.clientName}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9.5px] font-medium uppercase border ${
                                grant.status === 'active'
                                  ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                                  : grant.status === 'revoked'
                                    ? 'bg-red-500/15 border-red-400/30 text-red-300'
                                    : 'bg-amber-500/15 border-amber-400/30 text-amber-300'
                              }`}
                            >
                              {grant.status}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-white/[0.07] text-[9.5px] font-mono text-white/70">
                              {grant.registrationType} • {grant.permissions.length} perms
                            </span>
                          </div>
                          <div className="text-[10.5px] text-white/50 mt-0.5 truncate">
                            {grant.ownerEmail} • Client: <span className="font-mono">{grant.clientId}</span>
                          </div>
                        </div>

                        {grant.status === 'active' && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                if (editing) {
                                  setEditingGrantId(null);
                                } else {
                                  setEditingGrantId(grant.id);
                                  setEditingGrantPerms([...grant.permissions]);
                                }
                              }}
                              className="px-2 py-1 rounded-lg glass-control text-[10.5px] text-white/85 hover:text-white cursor-pointer"
                            >
                              {editing ? 'Cancel' : 'Permissions'}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleRevokeOAuthGrant(grant.id)}
                              className="px-2 py-1 rounded-lg border border-red-500/25 bg-red-500/10 hover:bg-red-500/20 text-[10.5px] text-red-300 cursor-pointer disabled:opacity-40"
                            >
                              Revoke
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-white/45">
                        <span>Connected: {formatDateTime(grant.createdAt)}</span>
                        <span>Last used: {formatDateTime(grant.lastUsedAt)}</span>
                        <span>Calls: {grant.usageCount}</span>
                      </div>

                      {editing && (
                        <div className="pt-2 border-t border-white/10 space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-44 overflow-y-auto pr-1 categories-scroll">
                            {(meta?.permissions || []).map((perm) => {
                              const locked =
                                !grant.ownerIsAdmin && !NON_ADMIN_ALLOWED_PERMISSIONS.has(perm.id);
                              const checked = editingGrantPerms.includes(perm.id) && !locked;
                              return (
                                <label
                                  key={perm.id}
                                  className={`flex items-start gap-2 p-2 rounded-[8px] border text-left ${
                                    locked
                                      ? 'border-white/[0.05] opacity-40 cursor-not-allowed'
                                      : checked
                                        ? 'border-white/25 bg-white/[0.07] cursor-pointer'
                                        : 'border-white/[0.08] bg-white/[0.02] cursor-pointer'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    disabled={locked}
                                    checked={checked}
                                    onChange={() =>
                                      !locked &&
                                      setEditingGrantPerms((prev) =>
                                        prev.includes(perm.id)
                                          ? prev.filter((p) => p !== perm.id)
                                          : [...prev, perm.id]
                                      )
                                    }
                                    className="mt-0.5 accent-white"
                                  />
                                  <span className="text-[10.5px] text-white leading-tight">
                                    {perm.label}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleSaveGrantPermissions(grant.id)}
                              className="px-3 py-1 rounded-lg bg-white text-black text-[11px] font-semibold cursor-pointer"
                            >
                              Save Permissions
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Registered OAuth Clients (Manual + Dynamic Client Registration) */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-white/55">
                Registered OAuth Clients ({oauthClients.length})
              </h3>
              <button
                type="button"
                onClick={() => setShowOAuthClientForm((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] bg-white text-black hover:bg-white/90 text-[11px] font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{showOAuthClientForm ? 'Cancel' : 'Register Manual Client'}</span>
              </button>
            </div>

            {showOAuthClientForm && (
              <form
                onSubmit={handleCreateOAuthClient}
                className="rounded-[14px] border border-white/15 bg-white/[0.04] p-3.5 space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-[10.5px] font-medium text-white/70 block">
                      Application Name
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={100}
                      value={newClientName}
                      onChange={(e) => setNewClientName(e.target.value)}
                      placeholder="e.g. ChatGPT ThumbFeed Connector"
                      className="w-full rounded-[10px] glass-input px-2.5 py-1.5 text-xs text-white placeholder-white/35 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10.5px] font-medium text-white/70 block">
                      Client Authentication Method
                    </label>
                    <select
                      value={newClientAuthMethod}
                      onChange={(e) =>
                        setNewClientAuthMethod(e.target.value as OAuthTokenEndpointAuthMethod)
                      }
                      className="w-full rounded-[10px] glass-input px-2.5 py-1.5 text-xs text-white bg-black/60 focus:outline-none"
                    >
                      <option value="client_secret_post">Client Secret (POST body)</option>
                      <option value="client_secret_basic">Client Secret (HTTP Basic)</option>
                      <option value="none">Public PKCE Client (No secret)</option>
                    </select>
                  </div>
                </div>

                {/* Authorized Callback URLs */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[10.5px] font-medium text-white/70">
                      Authorized Callback URLs (Exact Match Required)
                    </span>
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          addNewClientCallbackPreset(
                            'https://chatgpt.com/connector_platform_oauth_redirect'
                          )
                        }
                        className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] text-white cursor-pointer"
                      >
                        + ChatGPT Callback
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          addNewClientCallbackPreset('https://claude.ai/api/mcp/auth_callback')
                        }
                        className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] text-white cursor-pointer"
                      >
                        + Claude.ai Callback
                      </button>
                      <button
                        type="button"
                        onClick={() => addNewClientCallbackPreset('http://127.0.0.1/callback')}
                        className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] text-white cursor-pointer"
                      >
                        + Localhost
                      </button>
                    </div>
                  </div>

                  <div className="flex gap-1.5">
                    <input
                      type="url"
                      value={newCallbackInput}
                      onChange={(e) => setNewCallbackInput(e.target.value)}
                      placeholder="https://chatgpt.com/connector_platform_oauth_redirect"
                      className="flex-1 rounded-[10px] glass-input px-2.5 py-1.5 text-xs font-mono text-white placeholder-white/35 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (newCallbackInput.trim()) {
                          addNewClientCallbackPreset(newCallbackInput);
                          setNewCallbackInput('');
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-[10px] glass-control text-xs text-white cursor-pointer"
                    >
                      Add
                    </button>
                  </div>

                  <div className="space-y-1">
                    {newClientCallbacks.map((uri) => (
                      <div
                        key={uri}
                        className="flex items-center justify-between gap-2 rounded-[8px] bg-black/35 border border-white/10 px-2.5 py-1 text-[10.5px] font-mono text-white/85"
                      >
                        <span className="truncate">{uri}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setNewClientCallbacks((prev) => prev.filter((u) => u !== uri))
                          }
                          className="text-white/50 hover:text-red-300 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowOAuthClientForm(false)}
                    className="px-3 py-1.5 rounded-lg text-[11px] text-white/65 hover:text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={
                      creatingOAuthClient || !newClientName.trim() || newClientCallbacks.length === 0
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white text-black hover:bg-white/90 disabled:opacity-40 text-[11px] font-semibold cursor-pointer"
                  >
                    {creatingOAuthClient ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5" />
                    )}
                    <span>Create OAuth Client</span>
                  </button>
                </div>
              </form>
            )}

            {oauthClients.length === 0 ? (
              <div className="rounded-[14px] border border-dashed border-white/15 bg-white/[0.02] p-5 text-center space-y-1.5">
                <Bot className="w-5 h-5 text-white/40 mx-auto" />
                <div className="text-xs font-medium text-white/80">No registered OAuth clients yet</div>
                <p className="text-[10.5px] text-white/50 max-w-sm mx-auto">
                  ChatGPT and Claude.ai register automatically via DCR when connecting, or you can manually register a Client ID &amp; Client Secret above.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {oauthClients.map((client) => {
                  const busy = oauthBusyId === client.id;
                  const editingCbs = editingClientCallbacksId === client.id;
                  return (
                    <div
                      key={client.id}
                      className="rounded-[12px] border border-white/[0.10] bg-white/[0.03] p-3 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-semibold text-white truncate">
                              {client.clientName}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9.5px] font-medium uppercase border ${
                                client.enabled
                                  ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                                  : 'bg-red-500/15 border-red-400/30 text-red-300'
                              }`}
                            >
                              {client.enabled ? 'enabled' : 'disabled'}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-white/[0.07] text-[9.5px] font-mono text-white/70">
                              {client.registrationType} • {client.tokenEndpointAuthMethod}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 text-[10.5px] font-mono text-white/55 mt-0.5 flex-wrap">
                            <span>ID: {client.clientId}</span>
                            <button
                              type="button"
                              onClick={() => copyText(`cid-${client.id}`, client.clientId)}
                              className="text-white/60 hover:text-white cursor-pointer"
                              title="Copy Client ID"
                            >
                              {copiedId === `cid-${client.id}` ? (
                                <Check className="w-3 h-3 text-emerald-300 inline" />
                              ) : (
                                <Copy className="w-3 h-3 inline" />
                              )}
                            </button>
                            {client.maskedSecret && (
                              <span className="text-white/40">• Secret: {client.maskedSecret}</span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              if (editingCbs) {
                                setEditingClientCallbacksId(null);
                              } else {
                                setEditingClientCallbacksId(client.id);
                                setEditingCallbacksText(client.redirectUris.join('\n'));
                              }
                            }}
                            title="Edit authorized callback URLs"
                            className="p-1.5 rounded-lg glass-control text-white/70 hover:text-white cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          {client.tokenEndpointAuthMethod !== 'none' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleOAuthClientAction(client.id, 'rotate_secret')}
                              title="Rotate Client Secret"
                              className="p-1.5 rounded-lg glass-control text-white/70 hover:text-white cursor-pointer disabled:opacity-40"
                            >
                              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              handleOAuthClientAction(
                                client.id,
                                client.enabled ? 'disable' : 'enable'
                              )
                            }
                            className="px-2 py-1 rounded-lg glass-control text-[10.5px] text-white/80 hover:text-white cursor-pointer"
                          >
                            {client.enabled ? 'Disable' : 'Enable'}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDeleteOAuthClient(client.id)}
                            title="Delete client"
                            className="p-1.5 rounded-lg border border-red-500/25 bg-red-500/10 hover:bg-red-500/20 text-red-300 cursor-pointer disabled:opacity-40"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="text-[10px] text-white/50 font-mono truncate">
                        Callbacks: {client.redirectUris.join(', ')}
                      </div>

                      {editingCbs && (
                        <div className="pt-2 border-t border-white/10 space-y-2">
                          <label className="text-[10px] text-white/60 block">
                            One authorized callback URL per line (no wildcards):
                          </label>
                          <textarea
                            rows={3}
                            value={editingCallbacksText}
                            onChange={(e) => setEditingCallbacksText(e.target.value)}
                            className="w-full rounded-[9px] glass-input p-2 font-mono text-[10.5px] text-white focus:outline-none"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingClientCallbacksId(null)}
                              className="px-2.5 py-1 rounded-lg text-[10.5px] text-white/65 hover:text-white cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleSaveClientCallbacks(client)}
                              className="px-3 py-1 rounded-lg bg-white text-black text-[10.5px] font-semibold cursor-pointer"
                            >
                              Save Callbacks
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 1: API KEYS & PERMISSIONS */}
      {subTab === 'keys' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-white/55">
                API Keys ({keys.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setShowCreateForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] bg-white text-black hover:bg-white/90 text-[11px] font-semibold transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{showCreateForm ? 'Cancel' : 'New API Key'}</span>
            </button>
          </div>

          {showCreateForm && (
            <form
              onSubmit={handleCreateKey}
              className="rounded-[14px] border border-white/15 bg-white/[0.04] p-3.5 space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[10.5px] font-medium text-white/70 block">
                    Key Name
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={newKeyName}
                    onChange={(e) => setNewKeyName(e.target.value)}
                    placeholder="e.g. Claude Code Laptop, Cursor Team"
                    className="w-full rounded-[10px] glass-input px-2.5 py-1.5 text-xs text-white placeholder-white/35 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10.5px] font-medium text-white/70 block">
                    Expiration Date (Optional)
                  </label>
                  <input
                    type="date"
                    value={newKeyExpiry}
                    min={new Date(Date.now() + 86400000).toISOString().slice(0, 10)}
                    onChange={(e) => setNewKeyExpiry(e.target.value)}
                    className="w-full rounded-[10px] glass-input px-2.5 py-1.5 text-xs text-white focus:outline-none"
                  />
                </div>
              </div>

              {/* Permission Presets */}
              <div className="space-y-1.5">
                <label className="text-[10.5px] font-medium text-white/70 block">
                  Permission Preset
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    {
                      id: 'readonly' as McpPermissionPreset,
                      title: 'Read Only',
                      desc: 'View & search only',
                    },
                    {
                      id: 'editor' as McpPermissionPreset,
                      title: 'Editor',
                      desc: meta?.isAdmin ? 'Manage library & boards' : 'Read + personal boards',
                    },
                    {
                      id: 'custom' as McpPermissionPreset,
                      title: 'Custom',
                      desc: 'Choose permissions',
                    },
                  ].map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handlePresetChange(p.id)}
                      className={`text-left p-2 rounded-[10px] border transition-all cursor-pointer ${
                        newKeyPreset === p.id
                          ? 'glass-active border-white/30 text-white'
                          : 'border-white/10 bg-white/[0.025] text-white/70 hover:text-white'
                      }`}
                    >
                      <div className="text-[11px] font-semibold">{p.title}</div>
                      <div className="text-[9.5px] text-white/50 truncate">{p.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Granular Permissions */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-medium text-white/70">
                    Granular Permissions ({newKeyPerms.length} selected)
                  </span>
                  {!meta?.isAdmin && (
                    <span className="text-[10px] text-white/45 flex items-center gap-1">
                      <Lock className="w-3 h-3" /> Catalog mutations require Admin
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-48 overflow-y-auto pr-1 categories-scroll">
                  {(meta?.permissions || []).map((perm) => {
                    const lockedForUser =
                      !meta?.isAdmin && !NON_ADMIN_ALLOWED_PERMISSIONS.has(perm.id);
                    const checked = newKeyPerms.includes(perm.id) && !lockedForUser;
                    return (
                      <label
                        key={perm.id}
                        className={`flex items-start gap-2 p-2 rounded-[9px] border text-left transition-colors ${
                          lockedForUser
                            ? 'border-white/[0.05] bg-white/[0.015] opacity-45 cursor-not-allowed'
                            : checked
                              ? 'border-white/25 bg-white/[0.07] cursor-pointer'
                              : 'border-white/[0.08] bg-white/[0.02] hover:bg-white/[0.04] cursor-pointer'
                        }`}
                      >
                        <input
                          type="checkbox"
                          disabled={lockedForUser}
                          checked={checked}
                          onChange={() => !lockedForUser && togglePermission(perm.id)}
                          className="mt-0.5 rounded border-white/30 bg-transparent accent-white"
                        />
                        <div className="min-w-0">
                          <div className="text-[10.5px] font-medium text-white leading-tight flex items-center gap-1">
                            <span className="truncate">{perm.label}</span>
                            {lockedForUser && <Lock className="w-2.5 h-2.5 text-white/50 shrink-0" />}
                          </div>
                          <div className="text-[9.5px] text-white/45 leading-snug mt-0.5">
                            {perm.description}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCreateForm(false)}
                  className="px-3 py-1.5 rounded-lg text-[11px] text-white/65 hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingKey || !newKeyName.trim()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white text-black hover:bg-white/90 disabled:opacity-40 text-[11px] font-semibold cursor-pointer"
                >
                  {creatingKey ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
                  <span>Generate Key</span>
                </button>
              </div>
            </form>
          )}

          {keys.length === 0 ? (
            <div className="rounded-[14px] border border-dashed border-white/15 bg-white/[0.02] p-6 text-center space-y-2">
              <Shield className="w-6 h-6 text-white/40 mx-auto" />
              <div className="text-xs font-medium text-white/80">No MCP API keys yet</div>
              <p className="text-[11px] text-white/50 max-w-xs mx-auto">
                Create a Read Only or Editor API key to let OpenCode, Claude Code, Cursor, or Gemini CLI access ThumbFeed safely.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {keys.map((k) => {
                const busy = keyActionBusyId === k.id;
                return (
                  <div
                    key={k.id}
                    className="rounded-[12px] border border-white/[0.10] bg-white/[0.03] p-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold text-white truncate">{k.name}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9.5px] font-medium uppercase tracking-wide border ${
                              k.status === 'active'
                                ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                                : k.status === 'revoked'
                                  ? 'bg-red-500/15 border-red-400/30 text-red-300'
                                  : 'bg-amber-500/15 border-amber-400/30 text-amber-300'
                            }`}
                          >
                            {k.status}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-white/[0.07] text-[9.5px] font-mono text-white/70">
                            {k.preset} ({k.permissions.length})
                          </span>
                        </div>
                        <div className="text-[10.5px] font-mono text-white/50 mt-0.5">
                          {k.maskedKey}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleKeyAction(k.id, 'regenerate')}
                          title="Regenerate secret"
                          className="p-1.5 rounded-lg glass-control text-white/70 hover:text-white cursor-pointer disabled:opacity-40"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                        </button>
                        {k.status === 'revoked' ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleKeyAction(k.id, 'activate')}
                            className="px-2 py-1 rounded-lg glass-control text-[10.5px] text-emerald-300 hover:text-emerald-200 cursor-pointer disabled:opacity-40"
                          >
                            Re-enable
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleKeyAction(k.id, 'revoke')}
                            className="px-2 py-1 rounded-lg glass-control text-[10.5px] text-amber-300 hover:text-amber-200 cursor-pointer disabled:opacity-40"
                          >
                            Revoke
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDeleteKey(k.id)}
                          title="Delete key"
                          className="p-1.5 rounded-lg border border-red-500/25 bg-red-500/10 hover:bg-red-500/20 text-red-300 cursor-pointer disabled:opacity-40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-white/45">
                      <span>Created: {formatDateTime(k.createdAt)}</span>
                      <span>Last used: {formatDateTime(k.lastUsedAt)}</span>
                      <span>Calls: {k.usageCount}</span>
                      {k.expiresAt && <span>Expires: {formatDateTime(k.expiresAt)}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: CONNECT & TEST */}
      {subTab === 'connect' && (
        <div className="space-y-4">
          {/* Live Connection Tester */}
          <section className="rounded-[14px] border border-white/[0.10] bg-white/[0.035] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Zap className="w-4 h-4 text-white/85" />
                <span className="text-xs font-semibold text-white">Live Connection Test</span>
              </div>
              <button
                type="button"
                disabled={testingConn}
                onClick={handleTestConnection}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] bg-white text-black hover:bg-white/90 disabled:opacity-50 text-[11px] font-semibold cursor-pointer"
              >
                {testingConn ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Zap className="w-3.5 h-3.5" />
                )}
                <span>{testingConn ? 'Testing...' : 'Test Connection'}</span>
              </button>
            </div>

            <input
              type="password"
              value={testApiKeyInput}
              onChange={(e) => setTestApiKeyInput(e.target.value)}
              placeholder="Optional: paste tf_mcp_... key for full authenticated handshake test"
              className="w-full rounded-[10px] glass-input px-2.5 py-1.5 text-xs text-white placeholder-white/35 focus:outline-none font-mono"
            />

            {testResult && (
              <div
                className={`rounded-[10px] border px-3 py-2 text-[11px] leading-snug ${
                  testResult.ok
                    ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
                    : 'border-red-400/30 bg-red-500/10 text-red-200'
                }`}
              >
                {testResult.message}
              </div>
            )}
          </section>

          {/* Image Delivery & MCP Apps Diagnostics */}
          <section className="rounded-[14px] border border-white/[0.10] bg-white/[0.035] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Stethoscope className="w-4 h-4 text-white/85" />
                <div>
                  <div className="text-xs font-semibold text-white">
                    Image Delivery &amp; Interactive Gallery Diagnostics
                  </div>
                  <div className="text-[10.5px] text-white/55">
                    Verifies Base64 AI vision bytes, unauthenticated cross-origin signed media URLs, 403 expiry gate, and MCP Apps UI CSP.
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={testingImages}
                onClick={handleRunImageDiagnostics}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] glass-control text-white text-[11px] font-medium cursor-pointer disabled:opacity-50"
              >
                {testingImages ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Stethoscope className="w-3.5 h-3.5" />
                )}
                <span>{testingImages ? 'Checking...' : 'Check Image Delivery'}</span>
              </button>
            </div>

            {imageDiagResult && (
              <div className="space-y-2 pt-1">
                <div className="space-y-1.5">
                  {imageDiagResult.checks.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-[10px] border border-white/10 bg-black/30 px-2.5 py-2 flex items-start gap-2"
                    >
                      {c.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-[11px] font-medium text-white flex items-center gap-2">
                          <span>{c.label}</span>
                          {typeof c.statusCode === 'number' && (
                            <span className="font-mono text-[10px] text-white/45">
                              HTTP {c.statusCode}
                            </span>
                          )}
                        </div>
                        <div className="text-[10.5px] text-white/60 break-all">{c.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="rounded-[10px] border border-white/10 bg-white/[0.025] px-2.5 py-2 text-[10.5px] text-white/60 leading-relaxed">
                  Note: Base64 image blocks allow compatible AI models to visually analyze thumbnails directly. Inline gallery rendering in chat requires a host client supporting MCP Apps (<span className="font-mono">text/html;profile=mcp-app</span>) or external signed HTTPS image loading (such as ChatGPT custom connectors).
                </div>
              </div>
            )}
          </section>

          {/* Ready-to-copy Client Configs */}
          <section className="rounded-[14px] border border-white/[0.10] bg-white/[0.035] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-semibold text-white">Client Configuration Examples</span>
              {revealedSecret && (
                <label className="inline-flex items-center gap-1.5 text-[10.5px] text-white/75 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeCreatedSecretInSnippet}
                    onChange={(e) => setIncludeCreatedSecretInSnippet(e.target.checked)}
                    className="accent-white"
                  />
                  <span>Include new key in snippet</span>
                </label>
              )}
            </div>

            <div className="flex flex-wrap gap-1">
              {[
                { id: 'freebuff' as AgentClientId, label: 'Freebuff' },
                { id: 'opencode' as AgentClientId, label: 'OpenCode' },
                { id: 'claude' as AgentClientId, label: 'Claude Code' },
                { id: 'cursor' as AgentClientId, label: 'Cursor' },
                { id: 'universal' as AgentClientId, label: 'Windsurf / VS Code / n8n' },
                { id: 'gemini' as AgentClientId, label: 'Gemini CLI' },
                { id: 'codex' as AgentClientId, label: 'Codex' },
                { id: 'http' as AgentClientId, label: 'HTTP / curl' },
              ].map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedClient(c.id)}
                  className={`px-2.5 py-1 rounded-[8px] text-[11px] font-medium transition-all cursor-pointer border ${
                    selectedClient === c.id
                      ? 'glass-active text-white'
                      : 'border-white/10 bg-white/[0.02] text-white/60 hover:text-white'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <pre className="rounded-[10px] bg-black/50 border border-white/15 p-3 text-[10.5px] font-mono text-white/90 overflow-x-auto leading-relaxed">
                {clientSnippet}
              </pre>
              <button
                type="button"
                onClick={() => copyText('snippet', clientSnippet)}
                className="absolute top-2 right-2 inline-flex items-center gap-1 px-2 py-1 rounded-md glass-control text-[10px] text-white cursor-pointer"
              >
                {copiedId === 'snippet' ? <Check className="w-3 h-3 text-emerald-300" /> : <Copy className="w-3 h-3" />}
                <span>{copiedId === 'snippet' ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: AVAILABLE TOOLS */}
      {subTab === 'tools' && (
        <div className="space-y-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-white/40 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={toolSearch}
              onChange={(e) => setToolSearch(e.target.value)}
              placeholder="Search MCP tools..."
              className="w-full rounded-[10px] glass-input pl-8 pr-3 py-1.5 text-xs text-white placeholder-white/35 focus:outline-none"
            />
          </div>

          <div className="space-y-1.5 max-h-[360px] overflow-y-auto pr-1 categories-scroll">
            {filteredTools.map((tool) => (
              <div
                key={tool.name}
                className="rounded-[11px] border border-white/[0.08] bg-white/[0.025] p-2.5 space-y-1"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] font-semibold text-white">
                      {tool.name}
                    </span>
                    <span className="text-[10px] text-white/50">{tool.title}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9px] font-medium ${
                        tool.readOnly
                          ? 'bg-sky-500/15 text-sky-300'
                          : 'bg-amber-500/15 text-amber-300'
                      }`}
                    >
                      {tool.readOnly ? 'read-only' : 'mutation'}
                    </span>
                    {tool.requiredPermissions.map((p) => (
                      <span
                        key={p}
                        className="px-1.5 py-0.5 rounded bg-white/[0.07] font-mono text-[9px] text-white/65"
                      >
                        {p}
                      </span>
                    ))}
                  </div>
                </div>
                <p className="text-[10.5px] text-white/60 leading-snug">{tool.description}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 4: ACTIVITY & AUDIT LOGS */}
      {subTab === 'logs' && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative flex-1 min-w-[160px]">
              <Search className="w-3.5 h-3.5 text-white/40 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && refreshLogs()}
                placeholder="Filter by tool, key, ID, or error..."
                className="w-full rounded-[10px] glass-input pl-8 pr-3 py-1.5 text-xs text-white placeholder-white/35 focus:outline-none"
              />
            </div>

            <select
              value={logStatusFilter}
              onChange={(e) =>
                setLogStatusFilter(e.target.value as 'all' | 'success' | 'error' | 'denied')
              }
              className="rounded-[10px] glass-input px-2.5 py-1.5 text-xs text-white focus:outline-none bg-black/50"
            >
              <option value="all">All Status</option>
              <option value="success">Success</option>
              <option value="denied">Denied</option>
              <option value="error">Errors</option>
            </select>

            <button
              type="button"
              onClick={refreshLogs}
              disabled={loadingLogs}
              className="p-1.5 rounded-[10px] glass-control text-white/80 hover:text-white cursor-pointer"
              title="Refresh logs"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingLogs ? 'animate-spin' : ''}`} />
            </button>

            {logs.length > 0 && (
              <button
                type="button"
                onClick={handleClearLogs}
                className="px-2.5 py-1.5 rounded-[10px] border border-red-500/25 bg-red-500/10 hover:bg-red-500/20 text-[10.5px] text-red-300 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>

          {logs.length === 0 ? (
            <div className="rounded-[14px] border border-dashed border-white/15 bg-white/[0.02] p-6 text-center space-y-1.5">
              <Activity className="w-5 h-5 text-white/40 mx-auto" />
              <div className="text-xs font-medium text-white/75">No recent MCP activity</div>
              <p className="text-[10.5px] text-white/45">
                Tool calls, denied permission checks, and errors will appear here.
              </p>
            </div>
          ) : (
            <div className="space-y-1.5 max-h-[340px] overflow-y-auto pr-1 categories-scroll">
              {logs.map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-[10px] border border-white/[0.08] bg-white/[0.025] p-2.5 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase ${
                          entry.status === 'success'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : entry.status === 'denied'
                              ? 'bg-amber-500/15 text-amber-300'
                              : 'bg-red-500/15 text-red-300'
                        }`}
                      >
                        {entry.status}
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-white truncate">
                        {entry.toolName}
                      </span>
                      <span className="text-[10px] text-white/50 truncate">
                        via {entry.keyName}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-white/45 shrink-0">
                      {entry.durationMs}ms
                    </span>
                  </div>

                  {entry.summary && (
                    <div className="text-[10.5px] text-white/70">{entry.summary}</div>
                  )}
                  {entry.error && (
                    <div className="text-[10.5px] text-red-300">{entry.error}</div>
                  )}
                  <div className="flex items-center justify-between gap-2 text-[9.5px] text-white/40">
                    <span>{formatDateTime(entry.timestamp)}</span>
                    {entry.affectedIds && entry.affectedIds.length > 0 && (
                      <span className="font-mono truncate max-w-[220px]">
                        IDs: {entry.affectedIds.join(', ')}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
