import { BookingCart, AutoBookingFormData, Language, CartItem } from '../types';
import { DYNASTIE_INFO } from '../data/dynastieData';
import { getApiUrl } from '../config/api';
import {
  getLocalizedSlotLabel,
  validateBookingSchedule,
  filterSlotsForDuration
} from '../config/bookingSchedule';
import { calculateDynamicDuration } from '../utils/calculatorEngine';
import { getClientGooglePlacesSuggestions, getClientGooglePlaceDetails } from './googleMapsLoader';
import { WINTER_MODE } from '../config/winterMode';

export interface SquareApiErrorDetail {
  category: string;
  code: string;
  detail: string;
  field?: string;
}

export interface SquareApiBookingResult {
  success: boolean;
  bookingId?: string;
  status?: string;
  version?: number;
  startAt?: string;
  locationId?: string;
  customerId?: string;
  createdAt?: string;
  totalPrice?: number;
  error?: string;
  details?: string;
  squareErrors?: SquareApiErrorDetail[];
  diagnostic?: any;
}

export interface SquareServerStatus {
  configured: boolean;
  environment: string;
  activeLocationId?: string | null;
  locations?: Array<{ id: string; name: string; address?: string }>;
  message?: string;
  error?: string;
}

function localizeNetworkError(rawErr: unknown, lang: Language = 'fr', httpStatus?: number): string {
  const msg = rawErr instanceof Error ? rawErr.message : String(rawErr || '');
  const isTimeout =
    rawErr instanceof Error &&
    (rawErr.name === 'AbortError' || rawErr.name === 'TimeoutError' || /timeout|aborted/i.test(msg));
  const isNetworkFail = /load failed|failed to fetch|networkerror|network request failed|econn|enotfound|fetch/i.test(msg);

  if (isTimeout) {
    return lang === 'en'
      ? 'The server took too long to respond. Please try again or call us at 873-657-5102.'
      : lang === 'ua'
      ? 'Сервер не відповів вчасно. Спробуйте ще раз або зателефонуйте 873-657-5102.'
      : 'Le serveur met trop de temps à répondre. Veuillez réessayer ou appeler le 873-657-5102.';
  }

  if (httpStatus && httpStatus >= 500) {
    return lang === 'en'
      ? 'Our booking service is temporarily unavailable. Please try again in a few moments or call us at 873-657-5102.'
      : lang === 'ua'
      ? 'Сервіс бронювання тимчасово недоступний. Спробуйте ще раз за кілька хвилин або зателефонуйте 873-657-5102.'
      : 'Le service de réservation est temporairement indisponible. Veuillez réessayer dans quelques instants ou nous appeler au 873-657-5102.';
  }

  if (isNetworkFail) {
    return lang === 'en'
      ? 'Connection to the booking server was interrupted. Please check your connection and try again, or call 873-657-5102.'
      : lang === 'ua'
      ? 'Не вдалося з’єднатися із сервером. Перевірте інтернет і спробуйте ще раз або зателефонуйте 873-657-5102.'
      : 'La connexion au serveur de réservation a été interrompue. Vérifiez votre accès internet et réessayez, ou appelez le 873-657-5102.';
  }

  return lang === 'en'
    ? 'An unexpected error occurred. Please try again or call 873-657-5102.'
    : lang === 'ua'
    ? 'Сталася непередбачена помилка. Спробуйте ще раз або зателефонуйте 873-657-5102.'
    : 'Une erreur inattendue est survenue. Veuillez réessayer ou appeler le 873-657-5102.';
}

async function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit = {}, timeoutMs = 20000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Checks Square integration status from the backend API
 */
