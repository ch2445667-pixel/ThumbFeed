export const MCP_PERMISSION_IDS = [
  'thumbnails:read',
  'thumbnails:view_original',
  'thumbnails:upload',
  'thumbnails:edit',
  'tags_categories:manage',
  'collections:manage',
  'bulk:execute',
  'thumbnails:trash',
  'thumbnails:restore',
  'app:stats',
  'app:settings',
] as const;

export type McpPermission = (typeof MCP_PERMISSION_IDS)[number];

export type McpPermissionPreset = 'readonly' | 'editor' | 'custom';

export interface McpPermissionDefinition {
  id: McpPermission;
  label: string;
  description: string;
  category: 'thumbnails' | 'organization' | 'system';
  requiresAdminOwner?: boolean;
}

export const MCP_PERMISSION_DEFINITIONS: McpPermissionDefinition[] = [
  {
    id: 'thumbnails:read',
    label: 'View & Search Thumbnails',
    description: 'Browse catalog, search metadata, inspect previews, list trash, and find duplicates.',
    category: 'thumbnails',
  },
  {
    id: 'thumbnails:view_original',
    label: 'View Original Images',
    description: 'Retrieve full-resolution image data and short-lived original image URLs.',
    category: 'thumbnails',
  },
  {
    id: 'thumbnails:upload',
    label: 'Upload Thumbnails',
    description: 'Upload new thumbnails or posters from safe HTTPS URLs, YouTube, or image data.',
    category: 'thumbnails',
    requiresAdminOwner: true,
  },
  {
    id: 'thumbnails:edit',
    label: 'Edit Thumbnail Metadata',
    description: 'Modify titles, creators, views estimates, OCR notes, favorites, tags, and niches.',
    category: 'thumbnails',
    requiresAdminOwner: true,
  },
  {
    id: 'tags_categories:manage',
    label: 'Manage Tags & Categories',
    description: 'Create, rename, or remove categories and update taxonomy across items.',
    category: 'organization',
    requiresAdminOwner: true,
  },
  {
    id: 'collections:manage',
    label: 'Manage Collections',
    description: 'Create, rename, update, delete, and organize thumbnails in your own boards.',
    category: 'organization',
  },
  {
    id: 'bulk:execute',
    label: 'Bulk Operations',
    description: 'Perform multi-item updates, bulk board moves, or batch trash/restore actions.',
    category: 'organization',
    requiresAdminOwner: true,
  },
  {
    id: 'thumbnails:trash',
    label: 'Move to Trash',
    description: 'Soft-delete thumbnails into Trash without permanently destroying storage objects.',
    category: 'thumbnails',
    requiresAdminOwner: true,
  },
  {
    id: 'thumbnails:restore',
    label: 'Restore from Trash',
    description: 'Restore soft-deleted thumbnails from Trash back into the active gallery.',
    category: 'thumbnails',
    requiresAdminOwner: true,
  },
  {
    id: 'app:stats',
    label: 'View Application Statistics',
    description: 'Read catalog counts, niche facets, storage provider status, and usage metrics.',
    category: 'system',
  },
  {
    id: 'app:settings',
    label: 'View & Modify Permitted Settings',
    description: 'Inspect server capabilities and modify permitted non-security MCP settings.',
    category: 'system',
    requiresAdminOwner: true,
  },
];

export const READ_ONLY_PERMISSIONS: McpPermission[] = [
  'thumbnails:read',
  'thumbnails:view_original',
  'app:stats',
];

export const EDITOR_PERMISSIONS: McpPermission[] = [
  'thumbnails:read',
  'thumbnails:view_original',
  'thumbnails:upload',
  'thumbnails:edit',
  'tags_categories:manage',
  'collections:manage',
  'bulk:execute',
  'thumbnails:trash',
  'thumbnails:restore',
  'app:stats',
];

export const NON_ADMIN_ALLOWED_PERMISSIONS: Set<McpPermission> = new Set([
  'thumbnails:read',
  'thumbnails:view_original',
  'collections:manage',
  'app:stats',
]);

export function resolvePresetPermissions(
  preset: McpPermissionPreset,
  customPermissions: McpPermission[] | undefined,
  ownerIsAdmin: boolean
): McpPermission[] {
  let raw: McpPermission[];
  if (preset === 'readonly') {
    raw = [...READ_ONLY_PERMISSIONS];
  } else if (preset === 'editor') {
    raw = ownerIsAdmin
      ? [...EDITOR_PERMISSIONS]
      : [...READ_ONLY_PERMISSIONS, 'collections:manage'];
  } else {
    raw = Array.isArray(customPermissions) && customPermissions.length > 0
      ? customPermissions
      : [...READ_ONLY_PERMISSIONS];
  }

  const allowedSet = new Set<McpPermission>(MCP_PERMISSION_IDS);
  const filtered = raw.filter(
    (p) => allowedSet.has(p) && (ownerIsAdmin || NON_ADMIN_ALLOWED_PERMISSIONS.has(p))
  );
  return Array.from(new Set(filtered.length > 0 ? filtered : ['thumbnails:read']));
}

