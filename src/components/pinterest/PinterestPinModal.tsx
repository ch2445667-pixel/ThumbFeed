'use client';

import React, { useEffect, useState } from 'react';
import { ExternalLink, Folder, ImageOff, Maximize2, X } from 'lucide-react';
import { PinterestPin } from '../../lib/pinterestTypes';
import { sanitizeSafeHref, sanitizeSafeImageSrc } from '../../lib/urlSafety';
import { PinterestIcon } from '../icons/PinterestIcon';

interface PinterestPinModalProps {
  pin: PinterestPin | null;
  onClose: () => void;
}

export const PinterestPinModal: React.FC<PinterestPinModalProps> = ({ pin, onClose }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const [candidateIdx, setCandidateIdx] = useState(0);

  useEffect(() => {
    setImgFailed(false);
    setCandidateIdx(0);
  }, [pin?.id]);

  useEffect(() => {
    if (!pin) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pin, onClose]);

  if (!pin) return null;

  const rawCandidates = [
    pin.imageOriginalUrl,
    pin.imageLargeUrl,
    pin.imageMediumUrl?.includes('/600x/')
      ? pin.imageMediumUrl.replace('/600x/', '/564x/')
      : pin.imageMediumUrl,
    pin.imageMediumUrl,
    pin.imageSmallUrl,
    pin.proxyOriginalUrl,
    pin.proxyMediumUrl,
  ];
  const modalCandidates: string[] = [];
  for (const c of rawCandidates) {
    const s = sanitizeSafeImageSrc(c);
    if (s && !modalCandidates.includes(s)) modalCandidates.push(s);
  }
  const safeImg = modalCandidates[candidateIdx];
  const safePinHref = sanitizeSafeHref(pin.pinUrl);
  const safeExternalHref = sanitizeSafeHref(pin.externalLink);
  const displayTitle = pin.title?.trim() || 'Pinterest Pin';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={displayTitle}
    >
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-sm animate-in fade-in"
        onClick={onClose}
      />

      <div className="relative w-full max-w-[960px] glass-modal rounded-[24px] p-3 z-10 my-auto grid grid-cols-1 md:grid-cols-[1fr_300px] gap-4 sm:gap-[18px] text-[#f3f6f8] animate-in fade-in zoom-in-95">
        {/* Left: Original High-Res Pin Image (aspect ratio preserved cleanly) */}
        <div
          className="relative w-full self-start rounded-[14px] overflow-hidden bg-black/80 border border-white/[0.06] flex items-center justify-center max-h-[78vh] min-h-[260px]"
          style={
            pin.dominantColor && /^#[0-9a-f]{3,8}$/i.test(pin.dominantColor)
              ? { backgroundColor: `${pin.dominantColor}22` }
              : undefined
          }
        >
          {!imgFailed && safeImg ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={safeImg}
              alt={displayTitle}
              referrerPolicy="no-referrer"
              decoding="async"
              onError={() => {
                if (candidateIdx + 1 < modalCandidates.length) {
                  setCandidateIdx((i) => i + 1);
                } else {
                  setImgFailed(true);
                }
              }}
              className="w-auto max-w-full max-h-[76vh] object-contain"
            />
          ) : (
            <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 text-white/40 py-16">
              <ImageOff className="h-7 w-7" />
              <span className="text-xs">Pin image preview unavailable</span>
            </div>
          )}
        </div>

        {/* Right: Pin Metadata & Attribution */}
        <div className="flex flex-col py-2 px-1 md:py-2 md:pr-3 md:pl-0 min-w-0 h-full">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.08] border border-white/12 text-[11px] font-medium text-white/85">
              <PinterestIcon className="w-3.5 h-3.5 text-[#E60023]" />
              <span>Saved on Pinterest</span>
            </span>

            <button
              type="button"
              onClick={onClose}
              title="Close (Esc)"
              aria-label="Close"
              className="w-[30px] h-[30px] rounded-full flex items-center justify-center glass-control text-white/70 hover:text-white transition-colors cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <h2 className="text-[18px] sm:text-[19px] font-semibold text-[#ededef] tracking-[-0.02em] leading-[1.3] mt-5 mb-3 break-words">
            {displayTitle}
          </h2>

          {pin.description && (
            <p className="text-xs text-white/70 leading-relaxed whitespace-pre-line break-words max-h-44 overflow-y-auto pr-1 categories-scroll">
              {pin.description}
            </p>
          )}

          {pin.boardNames && pin.boardNames.length > 0 && (
            <div className="mt-4 space-y-1.5">
              <span className="text-[10px] font-medium uppercase tracking-wider text-white/40 block">
                Pinterest Board{pin.boardNames.length > 1 ? 's' : ''}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {pin.boardNames.map((boardName) => (
                  <span
                    key={boardName}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] bg-white/[0.08] border border-white/12 text-[11px] font-medium text-white/85"
                  >
                    <Folder className="w-3 h-3 text-white/60 shrink-0" />
                    <span className="truncate max-w-[180px]">{boardName}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {(pin.width && pin.height) || pin.createdAt ? (
            <div className="mt-4 pt-3 border-t border-white/[0.08] space-y-1 text-[11px] text-white/50">
              {pin.width && pin.height ? (
                <div className="flex items-center gap-1.5 tabular-nums">
                  <Maximize2 className="w-3 h-3 text-white/40" />
                  <span>
                    {pin.width} × {pin.height} px
                  </span>
                </div>
              ) : null}
              {pin.createdAt && (
                <div>
                  Saved{' '}
                  {new Date(pin.createdAt).toLocaleDateString(undefined, {
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                  })}
                </div>
              )}
            </div>
          ) : null}

          <div className="mt-auto pt-6 flex flex-col gap-2">
            {safePinHref && (
              <a
                href={safePinHref}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-2 py-3 px-4 rounded-[12px] bg-[#f2f2f3] hover:bg-white text-black font-semibold text-[12.5px] transition-colors shadow-sm"
              >
                <PinterestIcon className="w-4 h-4 text-[#E60023]" />
                <span>Open on Pinterest</span>
                <ExternalLink className="w-3.5 h-3.5 opacity-70" />
              </a>
            )}

            {safeExternalHref && safeExternalHref !== safePinHref && (
              <a
                href={safeExternalHref}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-2 p-2.5 rounded-[12px] glass-control font-medium text-[12px] text-white/80 hover:text-white transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Visit Original Link</span>
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default PinterestPinModal;