export async function checkSquareServerStatus(lang: Language = 'fr'): Promise<SquareServerStatus> {
  try {
    const res = await fetchWithTimeout(getApiUrl('/api/square/status'), {}, 12000);
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        configured: false,
        environment: 'unknown',
        error: localizeNetworkError(null, lang, res.status)
      };
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return {
        configured: false,
        environment: 'unknown',
        error: err.error || localizeNetworkError(null, lang, res.status)
      };
    }
    return await res.json();
  } catch (err: any) {
    return {
      configured: false,
      environment: 'unknown',
      error: localizeNetworkError(err, lang)
    };
  }
}

export interface FormattedSquareSlot {
  value: string; // '09:00'
  label: string; // '09h00'
  startAtIso: string; // '2026-10-06T13:00:00Z'
}

/**
 * Converts a Square UTC start_at timestamp (e.g. '2026-10-06T13:00:00Z')
 * into America/Toronto (Quebec) local time, preventing any timezone shift.
 */
export function formatSquareSlotToQuebecTime(utcIsoString: string): { value: string; label: string } {
  const dateObj = new Date(utcIsoString);
  const formatter = new Intl.DateTimeFormat('fr-CA', {
    timeZone: 'America/Toronto',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
  const parts = formatter.formatToParts(dateObj);
  const hour = parts.find(p => p.type === 'hour')?.value.padStart(2, '0') || '09';
  const minute = parts.find(p => p.type === 'minute')?.value.padStart(2, '0') || '00';
  return {
    value: `${hour}:${minute}`,
    label: `${hour}h${minute}`
  };
}

/**
 * Extracts and deduplicates real available time slots from Square checkAvailability response
 */
export function extractQuebecSlotsFromSquareAvailability(
  availabilities: Array<{ start_at: string }>,
  dateStr?: string,
  durationMinutes?: number
): FormattedSquareSlot[] {
  if (!Array.isArray(availabilities)) return [];
  const map = new Map<string, FormattedSquareSlot>();

  for (const item of availabilities) {
    if (!item?.start_at) continue;
    const { value, label } = formatSquareSlotToQuebecTime(item.start_at);
    if (dateStr) {
      const scheduleCheck = validateBookingSchedule(dateStr, value);
      if (!scheduleCheck.isValid) continue;
    }
    if (!map.has(value)) {
      map.set(value, {
        value,
        label,
        startAtIso: item.start_at
      });
    }
  }

  const sorted = Array.from(map.values()).sort((a, b) => a.value.localeCompare(b.value));
  if (dateStr && typeof durationMinutes === 'number' && durationMinutes > 0) {
    return filterSlotsForDuration(sorted, dateStr, durationMinutes);
  }
  return sorted;
}

/**
 * Searches real-time availability on Square to prevent double booking
 */
export async function checkSquareAvailability(
  date: string,
  serviceVariationIds?: string[],
  lang: Language = 'fr',
  durationMinutes?: number
) {
  try {
    const res = await fetchWithTimeout(getApiUrl('/api/square/availability'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date, serviceVariationIds, durationMinutes, language: lang })
    }, 15000);

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        success: false,
        unavailableDueToServer: true,
        error: localizeNetworkError(null, lang, res.status)
      };
    }

    const data = await res.json();
    if (!res.ok && !data.error) {
      data.error = localizeNetworkError(null, lang, res.status);
    }
    return data;
  } catch (err: any) {
    return {
      success: false,
      unavailableDueToServer: true,
      error: localizeNetworkError(err, lang)
    };
  }
}

/**
 * Official Square Online Appointments Booking Flow URL
 */
export const OFFICIAL_SQUARE_BOOKING_URL = 'https://app.squareup.com/appointments/book/bcdye64cpl79lq/LDRK1PM7Q1DCN/start';

/**
 * Opens the official Square Online Appointments booking flow reliably across desktop,
 * iPhone Safari, Android Chrome, and Facebook/Instagram in-app browsers where window.open popups are blocked.
 */
