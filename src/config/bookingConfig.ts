import { getApiUrl } from './api';
import { WINTER_MODE } from './winterMode';

export interface PublicBookingConfig {
  workerCount: number;
  hourlyRateCad: number;
  winterMode: boolean;
}

let cachedWorkerCount = 1;
let inflightRequest: Promise<PublicBookingConfig> | null = null;

export function getCachedWorkerCount(): number {
  return cachedWorkerCount;
}

export function setCachedWorkerCount(count: number): number {
  const safe =
    typeof count === 'number' && Number.isFinite(count) && count >= 1
      ? Math.min(10, Math.floor(count))
      : 1;
  cachedWorkerCount = safe;
  return safe;
}

export async function fetchBookingConfig(forceRefresh = false): Promise<PublicBookingConfig> {
  if (!forceRefresh && inflightRequest) {
    return inflightRequest;
  }

  const run = (async (): Promise<PublicBookingConfig> => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(getApiUrl('/api/booking-config'), {
          signal: controller.signal
        });
        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.includes('application/json')) {
          const data = await res.json();
          const workerCount = setCachedWorkerCount(Number(data.workerCount) || 1);
          return {
            workerCount,
            hourlyRateCad: typeof data.hourlyRateCad === 'number' ? data.hourlyRateCad : 50,
            winterMode: typeof data.winterMode === 'boolean' ? data.winterMode : WINTER_MODE
          };
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Fallback gracefully when backend is unreachable
    }
    return {
      workerCount: cachedWorkerCount,
      hourlyRateCad: 50,
      winterMode: WINTER_MODE
    };
  })();

  inflightRequest = run;
  try {
    return await run;
  } finally {
    inflightRequest = null;
  }
}
