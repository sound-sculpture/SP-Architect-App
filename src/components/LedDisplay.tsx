import React from 'react';

interface LedDisplayProps {
  text: string;
  subtext?: string;
  isLightMode?: boolean;
}

export const LedDisplay: React.FC<LedDisplayProps> = ({ text, subtext = 'STATUS', isLightMode = false }) => {
  const formatted = (text || '---').substring(0, 4).toUpperCase();

  return (
    <div className="relative inline-flex items-center justify-center select-none shrink-0 h-11">
      {/* Compact Authentic SP-404 OG Circular Bezel */}
      <div
        className={`relative w-11 h-11 rounded-full p-0.5 flex items-center justify-center shadow-md transition-colors ${
          isLightMode
            ? 'bg-gradient-to-br from-zinc-300 via-zinc-400 to-zinc-500 border border-zinc-400 shadow-[inset_0_1px_2px_rgba(255,255,255,0.7),0_1px_4px_rgba(0,0,0,0.15)]'
            : 'bg-gradient-to-br from-zinc-600 via-zinc-800 to-zinc-950 border border-zinc-700/80 shadow-[inset_0_1px_2px_rgba(255,255,255,0.2),0_1px_4px_rgba(0,0,0,0.8)]'
        }`}
      >
        {/* Metallic inner trim ring */}
        <div className="w-full h-full rounded-full p-0.5 bg-gradient-to-tr from-zinc-800 via-zinc-950 to-zinc-700 flex items-center justify-center shadow-inner">
          {/* Smoked display glass */}
          <div className="relative w-full h-full rounded-full bg-neutral-950 flex flex-col items-center justify-center overflow-hidden border border-orange-950/70 shadow-[inset_0_1px_3px_rgba(0,0,0,0.95)]">
            <div className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/15 to-transparent rounded-t-full pointer-events-none" />

            {/* Lit Active 7-Segment LED */}
            <span className="sp-led-text relative font-['Chakra_Petch',_monospace] font-bold text-sm tracking-wider text-amber-500 drop-shadow-[0_0_6px_rgba(245,158,11,0.95)] z-10 leading-none">
              {formatted}
            </span>

            {/* Subtext LED ticker */}
            <span className="sp-led-subtext text-[7px] font-mono uppercase tracking-widest text-amber-400/80 font-bold leading-none z-10 scale-90">
              {subtext.substring(0, 6)}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
