'use client';

import React, { useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Loader2,
  X,
} from 'lucide-react';
import {
  PINTEREST_DEV_PORTAL_URL,
  PinterestApiEnvironment,
} from '../../lib/pinterestTypes';

interface PinterestConnectOptionsProps {
  configured: boolean;
  isConnecting: boolean;
  connectingTimedHint: boolean;
  lastOAuthUrl: string | null;
  onConnectOAuth: () => void;
  onCancelConnect: () => void;
  onFetchOAuthUrl: () => Promise<{ authUrl: string; redirectUri: string }>;
  onConnectWithToken: (input: {
    accessToken: string;
    apiEnvironment?: PinterestApiEnvironment | 'auto';
  }) => Promise<unknown>;
  onCompleteManualOAuth: (callbackInput: string) => Promise<unknown>;
  onOpenSettings?: () => void;
  compact?: boolean;
}

export const PinterestConnectOptions: React.FC<PinterestConnectOptionsProps> = ({
  configured,
  isConnecting,
  connectingTimedHint,
  lastOAuthUrl,
  onConnectOAuth,
  onCancelConnect,
  onFetchOAuthUrl,
  onConnectWithToken,
  onCompleteManualOAuth,
  onOpenSettings,
  compact = false,
}) => {
  const [showManualOptions, setShowManualOptions] = useState(!configured);
  const [manualMode, setManualMode] = useState<'token' | 'callback'>('token');

  const [accessToken, setAccessToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [apiEnv, setApiEnv] = useState<PinterestApiEnvironment | 'auto'>('auto');
  const [submittingToken, setSubmittingToken] = useState(false);

  const [callbackInput, setCallbackInput] = useState('');
  const [submittingCallback, setSubmittingCallback] = useState(false);

  const [copiedLink, setCopiedLink] = useState(false);
  const [copyingLink, setCopyingLink] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const expanded = showManualOptions || connectingTimedHint;

  const handleCopyOAuthUrl = async () => {
    setLocalError(null);
    setCopyingLink(true);
    try {
      const url = lastOAuthUrl || (await onFetchOAuthUrl()).authUrl;
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2500);
    } catch (err: unknown) {
      const e = err as { message?: string };
      setLocalError(e?.message || 'Could not generate OAuth link.');
    } finally {
      setCopyingLink(false);
    }
  };

  const handleOpenNewTab = async () => {
    setLocalError(null);
    try {
      const url = lastOAuthUrl || (await onFetchOAuthUrl()).authUrl;
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err: unknown) {
      const e = err as { message?: string };
      setLocalError(e?.message || 'Could not open Pinterest OAuth URL.');
    }
  };

  const handleSubmitToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken.trim()) return;
    setLocalError(null);
    setSubmittingToken(true);
    try {
      await onConnectWithToken({
        accessToken: accessToken.trim(),
        apiEnvironment: apiEnv,
      });
      setAccessToken('');
    } catch (err: unknown) {
      const e2 = err as { message?: string };
      setLocalError(e2?.message || 'Could not verify this Pinterest access token.');
    } finally {
      setSubmittingToken(false);
    }
  };

  const handleSubmitCallback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!callbackInput.trim()) return;
    setLocalError(null);
    setSubmittingCallback(true);
    try {
      await onCompleteManualOAuth(callbackInput.trim());
      setCallbackInput('');
    } catch (err: unknown) {
      const e2 = err as { message?: string };
      setLocalError(e2?.message || 'Could not complete OAuth authorization from that URL.');
    } finally {
      setSubmittingCallback(false);
    }
  };

  return (
    <div className="w-full space-y-3 text-left">
      {/* Primary Connect Actions */}
      <div
        className={`flex flex-wrap items-center gap-2 ${
          compact ? 'justify-start' : 'justify-center'
        }`}
      >
        {configured && (
          isConnecting ? (
            <>
              <div className="px-4 py-2 rounded-[11px] bg-white/90 text-black text-xs font-semibold flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Waiting for Pinterest...</span>
              </div>
              <button
                type="button"
                onClick={onCancelConnect}
                className="px-3 py-2 rounded-[11px] glass-control text-xs font-medium text-white/85 hover:text-white flex items-center gap-1.5 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancel</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onConnectOAuth}
              className="px-5 py-2.5 rounded-[12px] bg-white text-black hover:bg-white/90 text-xs font-semibold flex items-center gap-2 cursor-pointer shadow-sm"
            >
              <span>Connect Pinterest</span>
            </button>
          )
        )}

        {onOpenSettings && (
          <button
            type="button"
            onClick={onOpenSettings}
            className="px-3.5 py-2.5 rounded-[12px] glass-control text-xs font-medium text-white/80 hover:text-white cursor-pointer"
          >
            Configure in Settings
          </button>
        )}
      </div>

      {/* Toggle Button for Network Timeout / Access Token Fallback */}
      <div className={compact ? '' : 'text-center'}>
        <button
          type="button"
          onClick={() => setShowManualOptions((v) => !v)}
          className="inline-flex items-center gap-1.5 text-[11px] font-medium text-white/60 hover:text-white transition-colors cursor-pointer"
        >
          <span>
            {connectingTimedHint
              ? 'www.pinterest.com not opening? Connect with Access Token or VPN link'
              : 'Site not opening or prefer Access Token? Alternative connection options'}
          </span>
          {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {expanded && (
        <div className="p-3.5 rounded-[14px] bg-black/35 border border-white/[0.10] space-y-3">
          {connectingTimedHint && (
            <div className="p-2.5 rounded-[10px] bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-100/90 leading-relaxed">
              If <code className="font-mono text-white">www.pinterest.com</code> timed out in your
              browser, ThumbFeed&apos;s server can connect directly using a{' '}
              <strong>Pinterest Access Token</strong> generated in the Developer Portal, or you can
              copy the OAuth link to authorize on another network/VPN.
            </div>
          )}

          {/* Mode Tabs */}
          <div className="grid grid-cols-2 gap-1 p-1 rounded-[10px] glass-input">
            <button
              type="button"
              onClick={() => {
                setManualMode('token');
                setLocalError(null);
              }}
              className={`py-1.5 px-2 rounded-[7px] text-[11px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                manualMode === 'token'
                  ? 'glass-active text-white'
                  : 'text-white/60 hover:text-white'
              }`}
            >
              <KeyRound className="w-3 h-3" />
              <span>Access Token</span>
            </button>
            <button
              type="button"
              disabled={!configured}
              onClick={() => {
                setManualMode('callback');
                setLocalError(null);
              }}
              className={`py-1.5 px-2 rounded-[7px] text-[11px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 ${
                manualMode === 'callback'
                  ? 'glass-active text-white'
                  : 'text-white/60 hover:text-white'
              }`}
            >
              <Link2 className="w-3 h-3" />
              <span>OAuth Link / VPN</span>
            </button>
          </div>

          {manualMode === 'token' ? (
            <form onSubmit={handleSubmitToken} className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-[10.5px] text-white/55">
                <span>
                  Generate a read-only token in your Pinterest app&apos;s{' '}
                  <strong className="text-white/80">Configure</strong> tab:
                </span>
                <a
                  href={PINTEREST_DEV_PORTAL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-white/80 hover:text-white underline shrink-0"
                >
                  <span>Dev Portal</span>
                  <ExternalLink className="w-2.5 h-2.5" />
                </a>
              </div>

              <div className="relative flex items-center rounded-[10px] glass-input">
                <input
                  type={showToken ? 'text' : 'password'}
                  value={accessToken}
                  onChange={(e) => setAccessToken(e.target.value)}
                  placeholder="Paste Pinterest Access Token (pina_...)"
                  required
                  className="w-full bg-transparent px-3 py-2 pr-9 text-xs text-white placeholder:text-white/30 outline-none font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  aria-label={showToken ? 'Hide token' : 'Show token'}
                  className="px-2.5 text-white/45 hover:text-white cursor-pointer"
                >
                  {showToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <select
                  value={apiEnv}
                  onChange={(e) => setApiEnv(e.target.value as PinterestApiEnvironment | 'auto')}
                  aria-label="Pinterest API Environment"
                  className="rounded-[8px] glass-input px-2.5 py-1.5 text-[11px] text-white/85 bg-black/60 outline-none cursor-pointer"
                >
                  <option value="auto" className="bg-[#0a0a0e] text-white">
                    Auto-detect (Production / Sandbox)
                  </option>
                  <option value="production" className="bg-[#0a0a0e] text-white">
                    Production (api.pinterest.com)
                  </option>
                  <option value="sandbox" className="bg-[#0a0a0e] text-white">
                    Sandbox (api-sandbox.pinterest.com)
                  </option>
                </select>

                <button
                  type="submit"
                  disabled={submittingToken || !accessToken.trim()}
                  className="px-3.5 py-1.5 rounded-[9px] bg-white text-black hover:bg-white/90 disabled:opacity-45 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  {submittingToken && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{submittingToken ? 'Verifying...' : 'Connect Token'}</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-2.5">
              <p className="text-[10.5px] text-white/60 leading-relaxed">
                Copy the OAuth authorization URL to open it on a device/VPN that reaches{' '}
                <code className="text-white/85">pinterest.com</code>, then paste the final
                redirected URL here if needed:
              </p>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyOAuthUrl}
                  disabled={copyingLink}
                  className="px-3 py-1.5 rounded-[9px] glass-control text-[11px] font-medium text-white/85 hover:text-white flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedLink ? (
                    <Check className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>{copiedLink ? 'OAuth Link Copied' : 'Copy OAuth Link'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleOpenNewTab}
                  className="px-3 py-1.5 rounded-[9px] glass-control text-[11px] font-medium text-white/85 hover:text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Open in New Tab</span>
                </button>
              </div>

              <form onSubmit={handleSubmitCallback} className="flex gap-2">
                <input
                  type="text"
                  value={callbackInput}
                  onChange={(e) => setCallbackInput(e.target.value)}
                  placeholder="Paste redirected .../oauth/callback?code=... URL"
                  required
                  className="flex-1 min-w-0 rounded-[9px] glass-input px-2.5 py-1.5 text-xs text-white placeholder:text-white/30 outline-none"
                />
                <button
                  type="submit"
                  disabled={submittingCallback || !callbackInput.trim()}
                  className="px-3 py-1.5 rounded-[9px] bg-white text-black hover:bg-white/90 disabled:opacity-45 text-[11px] font-semibold shrink-0 cursor-pointer"
                >
                  {submittingCallback ? 'Completing...' : 'Complete'}
                </button>
              </form>
            </div>
          )}

          {localError && (
            <div className="p-2.5 rounded-[9px] bg-red-500/10 border border-red-500/25 text-[11px] text-red-200 flex items-start gap-2">
              <AlertCircle className="w-3.5 h-3.5 text-red-300 shrink-0 mt-0.5" />
              <span>{localError}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default PinterestConnectOptions;