export function openOfficialSquareBooking(): void {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isInAppWebView = /FBAN|FBAV|FB_IAB|Instagram|Line\/|MicroMessenger/i.test(ua);
  const isMobileSafari = /iPhone|iPad|iPod/i.test(ua) && !/CriOS|FxiOS/i.test(ua);

  try {
    if (isInAppWebView || isMobileSafari) {
      window.location.assign(OFFICIAL_SQUARE_BOOKING_URL);
      return;
    }
    const newWindow = window.open(OFFICIAL_SQUARE_BOOKING_URL, '_blank', 'noopener,noreferrer');
    if (!newWindow || newWindow.closed || typeof newWindow.closed === 'undefined') {
      window.location.assign(OFFICIAL_SQUARE_BOOKING_URL);
    }
  } catch {
    window.location.href = OFFICIAL_SQUARE_BOOKING_URL;
  }
}

/**
 * Submits the completed customer booking request to the backend Square Bookings API.
 */
export async function submitRealSquareBooking(
  cart: BookingCart,
  formData: AutoBookingFormData,
  lang: Language = 'fr',
  clientRequestId?: string
): Promise<SquareApiBookingResult> {
  try {
    const hasVehicleService =
      !WINTER_MODE &&
      Array.isArray(cart?.items) &&
      cart.items.some(it => it.category === 'auto' || it.category === 'truck');

    const payload = {
      clientName: formData.clientName,
      clientPhone: formData.clientPhone,
      clientEmail: formData.clientEmail,
      serviceAddress: formData.serviceAddress,
      postalCode: formData.postalCode || formData.confirmedPostalCode,
      confirmedPostalCode: formData.confirmedPostalCode,
      googlePostalCode: formData.googlePostalCode,
      postalCodeSource: formData.postalCodeSource,
      preferredDate: formData.preferredDate,
      preferredTimeSlot: formData.preferredTimeSlot,
      ...(hasVehicleService
        ? {
            vehicleMake: formData.vehicleMake,
            vehicleModel: formData.vehicleModel,
            vehicleYear: formData.vehicleYear,
            vehicleCategory: formData.vehicleCategory,
            vehicleMakeModel: formData.vehicleMakeModel
          }
        : {}),
      winterMode: WINTER_MODE,
      notes: formData.notes,
      bookingPhotos: formData.bookingPhotos,
      smsVerificationToken: formData.smsVerificationToken,
      cart,
      language: lang,
      clientRequestId
    };

    const res = await fetchWithTimeout(getApiUrl('/api/square/create-booking'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    }, 25000);

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        success: false,
        error: localizeNetworkError(null, lang, res.status)
      };
    }

    const data = await res.json();
    if (!res.ok && !data.error) {
      data.error = localizeNetworkError(null, lang, res.status);
    }
    return data;
  } catch (err: any) {
    return {
      success: false,
      error: localizeNetworkError(err, lang)
    };
  }
}

function formatSummaryCad(val: number): string {
  const num = Math.round((Number(val) || 0) * 100) / 100;
  return num % 1 === 0 ? String(num) : num.toFixed(2);
}

/**
 * Generates a clean human-readable and system-parseable Order Summary receipt
 */
