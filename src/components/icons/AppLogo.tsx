'use client';

import React from 'react';

interface AppLogoProps {
  className?: string;
  size?: number;
}

export function AppLogo({ className = 'h-5 w-5', size }: AppLogoProps) {
  const style = size ? { width: `${size}px`, height: `${size}px` } : undefined;

  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 overflow-visible p-[1.5px] select-none pointer-events-none ${className}`}
      style={style}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/assets/aistudio/Pixel_6c85a225.svg"
        alt="ThumbFeed"
        className="h-full w-auto max-w-none block object-contain select-none pointer-events-none"
        draggable={false}
      />
    </span>
  );
}

export function AppLogoWordmark({ className = '' }: { className?: string }) {
  return (
    <span
      className={`relative block overflow-hidden w-[126px] h-[28px] shrink-0 select-none pointer-events-none ${className}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/assets/aistudio/logo_in_svg_3e99d27f.svg"
        alt="ThumbFeed"
        className="absolute left-[-6px] top-[-51px] w-[136px] h-[136px] max-w-none select-none pointer-events-none"
        draggable={false}
      />
    </span>
  );
}
