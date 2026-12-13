'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Folder,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { PinterestBoard } from '../../lib/pinterestTypes';
import { sanitizeSafeImageSrc } from '../../lib/urlSafety';
import { PinterestIcon } from '../icons/PinterestIcon';

interface PinterestBoardModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialSelectedIds: string[];
  onFetchBoards: (forceRefresh?: boolean) => Promise<{
    boards: PinterestBoard[];
    selectedBoardIds: string[];
  }>;
  onSaveSelection: (boardIds: string[]) => Promise<unknown>;
}

export const PinterestBoardModal: React.FC<PinterestBoardModalProps> = ({
  isOpen,
  onClose,
  initialSelectedIds,
  onFetchBoards,
  onSaveSelection,
}) => {
  const [boards, setBoards] = useState<PinterestBoard[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set(initialSelectedIds));
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadBoards = async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await onFetchBoards(forceRefresh);
      setBoards(res.boards || []);
      // Keep user's explicit selection (never auto-select all boards by default)
      setSelectedIds(new Set(res.selectedBoardIds || initialSelectedIds));
    } catch (err: unknown) {
      const e = err as { message?: string };
      setError(e?.message || 'Could not load your Pinterest boards.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setSelectedIds(new Set(initialSelectedIds));
    setSearch('');
    void loadBoards(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, saving, onClose]);

  const filteredBoards = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return boards;
    return boards.filter(
      (b) =>
        b.name.toLowerCase().includes(q) ||
        (b.description || '').toLowerCase().includes(q)
    );
  }, [boards, search]);

  const estimatedSelectedPins = useMemo(() => {
    return boards
      .filter((b) => selectedIds.has(b.id))
      .reduce((sum, b) => sum + (b.pinCount || 0), 0);
  }, [boards, selectedIds]);

  const toggleBoard = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const b of filteredBoards) next.add(b.id);
      return next;
    });
  };

  const handleDeselectAll = () => {
    setSelectedIds(new Set());
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      await onSaveSelection(Array.from(selectedIds));
      onClose();
    } catch (err: unknown) {
      const e = err as { message?: string };
      setError(e?.message || 'Failed to save selected boards.');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Manage Pinterest Boards"
    >
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-sm animate-in fade-in"
        onClick={() => {
          if (!saving) onClose();
        }}
      />

      <div className="relative z-10 w-full max-w-2xl glass-modal rounded-[22px] p-5 text-white flex flex-col max-h-[85vh] animate-in fade-in zoom-in-95">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-white/[0.10]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-[11px] glass-control flex items-center justify-center shrink-0">
              <PinterestIcon className="w-4 h-4 text-[#E60023]" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white">Select Pinterest Boards</h2>
              <p className="text-[11px] text-white/55">
                Choose which boards to synchronize into your isolated Pinterest workspace.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
            className="w-8 h-8 rounded-lg glass-control flex items-center justify-center text-white/65 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search & Quick Actions */}
        <div className="flex flex-wrap items-center gap-2 py-3">
          <div className="flex-1 min-w-[200px] relative flex items-center h-9 rounded-[12px] glass-input px-3">
            <Search className="w-3.5 h-3.5 text-white/45 mr-2 shrink-0" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search your Pinterest boards..."
              className="w-full bg-transparent text-xs text-white placeholder:text-white/35 outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="text-white/45 hover:text-white cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleSelectAllFiltered}
              disabled={loading || filteredBoards.length === 0}
              className="px-2.5 py-1.5 rounded-[10px] glass-control text-[11px] font-medium text-white/80 hover:text-white disabled:opacity-40 cursor-pointer"
            >
              Select all
            </button>
            <button
              type="button"
              onClick={handleDeselectAll}
              disabled={loading || selectedIds.size === 0}
              className="px-2.5 py-1.5 rounded-[10px] glass-control text-[11px] font-medium text-white/80 hover:text-white disabled:opacity-40 cursor-pointer"
            >
              Deselect all
            </button>
            <button
              type="button"
              onClick={() => void loadBoards(true)}
              disabled={loading}
              title="Refresh boards from Pinterest"
              className="p-2 rounded-[10px] glass-control text-white/75 hover:text-white disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {error && (
          <div className="mb-3 rounded-[12px] border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
            {error}
          </div>
        )}

        {/* Boards Grid */}
        <div className="flex-1 min-h-[200px] overflow-y-auto pr-1 categories-scroll">
          {loading && boards.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 gap-2 text-white/55 text-xs">
              <Loader2 className="w-5 h-5 animate-spin" />
              <span>Fetching your Pinterest boards...</span>
            </div>
          ) : filteredBoards.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-14 text-center text-white/50 text-xs">
              <Folder className="w-7 h-7 mb-2 opacity-50" />
              <span>
                {boards.length === 0
                  ? 'No Pinterest boards found on this account.'
                  : 'No boards match your search.'}
              </span>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pb-2">
              {filteredBoards.map((board) => {
                const isSelected = selectedIds.has(board.id);
                const coverSrc = sanitizeSafeImageSrc(board.coverImageUrl);
                const isPrivate =
                  board.privacy &&
                  board.privacy.toUpperCase() !== 'PUBLIC';

                return (
                  <button
                    key={board.id}
                    type="button"
                    onClick={() => toggleBoard(board.id)}
                    className={`flex items-center gap-3 p-2.5 rounded-[14px] border text-left transition-all cursor-pointer ${
                      isSelected
                        ? 'glass-active border-white/30'
                        : 'border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.06] hover:border-white/20'
                    }`}
                  >
                    {/* Cover Thumbnail */}
                    <div className="w-12 h-12 rounded-[10px] overflow-hidden bg-black/40 border border-white/10 shrink-0 flex items-center justify-center">
                      {coverSrc ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={coverSrc}
                          alt={board.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Folder className="w-4 h-4 text-white/40" />
                      )}
                    </div>

                    {/* Board Meta */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold text-white truncate">
                          {board.name}
                        </span>
                        {isPrivate && (
                          <Lock
                            className="w-3 h-3 text-white/50 shrink-0"
                            aria-label={`${board.privacy} board`}
                          />
                        )}
                      </div>
                      <div className="text-[11px] text-white/50 tabular-nums mt-0.5">
                        {board.pinCount.toLocaleString()} Pin{board.pinCount === 1 ? '' : 's'}
                      </div>
                    </div>

                    {/* Checkbox */}
                    <div
                      className={`w-5 h-5 rounded-[6px] border flex items-center justify-center shrink-0 transition-colors ${
                        isSelected
                          ? 'bg-white border-white text-black'
                          : 'border-white/25 bg-black/25 text-transparent'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="pt-3 mt-2 border-t border-white/[0.10] flex flex-wrap items-center justify-between gap-3">
          <div className="text-[11px] text-white/60 tabular-nums">
            <strong className="text-white font-semibold">{selectedIds.size}</strong> board
            {selectedIds.size === 1 ? '' : 's'} selected
            {selectedIds.size > 0 && (
              <>
                {' '}
                · <span className="text-white/80">~{estimatedSelectedPins.toLocaleString()} Pins</span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-3.5 py-2 rounded-[10px] glass-control text-xs font-medium text-white/80 hover:text-white cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || loading}
              className="px-4 py-2 rounded-[10px] bg-white text-black hover:bg-white/90 disabled:opacity-50 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>
                {selectedIds.size > 0 ? 'Save & Sync Selected Boards' : 'Save Selection'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PinterestBoardModal;