export function generateOrderSummaryText(
  cart: BookingCart,
  lang: Language,
  customerData?: Partial<AutoBookingFormData>,
  bookingRef?: string
): string {
  const isFr = lang === 'fr';
  const isUa = lang === 'ua';

  const title = isFr
    ? 'RÉCAPITULATIF DE COMMANDE - MAXEXPERT360'
    : isUa
    ? 'ДЕТАЛІ ЗАМОВЛЕННЯ - MAXEXPERT360'
    : 'ORDER SUMMARY - MAXEXPERT360';

  const lines: string[] = [];
  lines.push(`==============================`);
  lines.push(title);
  if (bookingRef) {
    lines.push(`Square Booking ID: ${bookingRef}`);
  }
  lines.push(`==============================`);
  lines.push(isFr ? 'PRESTATIONS CHOISIES :' : isUa ? 'ОБРАНІ ПОСЛУГИ :' : 'SELECTED SERVICES :');

  if (cart.items.length === 0) {
    lines.push(`- ${isFr ? 'Aucun service sélectionné' : 'No service selected'}`);
  } else {
    cart.items.forEach((item, idx) => {
      const itemName = item.name[lang] || item.name.fr;
      const detailVal = item.details?.[lang] || item.details?.fr;
      const detailStr = detailVal && detailVal.toLowerCase() !== itemName.toLowerCase() ? ` (${detailVal})` : '';
      lines.push(`${idx + 1}. ${itemName}${detailStr}`);
      lines.push(`   Quantité: ${item.quantity} × ${formatSummaryCad(item.unitPrice)} $ = ${formatSummaryCad(item.totalPrice)} $ CAD`);
    });
  }

  lines.push(`------------------------------`);
  lines.push(`${isFr ? 'Sous-total' : isUa ? 'Підсумок' : 'Subtotal'}: ${formatSummaryCad(cart.subtotal)} $ CAD`);
  
  if (cart.minimumAdjustment > 0) {
    lines.push(`${isFr ? 'Ajustement minimum de déplacement' : 'Minimum service adjustment'}: +${formatSummaryCad(cart.minimumAdjustment)} $ CAD`);
  }
  
  lines.push(`${isFr ? 'Prix total estimé' : isUa ? 'РАЗОМ' : 'TOTAL ESTIMATE'}: ${formatSummaryCad(cart.totalPrice)} $ CAD`);
  lines.push(`${isFr ? 'Durée totale estimée' : isUa ? 'Орієнтовний час' : 'Est. Duration'}: ${cart.estimatedDuration[lang] || cart.estimatedDuration.fr}`);
  lines.push(`${isFr ? 'Service' : 'Format'}: Mobile à domicile (Drummondville)`);

  const includeVehicleFields =
    !WINTER_MODE &&
    Array.isArray(cart.items) &&
    cart.items.some(it => it.category === 'auto' || it.category === 'truck');

  if (customerData) {
    lines.push(`------------------------------`);
    lines.push(isFr ? 'COORDONNÉES CLIENT :' : isUa ? 'КОНТАКТИ КЛІЄНТА :' : 'CUSTOMER DETAILS :');
    if (customerData.clientName) lines.push(`Nom: ${customerData.clientName}`);
    if (customerData.clientPhone) lines.push(`Tél: ${customerData.clientPhone}`);
    if (customerData.clientEmail) lines.push(`Courriel: ${customerData.clientEmail}`);
    if (customerData.serviceAddress) lines.push(`Adresse: ${customerData.serviceAddress}`);
    if (customerData.preferredDate) {
      const slotStr = getLocalizedSlotLabel(customerData.preferredDate, customerData.preferredTimeSlot, lang);
      lines.push(`Date: ${customerData.preferredDate} (${slotStr})`);
    }
    if (includeVehicleFields && customerData.vehicleMakeModel) {
      lines.push(`Objet: ${customerData.vehicleMakeModel}`);
    }
    if (customerData.notes) {
      lines.push(`Notes: ${customerData.notes}`);
    }
  }

  lines.push(`==============================`);
  lines.push(`Contact: ${DYNASTIE_INFO.phones[0].number} | ${DYNASTIE_INFO.website}`);
  return lines.join('\n');
}

/**
 * Builds the direct Square Appointments booking URL with prefilled parameters
 */
export function buildSquareBookingUrl(
  _cart?: BookingCart,
  _customerData?: Partial<AutoBookingFormData>,
  _lang: Language = 'fr'
): string {
  return OFFICIAL_SQUARE_BOOKING_URL;
}

/**
 * Prepares the payload for direct Square Bookings API integration
 */
