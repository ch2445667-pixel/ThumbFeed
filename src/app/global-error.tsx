'use client';

import React, { useEffect } from 'react';
import { Urbanist } from 'next/font/google';
import { RotateCcw } from 'lucide-react';

const urbanist = Urbanist({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  display: 'swap',
});

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    const isChunkError =
      error?.name === 'ChunkLoadError' ||
      /Loading chunk .* failed/i.test(error?.message || '');

    if (isChunkError && typeof window !== 'undefined') {
      const key = 'thumbfeed_global_chunk_reload_attempted';
      if (!sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, '1');
        window.location.reload();
      }
    }
  }, [error]);

  return (
    <html lang="en" className="dark">
      <body className={`${urbanist.className} tracking-[-0.008em] min-h-screen bg-gradient-to-b from-[#171717] via-[#080808] to-black text-white flex items-center justify-center p-6 antialiased`}>
        <div className="max-w-sm w-full rounded-2xl border border-white/[0.10] bg-gradient-to-b from-[#212121] via-[#111111] to-black p-6 text-center space-y-4 shadow-2xl">
          <h2 className="text-sm font-semibold text-white">Application error</h2>
          <p className="text-xs text-white/55">
            A root layout error occurred. Reloading will restore the latest assets.
          </p>
          {error?.digest && (
            <p className="text-[11px] font-mono text-white/35">Reference: {error.digest}</p>
          )}
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => reset()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Try again</span>
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-3.5 py-2 rounded-lg bg-white text-black hover:bg-white/90 text-xs font-semibold transition-colors"
            >
              Reload page
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
