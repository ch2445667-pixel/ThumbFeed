'use client';

import React, { useEffect, useRef, useState } from 'react';

type LoaderPhase = 'loading' | 'exiting' | 'done';

declare global {
  interface Window {
    __tfBgReady?: boolean;
    __tfGalleryReady?: boolean;
    __tfSplashExitAt?: number;
  }
}

/**
 * Full-screen initial splash curtain that hides cold asset/thumbnail loading,
 * fills a minimal pure-white progress bar beneath the ThumbFeed wordmark,
 * and glides upward cleanly together with the black backdrop using ease-in-out.
 */
export function InitialLoader() {
  const [phase, setPhase] = useState<LoaderPhase>('loading');
  const barRef = useRef<HTMLDivElement | null>(null);
  const bgReadyRef = useRef(false);
  const galleryReadyRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const prefersReducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const minDurationMs = prefersReducedMotion ? 140 : 560;
    const maxWaitMs = prefersReducedMotion ? 500 : 1750;
    const exitDurationMs = prefersReducedMotion ? 160 : 560;
    const completionBeatMs = prefersReducedMotion ? 40 : 110;

    // Non-gallery subpages (/about, /privacy, /terms, etc.) do not emit gallery-ready
    if (window.location.pathname !== '/') {
      galleryReadyRef.current = true;
    }

    if (window.__tfBgReady) bgReadyRef.current = true;
    if (window.__tfGalleryReady) galleryReadyRef.current = true;

    const onBgReady = () => {
      bgReadyRef.current = true;
    };
    const onGalleryReady = () => {
      galleryReadyRef.current = true;
    };

    window.addEventListener('thumbfeed:bg-ready', onBgReady);
    window.addEventListener('thumbfeed:gallery-ready', onGalleryReady);

    const startTime = performance.now();
    let displayProgress = 0.06;
    let rafId = 0;
    let finishTimer: number | null = null;
    let doneTimer: number | null = null;
    let exitStarted = false;

    const triggerExit = () => {
      if (exitStarted) return;
      exitStarted = true;

      if (barRef.current) {
        barRef.current.style.transform = 'scaleX(1)';
      }

      finishTimer = window.setTimeout(() => {
        document.documentElement.setAttribute('data-splash-exiting', 'true');
        window.__tfSplashExitAt = performance.now();
        window.dispatchEvent(new CustomEvent('thumbfeed:splash-exit'));
        setPhase('exiting');

        doneTimer = window.setTimeout(() => {
          document.documentElement.removeAttribute('data-splash-exiting');
          setPhase('done');
        }, exitDurationMs);
      }, completionBeatMs);
    };

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const assetsReady = bgReadyRef.current && galleryReadyRef.current;
      const timeReady = elapsed >= minDurationMs;
      const timedOut = elapsed >= maxWaitMs;
      const canFinish = (assetsReady && timeReady) || timedOut;

      let target = 0.32 + Math.min(0.28, (elapsed / maxWaitMs) * 0.28);
      if (bgReadyRef.current) target = Math.max(target, 0.66);
      if (galleryReadyRef.current) target = Math.max(target, 0.88);
      if (canFinish) target = 1;

      const lerpRate = canFinish ? 0.22 : 0.095;
      displayProgress += (target - displayProgress) * lerpRate;

      if (canFinish && displayProgress >= 0.992) {
        displayProgress = 1;
        triggerExit();
        return;
      }

      if (barRef.current) {
        barRef.current.style.transform = `scaleX(${Math.min(1, Math.max(0.04, displayProgress)).toFixed(4)})`;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.removeEventListener('thumbfeed:bg-ready', onBgReady);
      window.removeEventListener('thumbfeed:gallery-ready', onGalleryReady);
      window.cancelAnimationFrame(rafId);
      if (finishTimer !== null) window.clearTimeout(finishTimer);
      if (doneTimer !== null) window.clearTimeout(doneTimer);
    };
  }, []);

  if (phase === 'done') return null;

  const isExiting = phase === 'exiting';

  return (
    <div
      data-testid="initial-loader"
      aria-hidden={isExiting ? 'true' : undefined}
      role={isExiting ? undefined : 'status'}
      aria-label={isExiting ? undefined : 'Loading ThumbFeed'}
      className={`fixed inset-0 z-[9999] bg-black flex flex-col items-center justify-center select-none overflow-hidden ${
        isExiting ? 'pointer-events-none' : ''
      }`}
      style={{
        transform: isExiting ? 'translate3d(0, -100%, 0)' : 'translate3d(0, 0, 0)',
        transition: 'transform 560ms cubic-bezier(0.76, 0, 0.24, 1)',
        willChange: 'transform',
      }}
    >
      <div
        className="flex flex-col items-center justify-center"
        style={{
          transform: isExiting ? 'translate3d(0, -18px, 0)' : 'translate3d(0, 0, 0)',
          opacity: isExiting ? 0.2 : 1,
          transition:
            'transform 520ms cubic-bezier(0.76, 0, 0.24, 1), opacity 340ms cubic-bezier(0.4, 0, 0.2, 1)',
        }}
      >
        <div className="tf-splash-logo text-[15px] sm:text-[18px] font-medium tracking-[-0.015em] text-white leading-none">
          ThumbFeed
        </div>

        <div className="tf-splash-bar mt-4 w-[148px] sm:w-[172px] h-[2px] rounded-full bg-white/[0.15] overflow-hidden">
          <div
            ref={barRef}
            className="h-full w-full bg-white rounded-full origin-left"
            style={{
              transform: 'scaleX(0.06)',
              willChange: 'transform',
            }}
          />
        </div>
      </div>
    </div>
  );
}

export default InitialLoader;
