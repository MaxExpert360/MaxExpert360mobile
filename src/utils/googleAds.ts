export const GOOGLE_ADS_TAG_ID = 'AW-18561067117';
export const GOOGLE_ADS_CONVERSION_LABEL = 'EiKBCJvhksYdEO3QzZJF';
export const GOOGLE_ADS_SEND_TO = `${GOOGLE_ADS_TAG_ID}/${GOOGLE_ADS_CONVERSION_LABEL}`;

export const CONSENT_STORAGE_KEY = 'maxexpert360_consent_v2';
export const CONVERSION_STORAGE_PREFIX = 'maxexpert360_gads_conv_';

export type ConsentDecision = 'granted' | 'denied';

export interface StoredConsentState {
  status: ConsentDecision;
  updatedAt: string;
  version: 2;
}

const inMemoryTrackedIds = new Set<string>();

function getGtagFn(): ((...args: any[]) => void) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { gtag?: (...args: any[]) => void };
  return typeof w.gtag === 'function' ? w.gtag : null;
}

/**
 * Reads saved Google Consent Mode v2 preference from localStorage.
 * Returns null if the user has not made an explicit choice yet.
 */
export function getStoredConsentStatus(): ConsentDecision | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CONSENT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredConsentState>;
    if (parsed.status === 'granted' || parsed.status === 'denied') {
      return parsed.status;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Saves the user's Consent Mode v2 choice and dispatches gtag('consent', 'update', ...).
 */
export function applyGoogleConsentUpdate(granted: boolean): ConsentDecision {
  const decision: ConsentDecision = granted ? 'granted' : 'denied';
  const payload: StoredConsentState = {
    status: decision,
    updatedAt: new Date().toISOString(),
    version: 2
  };

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage errors in restricted browsing modes
    }

    const gtag = getGtagFn();
    if (gtag) {
      gtag('consent', 'update', {
        ad_storage: decision,
        ad_user_data: decision,
        ad_personalization: decision,
        analytics_storage: decision
      });
    }
  }

  return decision;
}

/**
 * Checks whether a Square booking conversion was already recorded for this bookingId.
 */
export function hasConversionBeenTracked(bookingId: string): boolean {
  const cleanId = bookingId.trim();
  if (!cleanId) return false;
  if (inMemoryTrackedIds.has(cleanId)) return true;

  if (typeof window === 'undefined') return false;
  const storageKey = `${CONVERSION_STORAGE_PREFIX}${cleanId}`;

  try {
    if (window.localStorage.getItem(storageKey) === '1') {
      inMemoryTrackedIds.add(cleanId);
      return true;
    }
  } catch {
    // Ignore restricted localStorage contexts
  }

  try {
    if (window.sessionStorage.getItem(storageKey) === '1') {
      inMemoryTrackedIds.add(cleanId);
      return true;
    }
  } catch {
    // Ignore restricted sessionStorage contexts
  }

  return false;
}

function markConversionTracked(bookingId: string): void {
  const cleanId = bookingId.trim();
  inMemoryTrackedIds.add(cleanId);

  if (typeof window === 'undefined') return;
  const storageKey = `${CONVERSION_STORAGE_PREFIX}${cleanId}`;

  try {
    window.localStorage.setItem(storageKey, '1');
  } catch {
    // Ignore restricted localStorage contexts
  }

  try {
    window.sessionStorage.setItem(storageKey, '1');
  } catch {
    // Ignore restricted sessionStorage contexts
  }
}

/**
 * Clears in-memory deduplication cache (used only in automated tests).
 */
export function resetInMemoryConversionCacheForTests(): void {
  inMemoryTrackedIds.clear();
}

export interface TrackSquareBookingConversionParams {
  bookingId?: string | null;
  value?: number | null;
  success?: boolean;
}

/**
 * Fires Google Ads conversion event strictly after a real Square booking is created and confirmed.
 * - Uses the unique Square Booking ID as transaction_id to prevent duplicate conversions.
 * - Persists tracking status across page refreshes via localStorage + sessionStorage + memory Set.
 * - Sends zero customer personal data (PII).
 */
export function trackSquareBookingConversion(params: TrackSquareBookingConversionParams): boolean {
  if (params.success === false) return false;

  const cleanBookingId = typeof params.bookingId === 'string' ? params.bookingId.trim() : '';
  if (!cleanBookingId || cleanBookingId.startsWith('pending_')) {
    return false;
  }

  if (hasConversionBeenTracked(cleanBookingId)) {
    return false;
  }

  const gtag = getGtagFn();
  if (!gtag) {
    return false;
  }

  // Lock before dispatching so React StrictMode double-effects or fast re-renders cannot fire twice
  markConversionTracked(cleanBookingId);

  const rawValue = typeof params.value === 'number' && Number.isFinite(params.value) && params.value >= 0
    ? params.value
    : 0;
  const safeValue = Math.round(rawValue * 100) / 100;

  try {
    gtag('event', 'conversion', {
      send_to: GOOGLE_ADS_SEND_TO,
      value: safeValue,
      currency: 'CAD',
      transaction_id: cleanBookingId
    });
    return true;
  } catch {
    return false;
  }
}
