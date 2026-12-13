'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Stethoscope,
  Trash2,
  Youtube,
} from 'lucide-react';
import { useAuth } from '../lib/authContext';
import { clearYouTubeMetadataCache } from '../lib/youtubeMetadataCache';

interface YouTubeConfigStatus {
  configured: boolean;
  source: 'env' | 'settings' | 'none';
  maskedApiKey: string | null;
  updatedAt: string | null;
  lastVerifiedAt: string | null;
  estimatedQuotaUnitsToday: number;
  quotaDayKey: string;
}

interface YouTubeSettingsPanelProps {
  isActive?: boolean;
  onSyncComplete?: () => void;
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

export const YouTubeSettingsPanel: React.FC<YouTubeSettingsPanelProps> = ({
  isActive = true,
  onSyncComplete,
}) => {
  const { isAdmin, getIdToken } = useAuth();
  const [status, setStatus] = useState<YouTubeConfigStatus | null>(null);
  const [loading, setLoading] = useState(true);

  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKeyInput, setShowKeyInput] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [syncFeedback, setSyncFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const loadConfig = useCallback(async () => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetch('/api/youtube/config', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = (await res.json()) as YouTubeConfigStatus;
        setStatus(data);
      }
    } catch {
      // Ignore silent load errors
    } finally {
      setLoading(false);
    }
  }, [getIdToken, isAdmin]);

  useEffect(() => {
    if (isActive) {
      void loadConfig();
    }
  }, [isActive, loadConfig]);

  const handleSaveAndVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = apiKeyInput.trim();
    if (!trimmed) return;

    setSaving(true);
    setFeedback(null);
    try {
      const token = await getIdToken();
      if (!token) {
        setFeedback({ ok: false, text: 'Please sign in as admin to update YouTube API settings.' });
        return;
      }

      const res = await fetch('/api/youtube/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ apiKey: trimmed, verify: true }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setFeedback({
          ok: false,
          text: data?.error || 'Could not verify or save that YouTube Data API v3 key.',
        });
        return;
      }

      setStatus(data as YouTubeConfigStatus);
      setApiKeyInput('');
      setShowKeyInput(false);
      setFeedback({ ok: true, text: 'YouTube Data API v3 key verified and saved securely.' });
    } catch {
      setFeedback({ ok: false, text: 'Network error saving YouTube API key.' });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetch('/api/youtube/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok) {
        setFeedback({ ok: true, text: data.message || 'YouTube Data API v3 key is active.' });
        await loadConfig();
      } else {
        setFeedback({
          ok: false,
          text: data?.message || data?.error || 'YouTube API connection check failed.',
        });
      }
    } catch {
      setFeedback({ ok: false, text: 'Could not reach YouTube API test route.' });
    } finally {
      setTesting(false);
    }
  };

  const handleClear = async () => {
    setClearing(true);
    setFeedback(null);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetch('/api/youtube/config', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        setStatus(data as YouTubeConfigStatus);
        setFeedback({ ok: true, text: 'Saved YouTube Data API v3 key removed.' });
      } else {
        setFeedback({ ok: false, text: data?.error || 'Failed to remove saved API key.' });
      }
    } catch {
      setFeedback({ ok: false, text: 'Network error removing saved key.' });
    } finally {
      setClearing(false);
    }
  };

  const handleSyncLibrary = async () => {
    setSyncing(true);
    setSyncFeedback(null);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetch('/api/youtube/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setSyncFeedback({
          ok: false,
          text: data?.error || 'Failed to sync YouTube thumbnails.',
        });
        return;
      }

      clearYouTubeMetadataCache();
      await loadConfig();
      onSyncComplete?.();

      setSyncFeedback({
        ok: true,
        text: `Synced ${data.syncedCount} YouTube video${data.syncedCount === 1 ? '' : 's'} (${data.updatedCount} library record${data.updatedCount === 1 ? '' : 's'} updated; ${data.skippedNonYouTube} non-YouTube thumbnail${data.skippedNonYouTube === 1 ? '' : 's'} left untouched).`,
      });
    } catch {
      setSyncFeedback({ ok: false, text: 'Network error syncing YouTube library.' });
    } finally {
      setSyncing(false);
    }
  };

  if (!isAdmin) {
    return (
      <div className="p-4 rounded-[14px] bg-white/[0.04] border border-white/[0.08] text-xs text-white/60">
        YouTube Data API v3 configuration is restricted to administrators.
      </div>
    );
  }

  if (loading && !status) {
    return (
      <div className="flex items-center justify-center py-12 gap-2 text-xs text-white/55">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>Loading YouTube Data API v3 settings...</span>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 1. Connection & Key Status */}
      <div className="p-3.5 rounded-[14px] bg-white/[0.04] border border-white/[0.08] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Youtube className="w-4 h-4 text-[#FF0000]" />
            <span className="text-xs font-semibold text-white">YouTube Data API v3</span>
          </div>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-medium border flex items-center gap-1 ${
              status?.configured
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                : 'bg-white/[0.06] border-white/15 text-white/60'
            }`}
          >
            <ShieldCheck className="w-3 h-3" />
            <span>
              {status?.source === 'env'
                ? 'Configured via Env'
                : status?.source === 'settings'
                  ? `Saved (${status.maskedApiKey})`
                  : 'Not Configured'}
            </span>
          </span>
        </div>

        <p className="text-[11px] text-white/55 leading-relaxed">
          Pulls real view counts and exact video upload dates for YouTube-linked thumbnails. Uploaded images, Pinterest pins, and movie posters continue using their existing stats untouched.
        </p>

        {status?.source === 'env' ? (
          <div className="flex items-center justify-between gap-2 p-2.5 rounded-[10px] bg-emerald-500/10 border border-emerald-500/20">
            <span className="text-[11px] text-emerald-200">
              Using server environment <code className="font-mono">YOUTUBE_API_KEY</code>.
            </span>
            <button
              type="button"
              onClick={handleTest}
              disabled={testing}
              className="px-2.5 py-1 rounded-[8px] glass-control text-[11px] font-medium text-white flex items-center gap-1 cursor-pointer"
            >
              {testing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Stethoscope className="w-3 h-3" />}
              <span>Test</span>
            </button>
          </div>
        ) : (
          <form onSubmit={handleSaveAndVerify} className="space-y-2.5 pt-1 border-t border-white/[0.08]">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="youtube-api-key-input" className="text-[11px] font-medium text-white/75 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-white/60" />
                <span>API Key</span>
              </label>
              <a
                href="https://console.cloud.google.com/apis/library/youtube.googleapis.com"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[10.5px] text-white/70 hover:text-white underline"
              >
                <span>Google Cloud Console</span>
                <ExternalLink className="w-2.5 h-2.5" />
              </a>
            </div>

            <div className="relative flex items-center">
              <input
                id="youtube-api-key-input"
                type={showKeyInput ? 'text' : 'password'}
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={status?.maskedApiKey || 'Paste your AIza... YouTube Data API v3 key'}
                autoComplete="off"
                spellCheck={false}
                required
                className="w-full rounded-[9px] glass-input pl-3 pr-9 py-2 text-xs font-mono text-white placeholder:text-white/30 outline-none"
              />
              <button
                type="button"
                onClick={() => setShowKeyInput((prev) => !prev)}
                aria-label={showKeyInput ? 'Hide API key' : 'Show API key'}
                className="absolute right-2 p-1 text-white/45 hover:text-white cursor-pointer"
              >
                {showKeyInput ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div className="flex items-center gap-1.5">
                {status?.source === 'settings' && (
                  <>
                    <button
                      type="button"
                      onClick={handleTest}
                      disabled={testing || saving || clearing}
                      className="px-2.5 py-1.5 rounded-[8px] glass-control text-[11px] font-medium text-white/85 hover:text-white flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      {testing ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Stethoscope className="w-3 h-3" />
                      )}
                      <span>Test Key</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleClear}
                      disabled={clearing || saving || testing}
                      className="px-2.5 py-1.5 rounded-[8px] text-[11px] text-red-300 hover:bg-red-500/10 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Clear</span>
                    </button>
                  </>
                )}
              </div>

              <button
                type="submit"
                disabled={saving || !apiKeyInput.trim()}
                className="px-3.5 py-1.5 rounded-[9px] bg-white text-black hover:bg-white/90 disabled:opacity-45 text-[11.5px] font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                {saving && <Loader2 className="w-3 h-3 animate-spin" />}
                <span>{saving ? 'Verifying...' : 'Verify & Save'}</span>
              </button>
            </div>
          </form>
        )}

        {feedback && (
          <div
            className={`px-2.5 py-2 rounded-[9px] text-[11px] flex items-center gap-2 border ${
              feedback.ok
                ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
                : 'bg-red-500/10 border-red-500/25 text-red-200'
            }`}
          >
            {feedback.ok ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}
      </div>

      {/* 2. Batch Sync Library YouTube Stats */}
      <div className="p-3.5 rounded-[14px] bg-white/[0.04] border border-white/[0.08] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-white">Sync Existing YouTube Library</span>
          {status?.lastVerifiedAt && (
            <span className="text-[10.5px] text-white/45">
              Verified {formatDateTime(status.lastVerifiedAt)}
            </span>
          )}
        </div>

        <p className="text-[11px] text-white/55 leading-relaxed">
          Refresh real view counts and upload dates across all saved YouTube thumbnails in batches of 50 (only ~1 quota unit per 50 videos).
        </p>

        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleSyncLibrary}
            disabled={!status?.configured || syncing}
            className="px-3.5 py-2 rounded-[9px] bg-white text-black hover:bg-white/90 disabled:opacity-40 text-[11.5px] font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'Syncing YouTube Stats...' : 'Sync YouTube Views & Dates'}</span>
          </button>

          {!status?.configured && (
            <span className="text-[10.5px] text-white/45">Save an API key above to enable sync</span>
          )}
        </div>

        {syncFeedback && (
          <div
            className={`px-2.5 py-2 rounded-[9px] text-[11px] flex items-center gap-2 border ${
              syncFeedback.ok
                ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
                : 'bg-red-500/10 border-red-500/25 text-red-200'
            }`}
          >
            {syncFeedback.ok ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{syncFeedback.text}</span>
          </div>
        )}
      </div>

      {/* 3. API Quota & Setup Help */}
      <div className="p-3.5 rounded-[14px] bg-white/[0.04] border border-white/[0.08] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-white/70" />
            <span className="text-xs font-semibold text-white">Estimated Daily Quota</span>
          </div>
          <span className="text-[10.5px] font-mono tabular-nums text-white/65">
            {status?.estimatedQuotaUnitsToday ?? 0} / 10,000 units ({status?.quotaDayKey || 'today'})
          </span>
        </div>

        <details className="text-[11px] text-white/55">
          <summary className="cursor-pointer hover:text-white/85 select-none">
            How to get a free YouTube Data API v3 key
          </summary>
          <ol className="mt-2 space-y-1 pl-4 list-decimal text-white/60 leading-relaxed">
            <li>Open Google Cloud Console, select or create a project, and enable YouTube Data API v3.</li>
            <li>Go to Credentials → Create Credentials → API key.</li>
            <li>Optionally restrict the key to YouTube Data API v3, then paste it above.</li>
          </ol>
        </details>
      </div>
    </div>
  );
};

export default YouTubeSettingsPanel;
