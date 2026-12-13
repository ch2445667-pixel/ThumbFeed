'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useAppearanceBackdrop } from '../lib/appearanceContext';
import { getWallpaperPresetById } from '../lib/appearance';

declare global {
  interface Window {
    __tfBgReady?: boolean;
  }
}

/**
 * Full-viewport fixed backdrop sitting behind the floating translucent liquid glass shell.
 * Isolated with contain: strict and memoized so UI drawer opens or card hovers never
 * trigger re-paints of the full-screen background layer.
 */
export const GlassBackdrop: React.FC = React.memo(() => {
  const { settings, resolvedBgUrl } = useAppearanceBackdrop();
  const [customImgError, setCustomImgError] = useState(false);
  const [isRevealing, setIsRevealing] = useState(false);
  const bgImgRef = useRef<HTMLImageElement | null>(null);

  const preset = getWallpaperPresetById(settings.wallpaperPreset);

  const activeImageUrl = resolvedBgUrl || preset.imageUrl || '';

  const notifyBgReady = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (!window.__tfBgReady) {
      window.__tfBgReady = true;
      window.dispatchEvent(new CustomEvent('thumbfeed:bg-ready'));
    }
  }, []);

  useEffect(() => {
    setCustomImgError(false);
  }, [activeImageUrl]);

  const showCustomImage = Boolean(resolvedBgUrl) && !customImgError;
  const showBackdropImage = Boolean(activeImageUrl) && !customImgError;
  const skipHeavyOrbs = settings.performanceMode;

  useEffect(() => {
    if (!showBackdropImage) {
      notifyBgReady();
      return;
    }
    const img = bgImgRef.current;
    if (img && img.complete) {
      notifyBgReady();
    }
  }, [showBackdropImage, activeImageUrl, notifyBgReady]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onSplashExit = () => setIsRevealing(true);
    window.addEventListener('thumbfeed:splash-exit', onSplashExit);
    return () => window.removeEventListener('thumbfeed:splash-exit', onSplashExit);
  }, []);

  return (
    <div
      aria-hidden="true"
      data-testid="glass-backdrop"
      className="fixed inset-0 z-0 overflow-hidden pointer-events-none select-none bg-[#040406]"
      style={{ contain: 'strict', transform: 'translate3d(0, 0, 0)' }}
    >
      {/* Layer 1: Wallpaper Preset or Custom User Image */}
      {showBackdropImage ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          ref={bgImgRef}
          src={activeImageUrl}
          alt=""
          decoding="async"
          fetchPriority="high"
          referrerPolicy="no-referrer"
          onLoad={notifyBgReady}
          onError={() => {
            setCustomImgError(true);
            notifyBgReady();
          }}
          onAnimationEnd={() => setIsRevealing(false)}
          className={`absolute inset-0 h-full w-full object-cover object-center transition-[filter,transform] duration-200 ease-out ${
            isRevealing ? 'tf-backdrop-reveal' : ''
          }`}
          style={{
            filter: skipHeavyOrbs ? 'none' : 'blur(var(--bg-blur, 0px))',
            transform: skipHeavyOrbs
              ? 'translate3d(0, 0, 0)'
              : 'scale(var(--bg-scale, 1)) translate3d(0, 0, 0)',
          }}
        />
      ) : (
        <div
          onAnimationEnd={() => setIsRevealing(false)}
          className={`absolute inset-0 transition-[filter,transform] duration-300 ease-out ${
            isRevealing ? 'tf-backdrop-reveal' : ''
          }`}
          style={{
            backgroundImage: preset.backgroundCss,
            filter: skipHeavyOrbs ? 'none' : 'blur(var(--bg-blur, 0px))',
            transform: skipHeavyOrbs
              ? 'translate3d(0, 0, 0)'
              : 'scale(var(--bg-scale, 1)) translate3d(0, 0, 0)',
          }}
        />
      )}

      {/* Layer 2: Signature diagonal obsidian-to-ember luminous light ribbon for Ember Void */}
      {!showBackdropImage && !showCustomImage && settings.wallpaperPreset === 'ember-void' && !skipHeavyOrbs && (
        <div
          className="absolute inset-0"
          style={{
            filter: 'blur(var(--bg-blur, 0px))',
            transform: 'scale(var(--bg-scale, 1)) translate3d(0, 0, 0)',
          }}
        >
          {/* Sweeping luminous burnt-amber glow on the right half */}
          <div
            className="absolute -top-[18%] -right-[8%] h-[126vh] w-[58vw] rounded-full opacity-90 blur-[78px]"
            style={{
              background:
                'radial-gradient(ellipse at 52% 42%, rgba(250, 126, 26, 0.92) 0%, rgba(210, 78, 12, 0.72) 40%, rgba(132, 22, 16, 0.36) 70%, transparent 90%)',
              transform: 'rotate(-16deg)',
            }}
          />
          {/* Deep velvety crimson inner edge transitioning into pitch black */}
          <div
            className="absolute top-[24%] left-[44%] h-[92vh] w-[30vw] rounded-full opacity-75 blur-[68px]"
            style={{
              background:
                'radial-gradient(ellipse at 50% 50%, rgba(174, 24, 26, 0.78) 0%, rgba(92, 12, 18, 0.42) 52%, transparent 82%)',
              transform: 'rotate(18deg)',
            }}
          />
          {/* Deep pitch-black obsidian mask anchoring the left side cleanly */}
          <div
            className="absolute inset-0"
            style={{
              background:
                'linear-gradient(108deg, #040406 0%, #040406 36%, rgba(4, 4, 6, 0.86) 46%, rgba(4, 4, 6, 0.14) 60%, transparent 72%)',
            }}
          />
        </div>
      )}

      {/* Soft ambient bokeh blooms for Ocean Bokeh preset */}
      {!showCustomImage && settings.wallpaperPreset === 'ocean-bokeh' && !skipHeavyOrbs && (
        <>
          <div
            className="absolute -top-[12%] -right-[6%] h-[58vh] w-[48vw] rounded-full opacity-60 blur-[74px]"
            style={{
              background:
                'radial-gradient(circle, rgba(72, 198, 224, 0.74) 0%, rgba(22, 112, 138, 0.28) 55%, transparent 78%)',
            }}
          />
          <div
            className="absolute -bottom-[16%] right-[10%] h-[48vh] w-[42vw] rounded-full opacity-45 blur-[82px]"
            style={{
              background:
                'radial-gradient(circle, rgba(24, 128, 152, 0.58) 0%, rgba(8, 52, 68, 0.20) 58%, transparent 80%)',
            }}
          />
        </>
      )}

      {/* Layer 3: Calibrated Dark Contrast Veil so glass typography stays WCAG AA legible */}
      <div
        className="absolute inset-0 transition-colors duration-200"
        style={{
          backgroundColor: 'rgba(3, 3, 5, var(--bg-dim, 0.08))',
        }}
      />

      {/* Layer 4: Subtle edge vignette for optical depth */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(125% 110% at 58% 12%, transparent 50%, rgba(2, 2, 4, 0.44) 100%)',
        }}
      />
    </div>
  );
});

GlassBackdrop.displayName = 'GlassBackdrop';

export default GlassBackdrop;