export interface McpServerSettings {
  enabled: boolean;
  allowPublicReadOnly: boolean;
  defaultRateLimitPerMin: number;
  allowOriginalImageUrls: boolean;
  oauthEnabled: boolean;
  oauthAllowDynamicRegistration: boolean;
  oauthAllowCimd: boolean;
  updatedAt: string;
  updatedBy?: string;
}

export interface McpApiKeyRecord {
  id: string;
  name: string;
  keyPrefix: string;
  keyLast4: string;
  keyHash: string;
  ownerUid: string;
  ownerEmail: string;
  ownerIsAdmin: boolean;
  preset: McpPermissionPreset;
  permissions: McpPermission[];
  createdAt: string;
  expiresAt?: string | null;
  lastUsedAt?: string | null;
  revokedAt?: string | null;
  usageCount: number;
}

export interface MaskedMcpApiKey {
  id: string;
  name: string;
  keyPrefix: string;
  keyLast4: string;
  maskedKey: string;
  ownerUid: string;
  ownerEmail: string;
  ownerIsAdmin: boolean;
  preset: McpPermissionPreset;
  permissions: McpPermission[];
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  usageCount: number;
  status: 'active' | 'revoked' | 'expired';
}

export interface McpAuditLogEntry {
  id: string;
  timestamp: string;
  keyId: string;
  keyName: string;
  ownerUid: string;
  action: string;
  toolName: string;
  status: 'success' | 'error' | 'denied';
  durationMs: number;
  affectedIds?: string[];
  summary?: string;
  error?: string;
}

export interface McpAuthContext {
  keyId: string;
  keyName: string;
  ownerUid: string;
  ownerEmail: string;
  ownerIsAdmin: boolean;
  isPublicAnonymous?: boolean;
  permissions: Set<McpPermission>;
  settings: McpServerSettings;
  originUrl: string;
}

export interface McpToolCatalogEntry {
  name: string;
  title: string;
  description: string;
  category: 'thumbnails' | 'collections' | 'discovery' | 'system';
  requiredPermissions: McpPermission[];
  readOnly: boolean;
}

export type OAuthTokenEndpointAuthMethod = 'none' | 'client_secret_post' | 'client_secret_basic';
export type OAuthClientRegistrationType = 'manual' | 'dynamic' | 'cimd';

export interface McpOAuthClientRecord {
  id: string;
  clientId: string;
  clientName: string;
  registrationType: 'manual' | 'dynamic';
  tokenEndpointAuthMethod: OAuthTokenEndpointAuthMethod;
  clientSecretHash?: string | null;
  clientSecretPrefix?: string | null;
  clientSecretLast4?: string | null;
  redirectUris: string[];
  allowedPermissions?: McpPermission[];
  clientUri?: string;
  logoUri?: string;
  softwareId?: string;
  softwareVersion?: string;
  ownerUid?: string;
  ownerEmail?: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  lastUsedAt?: string | null;
}

export interface MaskedMcpOAuthClient {
  id: string;
  clientId: string;
  clientName: string;
  registrationType: 'manual' | 'dynamic';
  tokenEndpointAuthMethod: OAuthTokenEndpointAuthMethod;
  hasClientSecret: boolean;
  maskedSecret: string | null;
  redirectUris: string[];
  allowedPermissions: McpPermission[] | null;
  clientUri?: string;
  logoUri?: string;
  ownerUid?: string;
  ownerEmail?: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
}

export interface McpOAuthCodeRecord {
  id: string;
  codeHash: string;
  clientId: string;
  clientName: string;
  registrationType: OAuthClientRegistrationType;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  resource: string;
  scopes: string[];
  permissions: McpPermission[];
  ownerUid: string;
  ownerEmail: string;
  ownerIsAdmin: boolean;
  createdAt: string;
  expiresAt: string;
  consumedAt?: string | null;
}

export interface McpOAuthGrantRecord {
  id: string;
  clientId: string;
  clientName: string;
  registrationType: OAuthClientRegistrationType;
  clientUri?: string;
  ownerUid: string;
  ownerEmail: string;
  ownerIsAdmin: boolean;
  resource: string;
  scopes: string[];
  permissions: McpPermission[];
  refreshTokenHash: string;
  createdAt: string;
  updatedAt: string;
  lastUsedAt?: string | null;
  refreshExpiresAt: string;
  revokedAt?: string | null;
  usageCount: number;
}

export interface MaskedMcpOAuthGrant {
  id: string;
  clientId: string;
  clientName: string;
  registrationType: OAuthClientRegistrationType;
  clientUri?: string;
  ownerUid: string;
  ownerEmail: string;
  ownerIsAdmin: boolean;
  resource: string;
  scopes: string[];
  permissions: McpPermission[];
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
  refreshExpiresAt: string;
  revokedAt: string | null;
  usageCount: number;
  status: 'active' | 'revoked' | 'expired';
}

export interface OAuthDiagnosticCheck {
  id: string;
  label: string;
  ok: boolean;
  statusCode?: number;
  detail: string;
  url?: string;
}

export interface OAuthDiagnosticResult {
  ok: boolean;
  checkedAt: string;
  origin: string;
  checks: OAuthDiagnosticCheck[];
  signingMode: 'hmac-env' | 'ephemeral-rsa';
}

