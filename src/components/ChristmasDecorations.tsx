import React from 'react';
import xmasGarland from '../assets/images/xmas_garland.webp';
import xmasRedBow from '../assets/images/xmas_red_bow.webp';
import xmasFbBranchLeft from '../assets/images/xmas_fb_branch_left.webp';
import xmasFbBranchRight from '../assets/images/xmas_fb_branch_right.webp';
import xmasHeroGiftsScene from '../assets/images/xmas_hero_gifts_scene.webp';

interface SnowFlakeSpec {
  id: number;
  left: string;
  size: number;
  duration: string;
  delay: string;
  opacity: number;
  drift: string;
}

const SNOWFLAKES: SnowFlakeSpec[] = [
  { id: 1, left: '4%', size: 12, duration: '11s', delay: '0s', opacity: 0.72, drift: '18px' },
  { id: 2, left: '11%', size: 9, duration: '14s', delay: '-3s', opacity: 0.52, drift: '-14px' },
  { id: 3, left: '18%', size: 14, duration: '12.5s', delay: '-6s', opacity: 0.65, drift: '22px' },
  { id: 4, left: '26%', size: 8, duration: '15s', delay: '-1.5s', opacity: 0.45, drift: '-12px' },
  { id: 5, left: '34%', size: 13, duration: '10.5s', delay: '-4.5s', opacity: 0.68, drift: '16px' },
  { id: 6, left: '43%', size: 10, duration: '13.5s', delay: '-7.2s', opacity: 0.55, drift: '-18px' },
  { id: 7, left: '52%', size: 12, duration: '12s', delay: '-2.2s', opacity: 0.62, drift: '14px' },
  { id: 8, left: '61%', size: 9, duration: '14.5s', delay: '-5.8s', opacity: 0.48, drift: '-16px' },
  { id: 9, left: '70%', size: 14, duration: '11.5s', delay: '-8.4s', opacity: 0.7, drift: '20px' },
  { id: 10, left: '79%', size: 10, duration: '13s', delay: '-0.8s', opacity: 0.54, drift: '-14px' },
  { id: 11, left: '87%', size: 13, duration: '12.2s', delay: '-6.5s', opacity: 0.66, drift: '16px' },
  { id: 12, left: '94%', size: 9, duration: '15.2s', delay: '-3.8s', opacity: 0.5, drift: '-18px' },
];

const GARLAND_LIGHTS = [
  { left: '5%', top: '34%', delay: '0s', size: 10 },
  { left: '11%', top: '52%', delay: '0.45s', size: 12 },
  { left: '17%', top: '28%', delay: '0.9s', size: 9 },
  { left: '24%', top: '48%', delay: '0.25s', size: 11 },
  { left: '31%', top: '32%', delay: '1.1s', size: 10 },
  { left: '38%', top: '56%', delay: '0.6s', size: 12 },
  { left: '45%', top: '28%', delay: '1.35s', size: 9 },
  { left: '55%', top: '30%', delay: '0.3s', size: 10 },
  { left: '62%', top: '54%', delay: '0.85s', size: 12 },
  { left: '69%', top: '34%', delay: '1.2s', size: 10 },
  { left: '76%', top: '50%', delay: '0.15s', size: 11 },
  { left: '83%', top: '28%', delay: '0.7s', size: 10 },
  { left: '89%', top: '52%', delay: '1.05s', size: 12 },
  { left: '95%', top: '36%', delay: '0.4s', size: 10 },
];

export const SnowflakeVector: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path
      d="M12 2V22M3.34 7L20.66 17M20.66 7L3.34 17M9.5 4.2L12 6.5L14.5 4.2M9.5 19.8L12 17.5L14.5 19.8M4.5 9.8L7.4 9.3L6.2 6.6M19.5 14.2L16.6 14.7L17.8 17.4M17.8 6.6L16.6 9.3L19.5 9.8M6.2 17.4L7.4 14.7L4.5 14.2"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/**
 * Full-width top festive evergreen garland with twinkling golden lights and centered crimson bow.
 */
export const ChristmasTopGarland: React.FC = () => {
  return (
    <div
      aria-hidden="true"
      className="relative w-full overflow-hidden select-none pointer-events-none bg-gradient-to-b from-[#0b2f21] via-[#11422e] to-[#EAF6EE]"
    >
      {/* Subtle warm golden ambient bokeh behind garland */}
      <div
        className="absolute inset-0 opacity-60"
        style={{
          backgroundImage:
            'radial-gradient(circle at 15% 40%, rgba(253, 224, 71, 0.32), transparent 22%), radial-gradient(circle at 50% 35%, rgba(250, 204, 21, 0.25), transparent 24%), radial-gradient(circle at 85% 42%, rgba(253, 224, 71, 0.32), transparent 22%)',
        }}
      />

      {/* Garland Strip */}
      <div className="relative w-full h-12 sm:h-16 md:h-[72px] lg:h-[82px]">
        <img
          src={xmasGarland}
          alt=""
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover object-center drop-shadow-[0_6px_12px_rgba(6,28,18,0.45)]"
        />

        {/* Animated twinkling fairy lights */}
        {GARLAND_LIGHTS.map((light, idx) => (
          <span
            key={idx}
            className="xmas-twinkle absolute rounded-full bg-amber-200"
            style={{
              left: light.left,
              top: light.top,
              width: `${light.size}px`,
              height: `${light.size}px`,
              animationDelay: light.delay,
              boxShadow: '0 0 10px 4px rgba(253, 224, 71, 0.78)',
            }}
          />
        ))}
      </div>

      {/* Centered Red Bow */}
      <div className="absolute top-0 left-1/2 -translate-x-1/2 z-10 w-16 sm:w-20 md:w-24 lg:w-28 drop-shadow-[0_6px_14px_rgba(0,0,0,0.45)]">
        <img
          src={xmasRedBow}
          alt=""
          referrerPolicy="no-referrer"
          className="w-full h-auto object-contain"
        />
      </div>
    </div>
  );
};

