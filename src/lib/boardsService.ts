import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { CollectionBoard } from './types';
import { downloadJsonFromR2, uploadJsonToR2, isR2Configured, R2_APP_DATA } from './r2';
import { isAdminEmail, isValidFirebaseUid } from './serverAuth';

const DATA_DIR = path.join(process.cwd(), 'data');

export const boardSchema = z.object({
  id: z.string().trim().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
  thumbnailIds: z.array(z.string().trim().min(1).max(160)).max(2000),
  createdAt: z.string().trim().max(64).optional(),
  colorTheme: z.string().trim().max(32).optional(),
});

function getUserBoardsFilePath(uid: string): string {
  if (!isValidFirebaseUid(uid)) throw new Error('Invalid user UID');
  return path.join(DATA_DIR, 'users', uid, 'boards.json');
}

function getUserBoardsR2Key(uid: string): string {
  if (!isValidFirebaseUid(uid)) throw new Error('Invalid user UID');
  return `_app_data/users/${uid}/boards.json`;
}

function readJsonFileSafe<T>(filePath: string): T | null {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
    }
  } catch {}
  return null;
}

function writeUserBoardsLocal(uid: string, boards: CollectionBoard[]): void {
  const filePath = getUserBoardsFilePath(uid);
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(filePath, JSON.stringify(boards, null, 2), 'utf-8');
}

export function sanitizeBoards(input: unknown): CollectionBoard[] {
  if (!Array.isArray(input)) return [];
  const clean: CollectionBoard[] = [];
  for (const raw of input.slice(0, 200)) {
    const parsed = boardSchema.safeParse(raw);
    if (!parsed.success) continue;
    clean.push({
      id: parsed.data.id,
      name: parsed.data.name,
      ...(parsed.data.description ? { description: parsed.data.description } : {}),
      thumbnailIds: Array.from(new Set(parsed.data.thumbnailIds)),
      createdAt: parsed.data.createdAt || new Date().toISOString(),
      ...(parsed.data.colorTheme ? { colorTheme: parsed.data.colorTheme } : {}),
    });
  }
  return clean;
}

export async function getUserBoards(uid: string, email?: string | null): Promise<CollectionBoard[]> {
  const filePath = getUserBoardsFilePath(uid);
  const localBoardsRaw = readJsonFileSafe<CollectionBoard[]>(filePath);
  let boards = Array.isArray(localBoardsRaw) ? sanitizeBoards(localBoardsRaw) : [];

  if (isR2Configured()) {
    const r2Key = getUserBoardsR2Key(uid);
    const r2Boards = await downloadJsonFromR2<CollectionBoard[]>(r2Key);
    if (Array.isArray(r2Boards)) {
      boards = sanitizeBoards(r2Boards);
      writeUserBoardsLocal(uid, boards);
    } else if (boards.length === 0 && isAdminEmail(email)) {
      const legacyR2 = await downloadJsonFromR2<CollectionBoard[]>(R2_APP_DATA.BOARDS);
      const legacyLocal = readJsonFileSafe<CollectionBoard[]>(path.join(DATA_DIR, 'boards.json'));
      const candidate = Array.isArray(legacyR2) ? legacyR2 : legacyLocal;
      if (Array.isArray(candidate) && candidate.length > 0) {
        boards = sanitizeBoards(candidate);
        writeUserBoardsLocal(uid, boards);
        await uploadJsonToR2(r2Key, boards).catch(() => {});
      }
    } else if (boards.length > 0) {
      await uploadJsonToR2(r2Key, boards).catch(() => {});
    }
  } else if (boards.length === 0 && isAdminEmail(email)) {
    const legacyLocal = readJsonFileSafe<CollectionBoard[]>(path.join(DATA_DIR, 'boards.json'));
    if (Array.isArray(legacyLocal) && legacyLocal.length > 0) {
      boards = sanitizeBoards(legacyLocal);
      writeUserBoardsLocal(uid, boards);
    }
  }

  return boards;
}

export async function saveUserBoards(uid: string, rawBoards: unknown[]): Promise<CollectionBoard[]> {
  const boards = sanitizeBoards(rawBoards);
  writeUserBoardsLocal(uid, boards);
  if (isR2Configured()) {
    await uploadJsonToR2(getUserBoardsR2Key(uid), boards).catch(() => {});
  }
  return boards;
}