export function createSquareBookingApiPayload(
  cart: BookingCart,
  customerData: AutoBookingFormData
) {
  const idempotencyKey = `MAX-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
  const summary = generateOrderSummaryText(cart, 'fr', customerData);

  const fallbackDuration = calculateDynamicDuration(cart.subtotal ?? cart.totalPrice ?? 0, cart.workerCount || 1).estimatedDurationMinutes;
  const durationMinutes =
    typeof cart.durationMinutes === 'number' && cart.durationMinutes > 0
      ? Math.max(15, Math.round(cart.durationMinutes))
      : Math.max(15, fallbackDuration);

  let startAt: string | undefined = undefined;
  if (customerData.preferredDate) {
    const validated = validateBookingSchedule(customerData.preferredDate, customerData.preferredTimeSlot);
    if (!validated.isValid) {
      throw new Error(validated.error?.fr || 'Créneau horaire non disponible pour cette date.');
    }
    startAt = validated.startAtIso;
  }

  return {
    idempotency_key: idempotencyKey,
    booking: {
      start_at: startAt,
      location_id: DYNASTIE_INFO.squareBooking?.locationId || 'LDRK1PM7Q1DCN',
      customer_note: summary,
      seller_note: `Client: ${customerData.clientName} (${customerData.clientPhone}) | Adresse: ${customerData.serviceAddress}`,
      appointment_segments: [
        {
          duration_minutes: durationMinutes
        }
      ]
    }
  };
}

/**
 * Helper to copy summary to clipboard
 */
export async function copySummaryToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    } else {
      const textArea = document.createElement('textarea');
      textArea.value = text;
      textArea.style.position = 'fixed';
      textArea.style.left = '-999999px';
      textArea.style.top = '-999999px';
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();
      const successful = document.execCommand('copy');
      document.body.removeChild(textArea);
      return successful;
    }
  } catch (err) {
    console.error('Failed to copy to clipboard', err);
    return false;
  }
}

/**
 * Creates default initial cart (SUV Interieur + Exterieur Complet, or Sofa 3 places in Winter Mode)
 */
export function createDefaultCart(): BookingCart {
  if (WINTER_MODE) {
    return calculateCartSummary(
      [
        {
          id: 'sofa_3',
          category: 'furniture',
          name: {
            fr: 'Sofa standard 3 places',
            ua: 'Диван стандарт 3-місний',
            en: 'Standard 3-seat sofa'
          },
          details: {
            fr: "Nettoyage & Extraction à l'eau chaude",
            ua: 'Хімчистка та гаряча екстракція',
            en: 'Hot water deep extraction'
          },
          quantity: 1,
          unitPrice: 130,
          totalPrice: 130
        }
      ],
      'furniture',
      1
    );
  }

  return calculateCartSummary(
    [
      {
        id: 'complet_suv',
        category: 'auto',
        name: {
          fr: 'Intérieur + Extérieur Complet',
          ua: 'Повний Комплекс: Салон + Кузов',
          en: 'Complete Interior + Exterior'
        },
        details: {
          fr: 'VUS / SUV',
          ua: 'Кросовер / VUS',
          en: 'SUV / Crossover'
        },
        quantity: 1,
        unitPrice: 209,
        totalPrice: 209
      }
    ],
    'auto',
    1
  );
}

/**
 * Recalculates unified cart totals, subtotal, carpet-only minimum, and dynamic duration ($50 CAD / man-hour).
 */
export function calculateCartSummary(
  items: CartItem[],
  activeCategory?: 'auto' | 'furniture' | 'carpet' | 'mattress' | 'truck' | 'extra' | 'multi',
  workerCount: number = 1
): BookingCart {
  const activeItems = items
    .filter(it => it.quantity > 0)
    .map(it => ({
      ...it,
      totalPrice: Math.round(it.unitPrice * it.quantity * 100) / 100
    }));

  const rawSubtotal = activeItems.reduce((sum, it) => sum + it.totalPrice, 0);
  const subtotal = Math.round(rawSubtotal * 100) / 100;

  // Mobile minimum ($80 CAD) applies strictly to carpet-only bookings (never duplicated and never triggered when other services exist)
  const carpetOnly = activeItems.length > 0 && activeItems.every(it => it.category === 'carpet');
  const minimumAdjustment = carpetOnly && subtotal > 0 && subtotal < 80 ? Math.round((80 - subtotal) * 100) / 100 : 0;
  const totalPrice = Math.round((subtotal + minimumAdjustment) * 100) / 100;

  // Dynamic duration calculation strictly from selected service price without taxes
  const dynamicDuration = calculateDynamicDuration(subtotal, workerCount);
  const durationMinutes = dynamicDuration.estimatedDurationMinutes;

  const uniqueCategories = new Set(activeItems.map(it => it.category));
  const resolvedCategory =
    activeItems.length === 0
      ? activeCategory || (WINTER_MODE ? 'furniture' : 'auto')
      : uniqueCategories.size > 1
      ? 'multi'
      : activeItems[0].category;

  return {
    items: activeItems,
    subtotal,
    travelFee: 0,
    minimumAdjustment,
    totalPrice,
    durationMinutes,
    durationMinutesRange: { min: durationMinutes, max: durationMinutes },
    workerCount: dynamicDuration.workerCount,
    estimatedDuration: dynamicDuration.formatted,
    activeCategory: resolvedCategory
  };
}

// ================= CUSTOMER AUTH & SMS VERIFICATION =================

export interface SmsVerificationResponse {
  success: boolean;
  message?: string;
  maskedPhone?: string;
  normalizedPhone?: string;
  cooldownSeconds?: number;
  isResend?: boolean;
  error?: string;
}

export interface VerifyCodeResponse {
  success: boolean;
  verified: boolean;
  isReturning: boolean;
  verificationToken?: string;
  error?: string;
  customer?: {
    id: string;
    name: string;
    phone: string;
    email?: string;
    primaryAddress?: string;
    addressDetails?: any;
    postalCode?: string;
    completedBookingsCount: number;
    lastBookingDate?: string;
    bookingHistory?: any[];
  } | null;
  loyalty?: {
    completedBookingsCount: number;
    nextRewardAt: number | null;
    visitsUntilNextReward: number;
    unlockedRewards: Array<{
      id: string;
      title: { fr: string; ua: string; en: string };
      description: { fr: string; ua: string; en: string };
      requiredVisits: number;
      rewardValue: number;
      rewardType: 'service' | 'credit';
      claimed: boolean;
    }>;
    allTiers: any[];
  };
  welcomeMessage?: string;
}

export async function requestSmsVerification(
  phone: string,
  isResend = false,
  lang: Language = 'fr'
): Promise<SmsVerificationResponse> {
  try {
    const response = await fetchWithTimeout(getApiUrl('/api/auth/send-code'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, isResend, language: lang })
    }, 15000);

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new Error(localizeNetworkError(null, lang, response.status));
    }

    const data = await response.json().catch(() => ({
      success: false,
      error: localizeNetworkError(null, lang, response.status)
    }));

    if (!response.ok || !data.success) {
      throw new Error(
        data.error ||
          (lang === 'en'
            ? 'Unable to send verification code right now. Please try again.'
            : lang === 'ua'
            ? 'Не вдалося надіслати код перевірки. Спробуйте ще раз.'
            : 'Impossible d’envoyer le code pour le moment. Veuillez réessayer.')
      );
    }

    return data;
  } catch (err: any) {
    if (
      err instanceof Error &&
      err.message &&
      !/load failed|failed to fetch|networkerror|network request failed|timeout|aborted|econn|enotfound/i.test(err.message)
    ) {
      throw err;
    }
    throw new Error(localizeNetworkError(err, lang));
  }
}

export async function verifySmsCode(
  phone: string,
  code: string,
  lang: Language = 'fr'
): Promise<VerifyCodeResponse> {
  try {
    const response = await fetchWithTimeout(getApiUrl('/api/auth/verify-code'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, code, language: lang })
    }, 15000);

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new Error(localizeNetworkError(null, lang, response.status));
    }

    const data = await response.json().catch(() => ({
      success: false,
      error: localizeNetworkError(null, lang, response.status)
    }));

    if (!response.ok || !data.success) {
      throw new Error(
        data.error ||
          (lang === 'en'
            ? 'The verification code is incorrect.'
            : lang === 'ua'
            ? 'Невірний код перевірки.'
            : 'Le code de vérification est incorrect.')
      );
    }

    return data;
  } catch (err: any) {
    if (
      err instanceof Error &&
      err.message &&
      !/load failed|failed to fetch|networkerror|network request failed|timeout|aborted|econn|enotfound/i.test(err.message)
    ) {
      throw err;
    }
    throw new Error(localizeNetworkError(err, lang));
  }
}

export interface CustomerLookupResult {
  success: boolean;
  exists: boolean;
  isReturning: boolean;
  verified?: boolean;
  welcomeMessage?: string | null;
  customer?: any;
  loyalty?: any;
}

export async function lookupCustomerPhone(phone: string): Promise<CustomerLookupResult> {
  if (!phone || !phone.trim()) {
    return { success: false, exists: false, isReturning: false, welcomeMessage: null };
  }

  try {
    const response = await fetchWithTimeout(getApiUrl(`/api/customers/lookup?phone=${encodeURIComponent(phone.trim())}`), {}, 8000);
    if (!response.ok) {
      return { success: false, exists: false, isReturning: false, welcomeMessage: null };
    }
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return { success: false, exists: false, isReturning: false, welcomeMessage: null };
    }
    const data = await response.json();
    return data;
  } catch {
    return { success: false, exists: false, isReturning: false, welcomeMessage: null };
  }
}

/**
 * Validates and normalizes Canadian mobile phone numbers to E.164 (+1XXXXXXXXXX)
 */
export function normalizeCanadianPhoneClient(rawPhone: string): {
  isValid: boolean;
  e164: string;
  formatted: string;
} {
  if (!rawPhone) return { isValid: false, e164: '', formatted: '' };

  const digits = rawPhone.replace(/\D/g, '');
  let tenDigit = '';

  if (digits.length === 10) {
    tenDigit = digits;
  } else if (digits.length === 11 && digits.startsWith('1')) {
    tenDigit = digits.substring(1);
  } else {
    return { isValid: false, e164: '', formatted: rawPhone };
  }

  // Validate North American Numbering Plan area code and exchange code (first digit between 2-9)
  const areaCodeFirst = parseInt(tenDigit.charAt(0), 10);
  const exchangeFirst = parseInt(tenDigit.charAt(3), 10);
  if (areaCodeFirst < 2 || exchangeFirst < 2) {
    return { isValid: false, e164: '', formatted: rawPhone };
  }

  const e164 = `+1${tenDigit}`;
  const formatted = `(${tenDigit.substring(0, 3)}) ${tenDigit.substring(3, 6)}-${tenDigit.substring(6)}`;

  return { isValid: true, e164, formatted };
}

// ================= GOOGLE MAPS ADDRESS AUTOCOMPLETE =================

export interface AddressSuggestionItem {
  placeId: string;
  description: string;
  mainText: string;
  secondaryText: string;
}

export interface ParsedAddressResult {
  placeId: string;
  place_id?: string;
  formattedAddress: string;
  formatted_address?: string;
  streetNumber: string;
  street_number?: string;
  streetName: string;
  route?: string;
  city: string;
  province: string;
  postalCode: string;
  postal_code?: string;
  googlePostalCode?: string;
  confirmedPostalCode?: string;
  postalCodeSource?: 'manual' | 'google';
  postalCodeStatus?: 'suggested' | 'manually_confirmed' | 'externally_verified';
  country: string;
  latitude: number;
  longitude: number;
  hasValidPostalCode: boolean;
  isVerified?: boolean;
  placeDetailsPostalCode?: string;
  geocodingPostalCode?: string;
  postalCodeMismatch?: boolean;
  postalCodeErrorMessage?: string;
}

export async function fetchAddressSuggestions(input: string): Promise<AddressSuggestionItem[]> {
  if (!input || input.trim().length < 2) return [];

  // 1. Prioritize official client-side Google Places Autocomplete (uses browser HTTP referer)
  try {
    const clientSuggestions = await getClientGooglePlacesSuggestions(input);
    if (clientSuggestions && clientSuggestions.length > 0) {
      return clientSuggestions;
    }
  } catch (err) {
    console.warn('[Address Autocomplete] Client Google Places call failed, trying server fallback:', err);
  }

  // 2. Server-side proxy fallback
  try {
    const response = await fetchWithTimeout(getApiUrl(`/api/maps/autocomplete?input=${encodeURIComponent(input.trim())}`), {}, 8000);
    if (!response.ok) return [];

    const data = await response.json().catch(() => ({ suggestions: [] }));
    return Array.isArray(data.suggestions) ? data.suggestions : [];
  } catch {
    return [];
  }
}

export async function fetchPlaceDetails(placeId: string, addressFallback?: string): Promise<ParsedAddressResult | null> {
  // 1. Prioritize official client-side Google Places Details (uses browser HTTP referer)
  try {
    const clientDetails = await getClientGooglePlaceDetails(placeId, addressFallback);
    if (clientDetails && clientDetails.formattedAddress) {
      return clientDetails;
    }
  } catch (err) {
    console.warn('[Place Details] Client Google Place Details call failed, trying server fallback:', err);
  }

  // 2. Server-side proxy fallback
  try {
    const params = new URLSearchParams();
    if (placeId) params.set('placeId', placeId);
    if (addressFallback) params.set('address', addressFallback);

    const response = await fetchWithTimeout(getApiUrl(`/api/maps/place-details?${params.toString()}`), {}, 8000);
    if (!response.ok) return null;

    const data = await response.json().catch(() => ({ success: false }));
    return data.success && data.details ? data.details : null;
  } catch {
    return null;
  }
}

/**
 * Helper to safely extract address component by type from Google Places addressComponents
 */
export function getAddressComponent(
  components: Array<{ long_name?: string; short_name?: string; longText?: string; shortText?: string; types?: string[] }> | null | undefined,
  type: string
): string {
  if (!components) return '';
  const component = components.find((c) => c.types?.includes(type));
  return component?.longText || component?.long_name || component?.shortText || component?.short_name || '';
}

/**
 * Standard Canadian Postal Code Regular Expression after normalization (^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z] \d[ABCEGHJ-NPRSTV-Z]\d$)
 */
export const CANADIAN_POSTAL_CODE_REGEX = /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z] \d[ABCEGHJ-NPRSTV-Z]\d$/;

/**
 * Normalizes a Canadian postal code cleanly to standard "A1A 1A1"
 * Accepts: A1A1A1, a1a1a1, A1A 1A1, j2c 1n8, etc. -> A1A 1A1
 */
export function normalizeCanadianPostalCode(value?: string): string {
  if (!value) return '';
  const cleaned = value
    .replace(/\s+/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
  if (cleaned.length <= 3) return cleaned;
  return `${cleaned.slice(0, 3)} ${cleaned.slice(3)}`;
}

/**
 * Validates Canadian Postal Code format after normalization
 */
export function isValidCanadianPostalCode(value?: string): boolean {
  if (!value) return false;
  const normalized = normalizeCanadianPostalCode(value);
  return CANADIAN_POSTAL_CODE_REGEX.test(normalized);
}

export const validateCanadianPostalCode = isValidCanadianPostalCode;

/**
 * Formats and normalizes a Canadian postal code cleanly with a space (e.g. "a1a1a1" -> "A1A 1A1")
 */
export function formatCanadianPostalCode(postalCode?: string): string {
  return normalizeCanadianPostalCode(postalCode);
}