/**
 * Corner spruce branches with suspended baubles + twinkling lights for the Facebook emerald banner.
 */
export const ChristmasFacebookCorners: React.FC = () => {
  return (
    <div aria-hidden="true" className="absolute inset-0 overflow-hidden pointer-events-none select-none z-0">
      {/* Subtle warm bokeh ambience */}
      <div
        className="absolute inset-0 opacity-45"
        style={{
          backgroundImage:
            'radial-gradient(circle at 10% 30%, rgba(253, 224, 71, 0.25), transparent 26%), radial-gradient(circle at 90% 30%, rgba(253, 224, 71, 0.25), transparent 26%)',
        }}
      />

      {/* Left corner spruce branch with red & gold ornaments */}
      <div className="absolute -top-1 -left-2 w-24 sm:w-44 md:w-56 lg:w-64 opacity-95">
        <img
          src={xmasFbBranchLeft}
          alt=""
          referrerPolicy="no-referrer"
          className="w-full h-auto object-contain drop-shadow-[0_8px_16px_rgba(0,0,0,0.45)]"
        />
        <span
          className="xmas-twinkle absolute top-[26%] left-[38%] w-2.5 h-2.5 rounded-full bg-amber-200"
          style={{ animationDelay: '0.2s', boxShadow: '0 0 10px 4px rgba(253,224,71,0.85)' }}
        />
        <span
          className="xmas-twinkle hidden sm:block absolute top-[44%] left-[56%] w-2.5 h-2.5 rounded-full bg-amber-200"
          style={{ animationDelay: '0.9s', boxShadow: '0 0 10px 4px rgba(253,224,71,0.85)' }}
        />
      </div>

      {/* Right corner spruce branch with green & gold ornaments + pine cone */}
      <div className="absolute -top-1 -right-2 w-24 sm:w-44 md:w-56 lg:w-64 opacity-95">
        <img
          src={xmasFbBranchRight}
          alt=""
          referrerPolicy="no-referrer"
          className="w-full h-auto object-contain drop-shadow-[0_8px_16px_rgba(0,0,0,0.45)]"
        />
        <span
          className="xmas-twinkle absolute top-[24%] right-[36%] w-2.5 h-2.5 rounded-full bg-amber-200"
          style={{ animationDelay: '0.5s', boxShadow: '0 0 10px 4px rgba(253,224,71,0.85)' }}
        />
        <span
          className="xmas-twinkle hidden sm:block absolute top-[46%] right-[52%] w-2.5 h-2.5 rounded-full bg-amber-200"
          style={{ animationDelay: '1.2s', boxShadow: '0 0 10px 4px rgba(253,224,71,0.85)' }}
        />
      </div>
    </div>
  );
};

/**
 * Festive Hero scene: gift boxes, spruce sprigs, glowing gold lantern, and decorative snow.
 */
export const ChristmasHeroGiftsScene: React.FC = () => {
  return (
    <div className="relative w-full flex items-end justify-center select-none pointer-events-none pt-2 lg:pt-4">
      {/* Soft warm candlelight ambient glow behind the lantern */}
      <div
        aria-hidden="true"
        className="xmas-candle-glow absolute right-[20%] bottom-[26%] w-36 h-36 sm:w-44 sm:h-44 rounded-full bg-amber-300/35 blur-2xl"
      />
      {/* Soft snowy base cushion */}
      <div
        aria-hidden="true"
        className="absolute inset-x-4 bottom-0 h-10 sm:h-12 rounded-full bg-gradient-to-t from-white via-white/80 to-transparent blur-md"
      />
      <img
        src={xmasHeroGiftsScene}
        alt="Décoration de Noël MAX EXPERT 360"
        referrerPolicy="no-referrer"
        className="relative z-10 w-full max-w-[420px] sm:max-w-[500px] lg:max-w-full h-auto object-contain drop-shadow-[0_14px_24px_rgba(12,36,23,0.12)]"
      />
    </div>
  );
};

/**
 * Lightweight GPU-composited crystal snowfall overlay (non-blocking, reduced-motion aware).
 */
export const ChristmasSnowfall: React.FC<{ variant?: 'light' | 'dark'; className?: string }> = ({
  variant = 'light',
  className = '',
}) => {
  const colorClass = variant === 'dark' ? 'text-white/75' : 'text-[#7DD3FC]/80';

  return (
    <div
      aria-hidden="true"
      className={`absolute inset-0 overflow-hidden pointer-events-none select-none ${className}`}
    >
      {SNOWFLAKES.map((flake) => (
        <div
          key={flake.id}
          className={`xmas-snowflake absolute -top-6 ${colorClass}`}
          style={{
            left: flake.left,
            width: `${flake.size}px`,
            height: `${flake.size}px`,
            opacity: flake.opacity,
            animationDuration: flake.duration,
            animationDelay: flake.delay,
            ['--snow-drift' as string]: flake.drift,
          }}
        >
          <SnowflakeVector className="w-full h-full drop-shadow-[0_1px_2px_rgba(255,255,255,0.65)]" />
        </div>
      ))}
    </div>
  );
};