export async function createUserBoard(
  uid: string,
  email: string | undefined,
  input: { name: string; description?: string; colorTheme?: string; thumbnailIds?: string[] }
): Promise<CollectionBoard> {
  const boards = await getUserBoards(uid, email);
  const id = `board-${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const newBoard: CollectionBoard = {
    id,
    name: input.name.trim().slice(0, 120),
    ...(input.description?.trim() ? { description: input.description.trim().slice(0, 500) } : {}),
    thumbnailIds: Array.from(new Set((input.thumbnailIds || []).map((t) => t.trim()).filter(Boolean))),
    createdAt: new Date().toISOString(),
    ...(input.colorTheme?.trim() ? { colorTheme: input.colorTheme.trim().slice(0, 32) } : {}),
  };
  const next = await saveUserBoards(uid, [newBoard, ...boards]);
  return next.find((b) => b.id === id) || newBoard;
}

export async function updateUserBoard(
  uid: string,
  email: string | undefined,
  boardId: string,
  patch: { name?: string; description?: string | null; colorTheme?: string | null }
): Promise<CollectionBoard | null> {
  const boards = await getUserBoards(uid, email);
  let updated: CollectionBoard | null = null;
  const next = boards.map((b) => {
    if (b.id !== boardId) return b;
    const candidate: CollectionBoard = {
      ...b,
      name: patch.name !== undefined ? patch.name.trim().slice(0, 120) || b.name : b.name,
      description:
        patch.description === null
          ? undefined
          : patch.description !== undefined
            ? patch.description.trim().slice(0, 500) || undefined
            : b.description,
      colorTheme:
        patch.colorTheme === null
          ? undefined
          : patch.colorTheme !== undefined
            ? patch.colorTheme.trim().slice(0, 32) || undefined
            : b.colorTheme,
    };
    updated = candidate;
    return candidate;
  });

  if (!updated) return null;
  await saveUserBoards(uid, next);
  return updated;
}

export async function deleteUserBoard(
  uid: string,
  email: string | undefined,
  boardId: string
): Promise<boolean> {
  const boards = await getUserBoards(uid, email);
  const next = boards.filter((b) => b.id !== boardId);
  if (next.length === boards.length) return false;
  await saveUserBoards(uid, next);
  return true;
}

export async function organizeBoardThumbnails(
  uid: string,
  email: string | undefined,
  params: {
    boardId: string;
    action: 'add' | 'remove' | 'set' | 'move_from';
    thumbnailIds: string[];
    sourceBoardId?: string;
  }
): Promise<{ board: CollectionBoard; sourceBoard?: CollectionBoard } | null> {
  const boards = await getUserBoards(uid, email);
  const targetIdx = boards.findIndex((b) => b.id === params.boardId);
  if (targetIdx === -1) return null;

  const cleanIds = Array.from(new Set(params.thumbnailIds.map((id) => id.trim()).filter(Boolean)));
  const cleanSet = new Set(cleanIds);
  const next = boards.map((b) => ({ ...b, thumbnailIds: [...(b.thumbnailIds || [])] }));
  const target = next[targetIdx];

  if (params.action === 'set') {
    target.thumbnailIds = cleanIds;
  } else if (params.action === 'remove') {
    target.thumbnailIds = target.thumbnailIds.filter((id) => !cleanSet.has(id));
  } else {
    // 'add' or 'move_from'
    const existingSet = new Set(target.thumbnailIds);
    for (const id of cleanIds) {
      if (!existingSet.has(id)) {
        target.thumbnailIds.push(id);
        existingSet.add(id);
      }
    }
  }

  let sourceBoard: CollectionBoard | undefined;
  if (params.action === 'move_from' && params.sourceBoardId && params.sourceBoardId !== params.boardId) {
    const srcIdx = next.findIndex((b) => b.id === params.sourceBoardId);
    if (srcIdx !== -1) {
      next[srcIdx].thumbnailIds = next[srcIdx].thumbnailIds.filter((id) => !cleanSet.has(id));
      sourceBoard = next[srcIdx];
    }
  }

  const saved = await saveUserBoards(uid, next);
  return {
    board: saved.find((b) => b.id === params.boardId) || target,
    ...(sourceBoard ? { sourceBoard: saved.find((b) => b.id === sourceBoard!.id) || sourceBoard } : {}),
  };
}
