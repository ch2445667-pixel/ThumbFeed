'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  ExternalLink,
  Globe,
  Loader2,
  Lock,
  LogOut,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '@/lib/authContext';
import {
  McpPermission,
  McpPermissionDefinition,
  NON_ADMIN_ALLOWED_PERMISSIONS,
} from '@/lib/mcpTypes';

interface InspectSuccessPayload {
  valid: true;
  issuer: string;
  client: {
    clientId: string;
    clientName: string;
    registrationType: 'manual' | 'dynamic' | 'cimd';
    clientUri?: string;
    logoUri?: string;
  };
  redirectUri: string;
  redirectHost: string;
  resource: string;
  scopes: string[];
  adminPermissions: McpPermission[];
  memberPermissions: McpPermission[];
  permissionDefinitions: McpPermissionDefinition[];
}

interface InspectErrorPayload {
  valid: false;
  canRedirectError?: boolean;
  errorRedirectUrl?: string;
  error: string;
  errorDescription: string;
}

type InspectPayload = InspectSuccessPayload | InspectErrorPayload;

function isSafeRedirectTarget(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    if (u.protocol === 'https:') return true;
    if (
      u.protocol === 'http:' &&
      (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function AuthorizeConsentContent() {
  const searchParams = useSearchParams();
  const { user, isAdmin, loading: authLoading, signingIn, error: authError, signIn, signOut, getIdToken } =
    useAuth();

  const queryString = searchParams.toString();
  const [inspectLoading, setInspectLoading] = useState(true);
  const [inspectData, setInspectData] = useState<InspectPayload | null>(null);
  const [selectedPermissions, setSelectedPermissions] = useState<McpPermission[]>([]);
  const [submitting, setSubmitting] = useState<'approve' | 'deny' | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setInspectLoading(true);
    setSubmitError(null);

    fetch(`/api/oauth/authorize/inspect?${queryString}`, {
      cache: 'no-store',
    })
      .then((res) => res.json())
      .then((json: InspectPayload) => {
        if (!active) return;
        setInspectData(json);
      })
      .catch(() => {
        if (!active) return;
        setInspectData({
          valid: false,
          error: 'server_error',
          errorDescription: 'Could not validate this authorization request. Please retry.',
        });
      })
      .finally(() => {
        if (active) setInspectLoading(false);
      });

    return () => {
      active = false;
    };
  }, [queryString]);

  useEffect(() => {
    if (!inspectData || !inspectData.valid) return;
    const initial = isAdmin ? inspectData.adminPermissions : inspectData.memberPermissions;
    setSelectedPermissions(initial);
  }, [inspectData, isAdmin]);

  const permissionDefs = useMemo(() => {
    if (!inspectData || !inspectData.valid) return [];
    const allowedSet = new Set(
      isAdmin ? inspectData.adminPermissions : inspectData.memberPermissions
    );
    // Display requested permissions first, followed by remaining permissions the user could optionally grant
    return inspectData.permissionDefinitions.map((def) => ({
      ...def,
      suggested: allowedSet.has(def.id),
      lockedForUser: !isAdmin && !NON_ADMIN_ALLOWED_PERMISSIONS.has(def.id),
    }));
  }, [inspectData, isAdmin]);

  const togglePermission = useCallback(
    (perm: McpPermission, lockedForUser: boolean) => {
      if (lockedForUser) return;
      setSelectedPermissions((prev) =>
        prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]
      );
    },
    []
  );

  const handleDecision = async (decision: 'approve' | 'deny') => {
    if (!inspectData || !inspectData.valid || !user || submitting) return;
    if (decision === 'approve' && selectedPermissions.length === 0) {
      setSubmitError('Select at least one permission to approve access.');
      return;
    }

    setSubmitting(decision);
    setSubmitError(null);
    try {
      const idToken = await getIdToken(true);
      if (!idToken) {
        throw new Error('Please sign in with Google again before authorizing.');
      }

      const res = await fetch('/api/oauth/authorize/decision', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          decision,
          client_id: searchParams.get('client_id') || '',
          redirect_uri: searchParams.get('redirect_uri') || '',
          response_type: searchParams.get('response_type') || 'code',
          code_challenge: searchParams.get('code_challenge') || '',
          code_challenge_method: searchParams.get('code_challenge_method') || 'S256',
          state: searchParams.get('state') || undefined,
          scope: searchParams.get('scope') || undefined,
          resource: searchParams.get('resource') || undefined,
          permissions: decision === 'approve' ? selectedPermissions : undefined,
        }),
      });

      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.redirectTo) {
        throw new Error(json?.error || 'Failed to complete authorization decision.');
      }

      if (!isSafeRedirectTarget(json.redirectTo)) {
        throw new Error('Blocked unsafe redirect callback destination.');
      }

      window.location.assign(json.redirectTo);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Authorization failed.');
      setSubmitting(null);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-lg glass-modal rounded-[20px] p-6 sm:p-7 space-y-5 text-white">
        {/* Header Brand */}
        <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-4">
          <Link href="/" className="flex items-center gap-2.5 group">
            <div className="w-9 h-9 rounded-[11px] bg-white/[0.1] border border-white/20 flex items-center justify-center">
              <ShieldCheck className="w-4.5 h-4.5 text-white" />
            </div>
            <div>
              <div className="font-logo text-base font-medium tracking-tight text-white">
                ThumbFeed
              </div>
              <div className="text-[11px] text-white/55">Private MCP OAuth Authorization</div>
            </div>
          </Link>

          {user && (
            <button
              type="button"
              onClick={() => signOut()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[10px] glass-control text-[11px] text-white/80 hover:text-white cursor-pointer"
              title="Switch Google account"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Switch account</span>
            </button>
          )}
        </div>

        {/* Loading Inspection */}
        {inspectLoading ? (
          <div className="py-10 flex flex-col items-center justify-center gap-3 text-white/70 text-xs">
            <Loader2 className="w-6 h-6 animate-spin" />
            <span>Verifying AI connector request &amp; PKCE parameters...</span>
          </div>
        ) : !inspectData || !inspectData.valid ? (
          <div className="space-y-4">
            <div className="rounded-[14px] border border-red-400/30 bg-red-500/10 p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-red-200">
                <XCircle className="w-4.5 h-4.5 shrink-0 text-red-300" />
                <span>Authorization Request Rejected</span>
              </div>
              <p className="text-xs text-red-100/85 leading-relaxed">
                {inspectData?.errorDescription || 'Invalid OAuth request parameters.'}
              </p>
              <div className="text-[10.5px] font-mono text-red-200/70">
                Error code: {inspectData?.error || 'invalid_request'}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <Link
                href="/"
                className="px-3.5 py-2 rounded-[11px] glass-control text-xs font-medium text-white"
              >
                Return to ThumbFeed
              </Link>
              {inspectData?.canRedirectError &&
                inspectData.errorRedirectUrl &&
                isSafeRedirectTarget(inspectData.errorRedirectUrl) && (
                  <a
                    href={inspectData.errorRedirectUrl}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[11px] bg-white text-black text-xs font-semibold hover:bg-white/90"
                  >
                    <span>Return to App</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            {/* Requesting AI Application Summary */}
            <div className="rounded-[14px] border border-white/15 bg-white/[0.04] p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-[12px] bg-white/[0.09] border border-white/20 flex items-center justify-center shrink-0">
                    <Bot className="w-5 h-5 text-white" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h1 className="text-sm font-semibold text-white truncate">
                        {inspectData.client.clientName}
                      </h1>
                      <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] font-mono text-white/75 uppercase">
                        {inspectData.client.registrationType === 'dynamic'
                          ? 'DCR'
                          : inspectData.client.registrationType === 'cimd'
                            ? 'CIMD'
                            : 'Manual'}
                      </span>
                    </div>
                    <p className="text-xs text-white/65 mt-0.5">
                      wants to connect to your private ThumbFeed MCP workspace
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-1.5 pt-2 border-t border-white/10 text-[11px] text-white/65">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-white/45">Callback destination</span>
                  <span className="inline-flex items-center gap-1 font-mono text-emerald-300 truncate max-w-[260px]">
                    <Globe className="w-3 h-3 shrink-0" />
                    {inspectData.redirectHost || inspectData.redirectUri}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-white/45">Target MCP endpoint</span>
                  <span className="font-mono text-white/80 truncate max-w-[260px]">
                    {inspectData.resource}
                  </span>
                </div>
              </div>
            </div>

            {/* Authentication Gate or Consent Controls */}
            {authLoading ? (
              <div className="py-6 flex items-center justify-center gap-2 text-xs text-white/65">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Checking your ThumbFeed session...</span>
              </div>
            ) : !user ? (
              <div className="rounded-[14px] border border-white/15 bg-white/[0.03] p-5 text-center space-y-3.5">
                <div className="text-xs text-white/80 leading-relaxed">
                  Sign in with your authorized ThumbFeed Google account to review permissions and grant access.
                </div>
                {authError && (
                  <div className="rounded-[10px] border border-red-400/30 bg-red-500/10 px-3 py-2 text-[11px] text-red-200">
                    {authError}
                  </div>
                )}
                <button
                  type="button"
                  disabled={signingIn}
                  onClick={() => signIn()}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-[12px] bg-white text-black hover:bg-white/90 disabled:opacity-50 text-xs font-semibold cursor-pointer"
                >
                  {signingIn ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-4 h-4" />
                  )}
                  <span>{signingIn ? 'Signing in...' : 'Sign in with Google'}</span>
                </button>
              </div>
            ) : (
              <>
                {/* Signed-in user pill */}
                <div className="rounded-[12px] border border-white/10 bg-white/[0.03] px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10.5px] text-white/50">Authorizing as</div>
                    <div className="text-xs font-medium text-white truncate">
                      {user.email}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                      isAdmin
                        ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                        : 'bg-sky-500/15 border-sky-400/30 text-sky-300'
                    }`}
                  >
                    {isAdmin ? 'Admin' : 'Team Member'}
                  </span>
                </div>

                {/* Permission selector */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-white/60">
                      Permissions ({selectedPermissions.length} selected)
                    </span>
                    {!isAdmin && (
                      <span className="text-[10px] text-white/45 flex items-center gap-1">
                        <Lock className="w-3 h-3" /> Write catalog tools require Admin
                      </span>
                    )}
                  </div>

                  <div className="space-y-1.5 max-h-[260px] overflow-y-auto pr-1 categories-scroll">
                    {permissionDefs.map((perm) => {
                      const checked = selectedPermissions.includes(perm.id) && !perm.lockedForUser;
                      return (
                        <label
                          key={perm.id}
                          className={`flex items-start gap-2.5 p-2.5 rounded-[11px] border transition-colors ${
                            perm.lockedForUser
                              ? 'border-white/[0.05] bg-white/[0.015] opacity-45 cursor-not-allowed'
                              : checked
                                ? 'border-white/30 bg-white/[0.08] cursor-pointer'
                                : 'border-white/[0.08] bg-white/[0.025] hover:bg-white/[0.045] cursor-pointer'
                          }`}
                        >
                          <input
                            type="checkbox"
                            disabled={perm.lockedForUser}
                            checked={checked}
                            onChange={() => togglePermission(perm.id, perm.lockedForUser)}
                            className="mt-0.5 rounded border-white/30 bg-transparent accent-white"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-medium text-white flex items-center gap-1.5">
                                {perm.label}
                                {perm.lockedForUser && <Lock className="w-3 h-3 text-white/50" />}
                              </span>
                              {perm.suggested && !perm.lockedForUser && (
                                <span className="text-[9.5px] font-mono text-white/50">
                                  requested
                                </span>
                              )}
                            </div>
                            <p className="text-[10.5px] text-white/55 leading-snug mt-0.5">
                              {perm.description}
                            </p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {submitError && (
                  <div className="rounded-[11px] border border-red-400/30 bg-red-500/10 px-3 py-2 text-xs text-red-200 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-300" />
                    <span>{submitError}</span>
                  </div>
                )}

                <div className="flex items-center justify-between gap-3 pt-1">
                  <button
                    type="button"
                    disabled={Boolean(submitting)}
                    onClick={() => handleDecision('deny')}
                    className="flex-1 py-2.5 px-4 rounded-[12px] glass-control text-xs font-semibold text-white/85 hover:text-white disabled:opacity-50 cursor-pointer"
                  >
                    {submitting === 'deny' ? 'Denying...' : 'Deny'}
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(submitting) || selectedPermissions.length === 0}
                    onClick={() => handleDecision('approve')}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-[12px] bg-white text-black hover:bg-white/90 disabled:opacity-50 text-xs font-semibold cursor-pointer"
                  >
                    {submitting === 'approve' ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Authorizing...</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Approve &amp; Connect</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </>
                    )}
                  </button>
                </div>

                <p className="text-[10.5px] text-white/45 text-center leading-relaxed">
                  You can inspect, edit permissions, or revoke access for this AI app anytime in ThumbFeed Settings → AI &amp; MCP → OAuth Connections.
                </p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function OAuthAuthorizePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center px-4">
          <div className="glass-modal rounded-[20px] p-8 flex flex-col items-center gap-3 text-white/75 text-xs">
            <Loader2 className="w-6 h-6 animate-spin" />
            <span>Loading ThumbFeed authorization screen...</span>
          </div>
        </div>
      }
    >
      <AuthorizeConsentContent />
    </Suspense>
  );
}
