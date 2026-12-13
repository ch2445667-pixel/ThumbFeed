'use client';

import React, { useEffect, useRef, useState } from 'react';
import Script from 'next/script';

/**
 * Real, GPU-rendered liquid glass preview for the Appearance settings.
 *
 * Uses the `<liquid-glass>` custom element (vendored at
 * `public/vendor/liquid-glass.js`, no external hosts). The element draws its
 * source image with true refraction, dispersion and a specular rim, so the
 * settings preview matches physical glass instead of a CSS blur fake.
 *
 * The element is created by hand so attribute names stay exact (`pan-x`, ...)
 * and so we can react to its `ready` / `error` events.
 */
export interface LiquidGlassPreviewProps {
  /** Image the glass refracts. Falls back to the bundled demo card. */
  src: string;
  heading?: string;
  caption?: string;
  color?: string;
  /** 0 - 145, maps to the element `refraction` attribute. */
  refraction?: number;
  /** 0 - 250, maps to the element `dispersion` attribute. */
  dispersion?: number;
  /** 0 - 200, maps to the element `highlight` attribute. */
  highlight?: number;
  /** 0 - 24 px, maps to the element `blur` attribute (frost softness). */
  blur?: number;
  /** Corner radius in the 720 x 720 design space. */
  radius?: number;
  className?: string;
}

export const LIQUID_GLASS_DEMO_SRC = '/assets/liquid-glass/clarity.png';

export function LiquidGlassPreview({
  src,
  heading = 'Clarity',
  caption = 'Real refraction',
  color = '#ffffff',
  refraction = 100,
  dispersion = 63,
  highlight = 100,
  blur = 12,
  radius = 30,
  className = '',
}: LiquidGlassPreviewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let cancelled = false;
    setState('loading');

    const mount = () => {
      if (cancelled || !hostRef.current) return;
      if (!window.customElements.get('liquid-glass')) return;

      const el = document.createElement('liquid-glass');
      const attrs: Record<string, string> = {
        src: src || LIQUID_GLASS_DEMO_SRC,
        x: '360',
        y: '360',
        width: '420',
        height: '560',
        radius: String(radius),
        refraction: String(refraction),
        dispersion: String(dispersion),
        highlight: String(highlight),
        blur: String(blur),
        heading,
        caption,
        color,
        direction: 'vertical',
        zoom: '1',
        'pan-x': '0',
        'pan-y': '0',
      };
      for (const [key, value] of Object.entries(attrs)) {
        el.setAttribute(key, value);
      }
      el.style.width = '100%';
      el.style.height = '100%';

      const onReady = () => setState('ready');
      const onError = () => setState('error');
      el.addEventListener('ready', onReady);
      el.addEventListener('error', onError);

      host.replaceChildren(el);

      // The element may have finished before listeners were attached.
      if (window.customElements.get('liquid-glass')) {
        window.setTimeout(() => {
          if (!cancelled) setState((prev) => (prev === 'loading' ? 'ready' : prev));
        }, 1200);
      }
    };

    if (window.customElements.get('liquid-glass')) {
      mount();
    } else {
      // Script may still be loading; poll briefly, then mount.
      const started = Date.now();
      const timer = window.setInterval(() => {
        if (cancelled) return;
        if (window.customElements.get('liquid-glass')) {
          window.clearInterval(timer);
          mount();
        } else if (Date.now() - started > 8000) {
          window.clearInterval(timer);
          setState('error');
        }
      }, 120);
      return () => {
        cancelled = true;
        window.clearInterval(timer);
        host.replaceChildren();
      };
    }

    return () => {
      cancelled = true;
      host.replaceChildren();
    };
  }, [src, heading, caption, color, refraction, dispersion, highlight, blur, radius]);

  return (
    <div className={`relative w-full ${className}`}>
      <Script src="/vendor/liquid-glass.js" strategy="afterInteractive" />

      <div
        data-testid="liquid-glass-preview"
        className="relative w-full aspect-square rounded-[16px] overflow-hidden border border-white/20 bg-black/40"
      >
        <div ref={hostRef} className="absolute inset-0" />

        {state !== 'ready' && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center">
            <span className="text-[11px] leading-snug text-white/65">
              {state === 'error'
                ? 'This browser cannot render the GPU glass preview.'
                : 'Rendering glass on the GPU...'}
            </span>
          </div>
        )}
      </div>

      <p className="mt-1.5 text-[10.5px] leading-snug text-white/50">
        Real refraction and dispersion, rendered live on the GPU. The blur slider
        controls its frost.
      </p>
    </div>
  );
}

export default LiquidGlassPreview;
