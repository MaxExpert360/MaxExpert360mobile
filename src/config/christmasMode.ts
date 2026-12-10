import { useEffect, useState } from 'react';

/**
 * Single parameter to toggle the entire seasonal Christmas theme across MAX EXPERT 360.
 * Set to `false` to disable all holiday decorations immediately and restore the original design.
 */
export const CHRISTMAS_MODE_ENABLED: boolean = true;

/**
 * Automatic shutoff timestamp: January 8, 2027 at 00:00:00 (local browser time).
 * Starting 2027-01-08 00:00:00, holiday decorations turn off automatically.
 */
export const CHRISTMAS_MODE_END_TIMESTAMP: number = new Date(2027, 0, 8, 0, 0, 0).getTime();

export function isChristmasModeActive(referenceDate: Date = new Date()): boolean {
  if (!CHRISTMAS_MODE_ENABLED) return false;
  return referenceDate.getTime() < CHRISTMAS_MODE_END_TIMESTAMP;
}

/**
 * React hook that stays reactive across midnight on January 8, 2027.
 */
export function useChristmasMode(): boolean {
  const [active, setActive] = useState<boolean>(() => isChristmasModeActive());

  useEffect(() => {
    const sync = () => setActive(isChristmasModeActive());
    sync();

    if (!CHRISTMAS_MODE_ENABLED) return;

    const remainingMs = CHRISTMAS_MODE_END_TIMESTAMP - Date.now();
    if (remainingMs <= 0) {
      setActive(false);
      return;
    }

    // Schedule exact shutoff if within setTimeout 32-bit range (~24.8 days), otherwise re-check daily
    const maxSafeDelay = 2147483647;
    const delay = Math.min(remainingMs, maxSafeDelay);
    const timer = window.setTimeout(sync, delay);
    return () => window.clearTimeout(timer);
  }, []);

  return active;
}
