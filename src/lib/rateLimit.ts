import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';

interface BucketRecord {
  count: number;
  resetAt: number;
}

interface StoreState {
  buckets: Map<string, BucketRecord>;
  dirty: boolean;
  lastPrunedAt: number;
  lastNow: number;
  flushTimer: ReturnType<typeof setTimeout> | null;
  flushing: Promise<void>;
}

const DEFAULT_RATE_LIMIT_FILE = path.join(process.cwd(), 'data', 'rate-limits.json');
const FLUSH_DEBOUNCE_MS = 1500;
const PRUNE_INTERVAL_MS = 15_000;
const MAX_STORES = 16;

const stores = new Map<string, StoreState>();

function loadStoreSync(filePath: string): Map<string, BucketRecord> {
  const buckets = new Map<string, BucketRecord>();
  try {
    if (!fs.existsSync(filePath)) return buckets;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    if (parsed && typeof parsed === 'object') {
      const now = Date.now();
      for (const [k, rec] of Object.entries(parsed as Record<string, BucketRecord>)) {
        if (rec && typeof rec.count === 'number' && typeof rec.resetAt === 'number' && rec.resetAt > now) {
          buckets.set(k, { count: rec.count, resetAt: rec.resetAt });
        }
      }
    }
  } catch {
    // Fall back to empty in-memory store
  }
  return buckets;
}

async function flushStoreAsync(filePath: string, state: StoreState): Promise<void> {
  if (!state.dirty) return;
  state.dirty = false;

  const snapshot: Record<string, BucketRecord> = {};
  const cutoff = state.lastNow || Date.now();
  for (const [k, rec] of state.buckets.entries()) {
    if (rec.resetAt > cutoff) {
      snapshot[k] = rec;
    }
  }

  try {
    const dir = path.dirname(filePath);
    await fsp.mkdir(dir, { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.tmp`;
    await fsp.writeFile(tmpPath, JSON.stringify(snapshot), 'utf-8');
    await fsp.rename(tmpPath, filePath);
  } catch {
    // Fall back to memory only if filesystem is read-only or removed (e.g. temp dir cleaned after test)
  }
}

function scheduleFlush(filePath: string, state: StoreState): void {
  state.dirty = true;
  if (state.flushTimer) return;
  state.flushTimer = setTimeout(() => {
    state.flushTimer = null;
    state.flushing = state.flushing.then(() => flushStoreAsync(filePath, state));
  }, FLUSH_DEBOUNCE_MS);
  if (typeof state.flushTimer.unref === 'function') {
    state.flushTimer.unref();
  }
}

function getStore(filePath: string): StoreState {
  let state = stores.get(filePath);
  if (state) return state;

  if (stores.size >= MAX_STORES) {
    const oldestKey = stores.keys().next().value;
    if (oldestKey && oldestKey !== DEFAULT_RATE_LIMIT_FILE) {
      const oldest = stores.get(oldestKey);
      if (oldest?.flushTimer) clearTimeout(oldest.flushTimer);
      stores.delete(oldestKey);
    }
  }

  state = {
    buckets: loadStoreSync(filePath),
    dirty: false,
    lastPrunedAt: 0,
    lastNow: 0,
    flushTimer: null,
    flushing: Promise.resolve(),
  };
  stores.set(filePath, state);
  return state;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export async function checkRateLimit(params: {
  key: string;
  limit: number;
  windowMs: number;
  filePath?: string;
  nowMs?: number;
}): Promise<RateLimitResult> {
  const filePath = params.filePath ?? DEFAULT_RATE_LIMIT_FILE;
  const now = params.nowMs ?? Date.now();
  const state = getStore(filePath);
  state.lastNow = now;

  if (now - state.lastPrunedAt >= PRUNE_INTERVAL_MS || state.buckets.size > 2000) {
    state.lastPrunedAt = now;
    for (const [k, rec] of state.buckets.entries()) {
      if (!rec || typeof rec.resetAt !== 'number' || rec.resetAt <= now) {
        state.buckets.delete(k);
      }
    }
  }

  const existing = state.buckets.get(params.key);
  let record: BucketRecord;

  if (!existing || existing.resetAt <= now) {
    record = { count: 1, resetAt: now + params.windowMs };
    state.buckets.set(params.key, record);
    scheduleFlush(filePath, state);
    return {
      allowed: true,
      remaining: Math.max(0, params.limit - 1),
      retryAfterSeconds: 0,
    };
  }

  if (existing.count >= params.limit) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  record = { count: existing.count + 1, resetAt: existing.resetAt };
  state.buckets.set(params.key, record);
  scheduleFlush(filePath, state);

  return {
    allowed: true,
    remaining: Math.max(0, params.limit - record.count),
    retryAfterSeconds: 0,
  };
}

export function rateLimitResponse(retryAfterSeconds: number): NextResponse {
  return NextResponse.json(
    { error: 'Too many requests. Please slow down and try again shortly.' },
    {
      status: 429,
      headers: {
        'Retry-After': String(Math.max(1, retryAfterSeconds)),
      },
    }
  );
}
