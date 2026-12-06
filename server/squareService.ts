import crypto from 'crypto';
import { resolveServiceVariation, LiveSquareVariation } from './squareCatalogMapping';
import { customerDb } from './customerDb';
import { googleMapsService } from './mapsService';
import {
  validateBookingSchedule,
  getEasternTimeOffset,
  formatSquareSlotToQuebecTime,
  doesDurationFitInSlot,
  filterSlotsForDuration
} from './bookingSchedule';
import { squareOAuthService } from './squareOAuthService';
import { ownerNotificationService, OwnerBookingNotificationParams } from './ownerNotificationService';
import { adminSettingsService, sanitizeWorkerCount } from './adminSettings';
import { WINTER_MODE } from '../src/config/winterMode';

export interface NormalizedBookingItem {
  id: string;
  category: string;
  name: string;
  details: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  isExtra: boolean;
}

export interface BuiltSquareBookingArtifacts {
  normalizedItems: NormalizedBookingItem[];
  mainPackageDisplayName: string;
  extraServicesDetails: string[];
  itemizedLines: string[];
  rawSubtotal: number;
  minimumAdjustment: number;
  calculatedTotal: number;
  workerCount: number;
  totalJobMinutes: number;
  durationLabel: string;
  hasVehicleInCart: boolean;
  excludeVehicleInfo: boolean;
  customerNote: string;
  sellerNote: string;
  ownerNotificationParams: Omit<OwnerBookingNotificationParams, 'bookingId'>;
}

function roundCad(val: number): number {
  return Math.round((Number(val) || 0) * 100) / 100;
}

function formatCad(val: number): string {
  const rounded = roundCad(val);
  return rounded % 1 === 0 ? String(rounded) : rounded.toFixed(2);
}

function resolveLocalizedString(raw: unknown, lang: 'fr' | 'ua' | 'en' = 'fr', fallback = ''): string {
  if (typeof raw === 'string') return raw.trim();
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const candidate = obj[lang] ?? obj.fr ?? obj.en ?? obj.ua;
    if (typeof candidate === 'string') return candidate.trim();
  }
  return fallback;
}

function isExtraCartItem(item: any): boolean {
  const id = String(item?.id || item?.serviceId || '').toLowerCase();
  const cat = String(item?.category || '').toLowerCase();
  return (
    cat === 'extra' ||
    cat === 'addon' ||
    id.startsWith('extra_') ||
    id.startsWith('stain_') ||
    id.startsWith('odor_') ||
    ['pet_hair', 'excessive_dirt', 'difficult_stains', 'stains', 'odor_neutralization', 'child_seat', 'heavy_dirt'].includes(id)
  );
}

export function buildSquareBookingArtifacts(
  input: BookingRequestInput,
  workerCountOverride?: number
): BuiltSquareBookingArtifacts {
  const lang = input.language || 'fr';
  const rawItems = Array.isArray(input.cart?.items) ? input.cart.items : [];

  const normalizedItems: NormalizedBookingItem[] = rawItems
    .map((item: any) => {
      const qty = Math.max(1, Number(item?.quantity) || 1);
      const rawUnit = Number(item?.unitPrice);
      const rawTotal = Number(item?.totalPrice ?? item?.finalPrice ?? item?.basePrice);
      const totalPrice = Number.isFinite(rawTotal) && rawTotal >= 0
        ? roundCad(rawTotal)
        : Number.isFinite(rawUnit) && rawUnit >= 0
        ? roundCad(rawUnit * qty)
        : 0;
      const unitPrice = Number.isFinite(rawUnit) && rawUnit >= 0
        ? roundCad(rawUnit)
        : roundCad(totalPrice / qty);
      const name = resolveLocalizedString(item?.name, lang, String(item?.serviceName || item?.id || 'Service'));
      const details = resolveLocalizedString(item?.details, lang, '');

      return {
        id: String(item?.id || item?.serviceId || 'service'),
        category: String(item?.category || 'furniture').toLowerCase(),
        name,
        details,
        quantity: qty,
        unitPrice,
        totalPrice,
        isExtra: isExtraCartItem(item)
      };
    });

  const computedSubtotal = roundCad(normalizedItems.reduce((sum, it) => sum + it.totalPrice, 0));
  const rawSubtotal = normalizedItems.length > 0
    ? computedSubtotal
    : roundCad(Number(input.cart?.subtotal) || 0);

  const carpetOnly = normalizedItems.length > 0 && normalizedItems.every(it => it.category === 'carpet');
  const minimumAdjustment = carpetOnly && rawSubtotal > 0 && rawSubtotal < 80
    ? roundCad(80 - rawSubtotal)
    : 0;
  const calculatedTotal = roundCad(rawSubtotal + minimumAdjustment);

  const workerCount = sanitizeWorkerCount(
    workerCountOverride ?? adminSettingsService.getWorkerCount(),
    1
  );

  // Formula: total service price (pre-tax) / 50 CAD per man-hour / internal workerCount
  const basisPrice = rawSubtotal > 0 ? rawSubtotal : calculatedTotal;
  const formulaMinutes = basisPrice > 0 ? Math.round(((basisPrice / 50) * 60) / workerCount) : 0;
  const totalJobMinutes = Math.max(
    15,
    formulaMinutes > 0
      ? formulaMinutes
      : Math.round(Number((input.cart as any)?.durationMinutes) || Number((input.cart as any)?.durationMinutesRange?.max) || 60)
  );

  const durH = Math.floor(totalJobMinutes / 60);
  const durM = totalJobMinutes % 60;
  const durationLabel = durH === 0 ? `${durM} min` : durM === 0 ? `${durH} h` : `${durH} h ${durM} min`;

  const mainItems = normalizedItems.filter(it => !it.isExtra);
  const extraItems = normalizedItems.filter(it => it.isExtra);
  const primaryItem = mainItems[0] || normalizedItems[0];
  const mainPackageDisplayName = primaryItem ? primaryItem.name : '';

  const itemizedLines = normalizedItems.map(it => {
    const detailsSegment = it.details && it.details.toLowerCase() !== it.name.toLowerCase()
      ? ` [${it.details}]`
      : '';
    return `${it.name}${detailsSegment} — ${it.quantity} × ${formatCad(it.unitPrice)} $ = ${formatCad(it.totalPrice)} $ CAD`;
  });

  const extraServicesDetails = extraItems.map(ex => {
    const detailsSegment = ex.details ? ` [${ex.details}]` : '';
    return `${ex.name}${detailsSegment} (x${ex.quantity}) : +${formatCad(ex.totalPrice)} $ CAD`;
  });

  const hasVehicleInCart = normalizedItems.some(it => it.category === 'auto' || it.category === 'truck');
  const excludeVehicleInfo = WINTER_MODE || Boolean(input.winterMode) || !hasVehicleInCart;

  const finalPostalCode = (input.confirmedPostalCode || input.postalCode || '').trim();
  const vehicleDesc = excludeVehicleInfo
    ? ''
    : [
        input.vehicleCategory ? `Type : ${input.vehicleCategory}` : '',
        input.vehicleMake ? `Marque : ${input.vehicleMake}` : '',
        input.vehicleModel ? `Modèle : ${input.vehicleModel}` : '',
        input.vehicleYear ? `Année : ${input.vehicleYear}` : '',
        !input.vehicleMake && !input.vehicleModel && input.vehicleMakeModel ? `Objet : ${input.vehicleMakeModel}` : ''
      ]
        .filter(Boolean)
        .join(' | ');

  const minAdjLine = minimumAdjustment > 0
    ? `Ajustement minimum de déplacement : +${formatCad(minimumAdjustment)} $ CAD`
    : '';
  const subtotalLine = minimumAdjustment > 0
    ? `Sous-total services : ${formatCad(rawSubtotal)} $ CAD`
    : '';

  const customerNote = [
    '=== MAXEXPERT360 SERVICE MOBILE ===',
    ...itemizedLines.map(line => `• ${line}`),
    subtotalLine,
    minAdjLine,
    `Prix total : ${formatCad(calculatedTotal)} $ CAD`,
    `Durée estimée : ${durationLabel}${workerCount > 1 ? ` (${workerCount} techniciens)` : ''}`,
    vehicleDesc ? `Détails : ${vehicleDesc}` : '',
    input.notes?.trim() ? `Instructions : ${input.notes.trim()}` : ''
  ]
    .filter(Boolean)
    .join('\n');

  const sellerNote = [
    `Adresse intervention : ${input.serviceAddress}${finalPostalCode ? ` (${finalPostalCode})` : ''}`,
    `Client : ${input.clientName} (${input.clientPhone})`,
    ...itemizedLines.map(line => `• ${line}`),
    subtotalLine,
    minAdjLine,
    vehicleDesc ? `Détails : ${vehicleDesc}` : '',
    `Créneau souhaité : ${input.preferredTimeSlot}`,
    `Durée totale estimée : ${durationLabel} (${totalJobMinutes} min${workerCount > 1 ? `, ${workerCount} techniciens` : ''})`,
    `Total Devis : ${formatCad(calculatedTotal)} $ CAD`,
    input.notes?.trim() ? `Notes client : ${input.notes.trim()}` : ''
  ]
    .filter(Boolean)
    .join('\n');

  const servicesSummary = normalizedItems.map(it => it.name).join(', ');

  const ownerNotificationParams: Omit<OwnerBookingNotificationParams, 'bookingId'> = {
    clientName: input.clientName,
    clientPhone: input.clientPhone,
    clientEmail: input.clientEmail,
    serviceAddress: input.serviceAddress,
    postalCode: finalPostalCode || undefined,
    preferredDate: input.preferredDate,
    preferredTimeSlot: input.preferredTimeSlot,
    excludeVehicleInfo,
    ...(excludeVehicleInfo
      ? {}
      : {
          vehicleMakeModel: input.vehicleMakeModel,
          vehicleMake: input.vehicleMake,
          vehicleModel: input.vehicleModel,
          vehicleYear: input.vehicleYear,
          vehicleCategory: input.vehicleCategory
        }),
    packageName: mainPackageDisplayName,
    itemizedLines,
    extraServicesDetails,
    servicesSummary,
    subtotal: rawSubtotal,
    minimumAdjustment,
    totalPrice: calculatedTotal,
    durationLabel: workerCount > 1 ? `${durationLabel} (${workerCount} techniciens)` : durationLabel,
    workerCount,
    notes: input.notes?.trim() || undefined,
    photoCount: Array.isArray(input.bookingPhotos) ? input.bookingPhotos.length : 0
  };

  return {
    normalizedItems,
    mainPackageDisplayName,
    extraServicesDetails,
    itemizedLines,
    rawSubtotal,
    minimumAdjustment,
    calculatedTotal,
    workerCount,
    totalJobMinutes,
    durationLabel,
    hasVehicleInCart,
    excludeVehicleInfo,
    customerNote,
    sellerNote,
    ownerNotificationParams
  };
}

/**
 * Interface for Square API Booking Payload & Responses
 */
export interface BookingRequestInput {
  clientName: string;
  clientPhone: string;
  clientEmail?: string;
  serviceAddress: string;
  postalCode?: string;
  confirmedPostalCode?: string;
  googlePostalCode?: string;
  postalCodeSource?: 'manual' | 'google';
  preferredDate: string; // YYYY-MM-DD
  preferredTimeSlot: string;
  vehicleMakeModel?: string;
  vehicleMake?: string;
  vehicleModel?: string;
  vehicleYear?: string;
  vehicleCategory?: string;
  winterMode?: boolean;
  notes?: string;
  bookingPhotos?: string[];
  cart: {
    items: Array<{
      id: string;
      category: string;
      name: { fr: string; ua: string; en: string };
      details?: string | { fr?: string; ua?: string; en?: string };
      quantity: number;
      unitPrice: number;
      totalPrice: number;
    }>;
    totalPrice: number;
    subtotal: number;
    minimumAdjustment: number;
    durationMinutes?: number;
    workerCount?: number;
    currency?: string;
    estimatedDuration?: {
      fr: string;
      ua: string;
      en: string;
    };
  };
  clientRequestId?: string;
  language?: 'fr' | 'ua' | 'en';
}

export interface SquareApiError {
  category: string;
  code: string;
  detail: string;
  field?: string;
}

export interface SquareValidationDiagnostic {
  isValid: boolean;
  missingRequiredFields: string[];
  fieldReport: {
    location_id: { valid: boolean; valueMasked?: string; error?: string };
    customer_id: { valid: boolean; valueMasked?: string; error?: string };
    start_at: { valid: boolean; value?: string; error?: string };
    appointment_segments: {
      valid: boolean;
      count: number;
      segments: Array<{
        index: number;
        service_variation_id?: string;
        service_variation_version?: number;
        team_member_id?: string;
        duration_minutes?: number;
        missingFields: string[];
      }>;
    };
  };
  action: string;
}

export class SquareBookingsService {
  private inFlightBookings: Map<string, Promise<any>> = new Map();
  private recentBookings: Map<string, { result: any; expiresAt: number }> = new Map();

  private localizeError(
    key: 'unavailable' | 'auth' | 'location' | 'slot' | 'invalidRequest' | 'subscription' | 'network',
    lang: 'fr' | 'ua' | 'en' = 'fr'
  ): string {
    const table: Record<string, { fr: string; ua: string; en: string }> = {
      unavailable: {
        fr: 'Le service de réservation en ligne est momentanément indisponible. Vous pouvez réserver via le portail officiel Square ou nous appeler au 873-657-5102.',
        ua: 'Онлайн-бронювання тимчасово недоступне. Ви можете оформити запис через офіційну сторінку Square або зателефонувати 873-657-5102.',
        en: 'Online booking is temporarily unavailable. You can book via the official Square portal or call us at 873-657-5102.'
      },
      auth: {
        fr: 'La connexion avec Square est momentanément interrompue. Veuillez réessayer, utiliser le portail officiel Square ou appeler au 873-657-5102.',
        ua: 'Звʼязок із системою Square тимчасово перервано. Спробуйте ще раз, скористайтесь офіційним порталом Square або зателефонуйте 873-657-5102.',
        en: 'Connection to Square is temporarily interrupted. Please try again, use the official Square portal, or call 873-657-5102.'
      },
      location: {
        fr: 'La succursale de service Square n’a pas pu être validée. Veuillez réessayer, utiliser le portail officiel Square ou appeler au 873-657-5102.',
        ua: 'Не вдалося підтвердити локацію сервісу Square. Спробуйте ще раз або скористайтесь офіційним порталом Square.',
        en: 'Unable to validate the Square service location. Please try again or use the official Square portal.'
      },
      slot: {
        fr: 'Ce créneau horaire n’est plus disponible. Veuillez choisir une autre heure ou une autre date.',
        ua: 'Цей час уже зайнятий або недоступний. Будь ласка, оберіть інший час чи дату.',
        en: 'This time slot is no longer available. Please select another time or date.'
      },
      invalidRequest: {
        fr: 'Certaines informations du rendez-vous sont invalides. Veuillez vérifier vos coordonnées, la date et les services choisis.',
        ua: 'Деякі дані бронювання некоректні. Перевірте контактні дані, дату та обрані послуги.',
        en: 'Some booking details could not be validated. Please review your contact details, date, and selected services.'
      },
      subscription: {
        fr: 'La création directe par API n’est pas active sur le forfait Square actuel. Utilisez le bouton ci-dessous pour finaliser votre rendez-vous sur la page officielle Square.',
        ua: 'Пряме створення запису через API не активне на поточному тарифі Square. Скористайтеся кнопкою нижче для підтвердження на офіційній сторінці Square.',
        en: 'Direct API booking requires an active Square Appointments plan. Please use the button below to confirm on the official Square page.'
      },
      network: {
        fr: 'Connexion lente ou interrompue avec le serveur de réservation. Vos choix ont été conservés — veuillez réessayer ou appeler le 873-657-5102.',
        ua: 'Повільне або перерване зʼєднання із сервером бронювання. Ваші дані збережено — спробуйте ще раз або зателефонуйте 873-657-5102.',
        en: 'Connection to the booking server was interrupted. Your selections are preserved — please try again or call 873-657-5102.'
      }
    };
    return table[key]?.[lang] || table[key].fr;
  }

  private get environment(): string {
    const env = (process.env.SQUARE_ENVIRONMENT || '').trim();
    const token = (process.env.SQUARE_ACCESS_TOKEN || '').trim();
    if (env.startsWith('sq0atb') || env.startsWith('sandbox-') || token.startsWith('sq0atb-') || token.startsWith('sandbox-')) {
      return env.toLowerCase() === 'production' ? 'production' : 'sandbox';
    }
    if (env.startsWith('EAAA') || env.startsWith('sq0atp')) {
      return 'production';
    }
    return env.toLowerCase() === 'sandbox' ? 'sandbox' : 'production';
  }

  private get baseUrl(): string {
    if (this.environment === 'sandbox') {
      return 'https://connect.squareupsandbox.com/v2';
    }
    return 'https://connect.squareup.com/v2';
  }

  private isValidAccessTokenFormat(token: string | undefined): token is string {
    if (!token) return false;
    const t = token.trim();
    if (!t || t.startsWith('sq0idp-') || t.startsWith('sq0i')) return false;
    return (
      t.startsWith('EAAA') ||
      t.startsWith('sq0atp-') ||
      t.startsWith('sq0atb-') ||
      t.startsWith('sandbox-sq0atb-')
    );
  }

  private get accessToken(): string | undefined {
    // 1. Honor explicit SQUARE_ACCESS_TOKEN from server environment first
    const directToken = process.env.SQUARE_ACCESS_TOKEN?.trim();
    if (this.isValidAccessTokenFormat(directToken)) {
      return directToken;
    }

    // 2. Fallback to SQUARE_ENVIRONMENT if accidentally populated with a valid access token
    const envVar = process.env.SQUARE_ENVIRONMENT?.trim();
    if (this.isValidAccessTokenFormat(envVar)) {
      return envVar;
    }

    // 3. Otherwise check stored buyer-level OAuth token ONLY if not expired
    const buyerRecord = squareOAuthService.getBuyerOAuthToken();
    if (buyerRecord?.accessToken && this.isValidAccessTokenFormat(buyerRecord.accessToken)) {
      if (buyerRecord.expiresAt) {
        const expMs = Date.parse(buyerRecord.expiresAt);
        if (!Number.isNaN(expMs) && expMs <= Date.now()) {
          console.warn('[Square Service] Stored buyer OAuth token has expired and was skipped.');
          return undefined;
        }
      }
      return buyerRecord.accessToken;
    }

    return undefined;
  }

  private get headers(): Record<string, string> {
    const token = this.accessToken || '';
    return {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Square-Version': '2024-12-18'
    };
  }

  /**
   * Diagnostic test for Square API Authentication (calls GET /v2/locations)
   */
  async testAuthentication() {
    const token = this.accessToken;
    const isProduction = this.environment !== 'sandbox';
    const targetUrl = isProduction 
      ? 'https://connect.squareup.com/v2/locations'
      : 'https://connect.squareupsandbox.com/v2/locations';

    const tokenExists = Boolean(token && token.length > 0);
    const tokenLength = token ? token.length : 0;
    const tokenMasked = token && token.length > 8 
      ? `${token.substring(0, 4)}...${token.substring(token.length - 4)}`
      : tokenExists ? '****' : '(none)';
    
    let tokenTypeGuess = 'No token configured';
    if (token) {
      if (token.startsWith('EAAA')) {
        tokenTypeGuess = 'Production Access Token (EAAA...)';
      } else if (token.startsWith('sq0atp-')) {
        tokenTypeGuess = 'Production Access Token (sq0atp-...)';
      } else if (token.startsWith('sq0atb-') || token.startsWith('sandbox-')) {
        tokenTypeGuess = 'Sandbox Access Token (sq0atb-...)';
      } else if (token.startsWith('sq0idp-') || token.startsWith('sq0i')) {
        tokenTypeGuess = 'Warning: This looks like a Square Application ID (sq0idp-), NOT an Access Token';
      } else {
        tokenTypeGuess = `Custom/Other token (${tokenLength} chars)`;
      }
    }

    if (!tokenExists) {
      return {
        success: false,
        status: 'Square authentication failed: SQUARE_ACCESS_TOKEN is missing',
        diagnostic: {
          tokenLoaded: false,
          environment: this.environment,
          isProduction,
          targetUrl,
          tokenMasked: '(none)',
          tokenType: tokenTypeGuess,
          authHeaderFormat: 'Authorization: Bearer <MISSING>'
        },
        errors: [{
          category: 'AUTHENTICATION_ERROR',
          code: 'UNAUTHORIZED',
          detail: 'SQUARE_ACCESS_TOKEN environment variable is not defined or is empty.'
        }]
      };
    }

    try {
      const response = await fetch(targetUrl, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Square-Version': '2024-12-18'
        },
        signal: AbortSignal.timeout(10000)
      });

      const data = await response.json();

      if (response.ok) {
        const locations = (data.locations || []).map((loc: any) => ({
          id: loc.id,
          name: loc.name,
          status: loc.status,
          currency: loc.currency,
          timezone: loc.timezone
        }));

        return {
          success: true,
          status: 'Square authentication OK',
          diagnostic: {
            tokenLoaded: true,
            tokenLength,
            tokenMasked,
            tokenType: tokenTypeGuess,
            environment: this.environment,
            isProduction,
            targetUrl,
            authHeaderFormat: `Authorization: Bearer ${tokenMasked}`,
            httpStatus: response.status,
            locationsCount: locations.length
          },
          locations
        };
      } else {
        const errors = (data.errors || []).map((err: any) => ({
          category: err.category || 'AUTHENTICATION_ERROR',
          code: err.code || 'UNAUTHORIZED',
          detail: err.detail || 'This request could not be authorized.',
          field: err.field
        }));

        return {
          success: false,
          status: 'Square authentication failed',
          diagnostic: {
            tokenLoaded: true,
            tokenLength,
            tokenMasked,
            tokenType: tokenTypeGuess,
            environment: this.environment,
            isProduction,
            targetUrl,
            authHeaderFormat: `Authorization: Bearer ${tokenMasked}`,
            httpStatus: response.status
          },
          errors: errors.length > 0 ? errors : [{
            category: 'AUTHENTICATION_ERROR',
            code: 'UNAUTHORIZED',
            detail: 'This request could not be authorized.'
          }]
        };
      }
    } catch (networkErr: any) {
      return {
        success: false,
        status: 'Square authentication failed: Network Error',
        diagnostic: {
          tokenLoaded: true,
          tokenLength,
          tokenMasked,
          environment: this.environment,
          isProduction,
          targetUrl
        },
        errors: [{
          category: 'NETWORK_ERROR',
          code: 'CONNECTION_FAILURE',
          detail: networkErr.message
        }]
      };
    }
  }

  /**
   * Validates if Square API credentials and location_id are configured and functional
   */
  async getStatus() {
    const hasToken = Boolean(this.accessToken && this.accessToken.length > 5);
    const env = this.environment;
    const rawEnvLoc = process.env.SQUARE_LOCATION_ID?.trim();
    // Target active production location LDRK1PM7Q1DCN (replacing obsolete L9N846TPWYHA6)
    const configuredLocationId = (!rawEnvLoc || rawEnvLoc === 'L9N846TPWYHA6') ? 'LDRK1PM7Q1DCN' : rawEnvLoc;

    if (!hasToken) {
      return {
        configured: false,
        environment: env,
        message: 'Square connection is not configured on this server.',
        activeLocationId: null,
        configuredLocationId,
        locations: []
      };
    }

    try {
      const response = await fetch(`${this.baseUrl}/locations`, {
        method: 'GET',
        headers: this.headers,
        signal: AbortSignal.timeout(10000)
      });

      const data = await response.json();

      if (!response.ok) {
        return {
          configured: false,
          environment: env,
          error: data.errors?.[0]?.detail || data.errors?.[0]?.code || 'Square API authentication failed',
          message: 'Square authentication failed.',
          activeLocationId: null,
          configuredLocationId,
          locations: []
        };
      }

      const locations = (data.locations || []).map((loc: any) => ({
        id: loc.id,
        name: loc.name,
        address: loc.address ? `${loc.address.address_line_1 || ''} ${loc.address.locality || ''}`.trim() : '',
        status: loc.status,
        timezone: loc.timezone || 'America/Toronto',
        currency: loc.currency || 'CAD'
      }));

      const activeLocations = locations.filter((l: any) => l.status === 'ACTIVE');
      const pool = activeLocations.length > 0 ? activeLocations : locations;
      const exactMatch = pool.find((l: any) => l.id === configuredLocationId);
      const preferredTargetMatch = pool.find((l: any) => l.id === 'LDRK1PM7Q1DCN');
      const activeLocationId = exactMatch?.id || preferredTargetMatch?.id || pool[0]?.id || configuredLocationId;

      return {
        configured: true,
        environment: env,
        activeLocationId,
        configuredLocationId,
        locationMatchesSquare: Boolean(exactMatch),
        locations,
        message: 'Square Bookings API is connected and active.'
      };
    } catch (err: any) {
      return {
        configured: false,
        environment: env,
        error: err.message,
        message: 'Network error connecting to Square API.',
        activeLocationId: null,
        configuredLocationId,
        locations: []
      };
    }
  }

  /**
   * Retrieves and validates active location ID against Square /v2/locations (preventing BAD_REQUEST: booking.location_id is invalid)
   */
  async getEffectiveLocationId(): Promise<string> {
    const envLoc = process.env.SQUARE_LOCATION_ID?.trim();
    const targetLoc = (!envLoc || envLoc === 'L9N846TPWYHA6') ? 'LDRK1PM7Q1DCN' : envLoc;

    if (!this.accessToken) {
      return targetLoc;
    }

    try {
      const response = await fetch(`${this.baseUrl}/locations`, {
        method: 'GET',
        headers: this.headers,
        signal: AbortSignal.timeout(10000)
      });
      if (response.ok) {
        const data = await response.json();
        const locs: Array<{ id: string; status?: string }> = data.locations || [];
        if (locs.length > 0) {
          const activeLocs = locs.filter(l => l.status === 'ACTIVE');
          const pool = activeLocs.length > 0 ? activeLocs : locs;

          if (pool.some(l => l.id === targetLoc)) {
            return targetLoc;
          }
          console.warn(
            `[Square Location Warning] Configured location "${targetLoc}" not found in Square active locations (${pool.map(l => l.id).join(', ')}). Falling back to valid Square location.`
          );
          const knownProd = pool.find(l => l.id === 'LDRK1PM7Q1DCN');
          return knownProd?.id || pool[0].id;
        }
      }
    } catch (err: any) {
      console.warn('[Square Location] Live verification skipped due to network error:', err.message);
    }

    return targetLoc;
  }

  /**
   * Retrieves bookable team members from Square Appointments
   */
  async getBookableTeamMembers(): Promise<Array<{ id: string; name: string; isBookable: boolean }>> {
    if (!this.accessToken) return [];

    try {
      const res = await fetch(`${this.baseUrl}/bookings/team-member-booking-profiles`, {
        headers: this.headers,
        signal: AbortSignal.timeout(10000)
      });
      if (!res.ok) return [];

      const data = await res.json();
      const profiles = data.team_member_booking_profiles || [];
      return profiles.map((p: any) => ({
        id: p.team_member_id,
        name: p.display_name || 'Équipe MaxExpert360',
        isBookable: p.is_bookable !== false
      }));
    } catch {
      return [];
    }
  }

  /**
   * Retrieves live booking service variations from Square Catalog
   */
  async getLiveCatalogVariations(): Promise<LiveSquareVariation[]> {
    if (!this.accessToken) return [];

    try {
      const res = await fetch(`${this.baseUrl}/catalog/list?types=ITEM,ITEM_VARIATION`, {
        headers: this.headers,
        signal: AbortSignal.timeout(10000)
      });
      if (!res.ok) return [];

      const data = await res.json();
      const objects = data.objects || [];
      
      // Build lookup of parent items
      const itemMap = new Map<string, string>();
      for (const obj of objects) {
        if (obj.type === 'ITEM' && obj.item_data) {
          itemMap.set(obj.id, obj.item_data.name || '');
        }
      }

      const variations: LiveSquareVariation[] = [];

      for (const obj of objects) {
        if (obj.type === 'ITEM_VARIATION' && obj.item_variation_data) {
          const varData = obj.item_variation_data;
          const parentItemName = itemMap.get(varData.item_id) || '';
          variations.push({
            id: obj.id,
            name: varData.name || '',
            itemName: parentItemName,
            version: Number(obj.version) || 1,
            durationMinutes: varData.service_duration ? Math.round(Number(varData.service_duration) / 60000) : 90,
            priceCents: varData.price_money?.amount ? Number(varData.price_money.amount) : undefined,
            teamMemberIds: Array.isArray(varData.team_member_ids) ? varData.team_member_ids : []
          });
        }
      }
      return variations;
    } catch {
      return [];
    }
  }

  /**
   * Checks availability for a specific date and service variations on Square
   */
  async checkAvailability(params: {
    date: string; // YYYY-MM-DD
    locationId: string;
    serviceVariationIds: string[];
    durationMinutes?: number;
    lang?: 'fr' | 'ua' | 'en';
  }) {
    const lang = params.lang || 'fr';
    if (!this.accessToken) {
      const err: any = new Error(this.localizeError('unavailable', lang));
      err.status = 503;
      err.code = 'SQUARE_NOT_CONFIGURED';
      err.isLocalized = true;
      throw err;
    }

    const { date, locationId, serviceVariationIds } = params;

    // Build ISO range covering the requested day in Eastern Time (America/Toronto EDT/EST)
    const offset = getEasternTimeOffset(date);
    const startAt = `${date}T07:00:00${offset}`;
    const endAt = `${date}T20:30:00${offset}`;

    let effectiveVariationIds = (serviceVariationIds || []).filter(
      (id) => typeof id === 'string' && id.trim().length > 0 && !id.startsWith('VAR_')
    );
    if (effectiveVariationIds.length === 0) {
      const liveVars = await this.getLiveCatalogVariations();
      if (liveVars.length > 0) {
        const shortestFirst = [...liveVars].sort(
          (a, b) => (a.durationMinutes || 999) - (b.durationMinutes || 999)
        );
        effectiveVariationIds = [shortestFirst[0].id];
      }
    }

    const segmentFilters = effectiveVariationIds.map(varId => ({
      service_variation_id: varId
    }));

    try {
      const response = await fetch(`${this.baseUrl}/bookings/availability/search`, {
        method: 'POST',
        headers: this.headers,
        signal: AbortSignal.timeout(12000),
        body: JSON.stringify({
          query: {
            filter: {
              start_at_range: {
                start_at: startAt,
                end_at: endAt
              },
              location_id: locationId,
              segment_filters: segmentFilters.length > 0 ? segmentFilters : undefined
            }
          }
        })
      });

      const data = await response.json();

      if (!response.ok) {
        // Fallback to general location availability if segment variation is not bookable or not found
        if (response.status === 400 || response.status === 404) {
          const fallbackRes = await fetch(`${this.baseUrl}/bookings/availability/search`, {
            method: 'POST',
            headers: this.headers,
            signal: AbortSignal.timeout(12000),
            body: JSON.stringify({
              query: {
                filter: {
                  start_at_range: {
                    start_at: startAt,
                    end_at: endAt
                  },
                  location_id: locationId
                }
              }
            })
          });
          const fallbackData = await fallbackRes.json().catch(() => ({}));
          if (fallbackRes.ok) {
            const rawFallback = fallbackData.availabilities || [];
            const filteredFallback = rawFallback
              .map((item: any) => ({
                item,
                value: item?.start_at ? formatSquareSlotToQuebecTime(item.start_at).value : ''
              }))
              .filter(({ value }: any) => Boolean(value) && validateBookingSchedule(date, value).isValid);

            const durationFilteredFallback =
              typeof params.durationMinutes === 'number' && params.durationMinutes > 0
                ? filterSlotsForDuration(filteredFallback, date, params.durationMinutes)
                : filteredFallback;

            return {
              availabilities: durationFilteredFallback.map((entry: any) => entry.item),
              count: durationFilteredFallback.length,
              date
            };
          }
        }

        const firstErr = data.errors?.[0];
        console.error('[Square Availability Error]:', firstErr?.code, firstErr?.detail);
        const mapped = response.status === 401 || response.status === 403
          ? this.localizeError('auth', lang)
          : firstErr?.field?.includes('location_id')
          ? this.localizeError('location', lang)
          : this.localizeError('unavailable', lang);
        const err: any = new Error(mapped);
        err.status = response.status;
        err.isLocalized = true;
        throw err;
      }

      const rawAvailabilities = data.availabilities || [];
      const scheduleValidAvailabilities = rawAvailabilities
        .map((item: any) => ({
          item,
          value: item?.start_at ? formatSquareSlotToQuebecTime(item.start_at).value : ''
        }))
        .filter(({ value }: any) => Boolean(value) && validateBookingSchedule(date, value).isValid);

      const durationFilteredAvailabilities =
        typeof params.durationMinutes === 'number' && params.durationMinutes > 0
          ? filterSlotsForDuration(scheduleValidAvailabilities, date, params.durationMinutes)
          : scheduleValidAvailabilities;

      return {
        availabilities: durationFilteredAvailabilities.map((entry: any) => entry.item),
        count: durationFilteredAvailabilities.length,
        date
      };
    } catch (err: any) {
      if (err.status && err.isLocalized) throw err;
      const netErr: any = new Error(this.localizeError('network', lang));
      netErr.status = 503;
      netErr.isLocalized = true;
      throw netErr;
    }
  }

  /**
   * Searches for existing customer or creates a new customer profile in Square
   */
  async findOrCreateCustomer(input: {
    name: string;
    phone: string;
    email?: string;
    address: string;
    postalCode?: string;
    note?: string;
    lang?: 'fr' | 'ua' | 'en';
  }): Promise<{ customerId: string; isNew: boolean }> {
    const lang = input.lang || 'fr';
    if (!this.accessToken) {
      const err: any = new Error(this.localizeError('unavailable', lang));
      err.status = 503;
      err.isLocalized = true;
      throw err;
    }

    const { name, phone, email, address, postalCode, note } = input;
    const digits = (phone || '').replace(/\D/g, '');

    let formattedPhone = (phone || '').replace(/[^0-9+]/g, '');
    if (!formattedPhone.startsWith('+')) {
      if (digits.length === 10) {
        formattedPhone = `+1${digits}`;
      } else if (digits.length === 11 && digits.startsWith('1')) {
        formattedPhone = `+${digits}`;
      }
    }

    const parts = (name || '').trim().split(/\s+/);
    const givenName = parts[0] || 'Client';
    const familyName = parts.slice(1).join(' ') || '';

    // 1. Search existing customer by phone
    try {
      const searchRes = await fetch(`${this.baseUrl}/customers/search`, {
        method: 'POST',
        headers: this.headers,
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          query: {
            filter: {
              phone_number: {
                exact: formattedPhone
              }
            }
          }
        })
      });

      if (searchRes.ok) {
        const searchData = await searchRes.json();
        if (searchData.customers && searchData.customers.length > 0) {
          const existing = searchData.customers[0];
          return { customerId: existing.id, isNew: false };
        }
      }
    } catch {
      // Continue to creation
    }

    // Extract locality from formatted address when possible rather than hardcoding
    const addressParts = (address || '').split(',').map(p => p.trim()).filter(Boolean);
    const inferredLocality = addressParts.length >= 2 ? addressParts[1].replace(/\bQC\b/i, '').trim() || 'Drummondville' : 'Drummondville';
    const validEmail = email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? email.trim() : undefined;
    const customerIdempotencyKey = crypto
      .createHash('sha256')
      .update(`cust:${formattedPhone}:${givenName.toLowerCase()}`)
      .digest('hex')
      .slice(0, 36);

    // 2. Create new customer in Square
    let createRes: globalThis.Response;
    try {
      createRes = await fetch(`${this.baseUrl}/customers`, {
        method: 'POST',
        headers: this.headers,
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          idempotency_key: customerIdempotencyKey,
          given_name: givenName,
          family_name: familyName,
          phone_number: formattedPhone,
          email_address: validEmail,
          address: {
            address_line_1: address,
            locality: inferredLocality,
            administrative_district_level_1: 'QC',
            postal_code: postalCode || undefined,
            country: 'CA'
          },
          note: `MaxExpert360 Mobile Client - ${address} ${postalCode ? `(${postalCode})` : ''} ${note ? `\nNotes: ${note}` : ''}`
        })
      });
    } catch {
      const err: any = new Error(this.localizeError('network', lang));
      err.status = 503;
      err.isLocalized = true;
      throw err;
    }

    const createData = await createRes.json().catch(() => ({}));

    if (!createRes.ok) {
      const safeErrors = (createData.errors || []).map((e: any) => ({
        category: e.category || 'INVALID_REQUEST_ERROR',
        code: e.code || 'CUSTOMER_CREATION_FAILED',
        detail: e.detail || 'Failed to create customer in Square',
        field: e.field
      }));
      console.error('[Square Diagnostic] Customer Creation Error:', JSON.stringify(safeErrors, null, 2));
      const err: any = new Error(
        createRes.status === 401 || createRes.status === 403
          ? this.localizeError('auth', lang)
          : this.localizeError('invalidRequest', lang)
      );
      err.status = createRes.status;
      err.isLocalized = true;
      err.squareErrors = safeErrors;
      throw err;
    }

    return { customerId: createData.customer.id, isNew: true };
  }

  /**
   * Rigorous Pre-Flight Validator for Square CreateBooking Payload
   * Checks all required Square fields before sending to prevent API errors.
   */
  validateBookingPayloadBeforeSquare(payload: any): {
    isValid: boolean;
    errors: SquareApiError[];
    diagnostic: SquareValidationDiagnostic;
  } {
    const errors: SquareApiError[] = [];
    const missingFields: string[] = [];

    const booking = payload?.booking || {};

    // 1. location_id
    const hasLocation = Boolean(
      booking.location_id && typeof booking.location_id === 'string' && booking.location_id.trim().length > 0
    );
    if (!hasLocation) {
      missingFields.push('booking.location_id');
      errors.push({
        category: 'INVALID_REQUEST_ERROR',
        code: 'VALUE_EMPTY',
        detail: 'Field must not be blank: booking.location_id. A valid Square Location ID is required.',
        field: 'booking.location_id'
      });
    }

    // 2. customer_id
    const hasCustomer = Boolean(
      booking.customer_id && typeof booking.customer_id === 'string' && booking.customer_id.trim().length > 0
    );
    if (!hasCustomer) {
      missingFields.push('booking.customer_id');
      errors.push({
        category: 'INVALID_REQUEST_ERROR',
        code: 'VALUE_EMPTY',
        detail: 'Field must not be blank: booking.customer_id. A valid Square Customer ID must be created or associated.',
        field: 'booking.customer_id'
      });
    }

    // 3. start_at
    const hasStartAt = Boolean(
      booking.start_at && typeof booking.start_at === 'string' && booking.start_at.trim().length > 0
    );
    const isValidIso = hasStartAt && !isNaN(Date.parse(booking.start_at));
    if (!hasStartAt || !isValidIso) {
      missingFields.push('booking.start_at');
      errors.push({
        category: 'INVALID_REQUEST_ERROR',
        code: 'VALUE_EMPTY',
        detail: 'Field must not be blank: booking.start_at. A valid RFC 3339 start timestamp is required.',
        field: 'booking.start_at'
      });
    }

    // 4. appointment_segments
    const segments = Array.isArray(booking.appointment_segments) ? booking.appointment_segments : [];
    if (segments.length === 0) {
      missingFields.push('booking.appointment_segments');
      errors.push({
        category: 'INVALID_REQUEST_ERROR',
        code: 'VALUE_EMPTY',
        detail: 'Field must not be blank: booking.appointment_segments. At least one appointment segment is required.',
        field: 'booking.appointment_segments'
      });
    }

    const segmentDiagnostics: any[] = [];

    segments.forEach((seg: any, idx: number) => {
      const segMissing: string[] = [];

      // service_variation_id
      if (!seg.service_variation_id || typeof seg.service_variation_id !== 'string' || !seg.service_variation_id.trim()) {
        segMissing.push('service_variation_id');
        missingFields.push(`booking.appointment_segments[${idx}].service_variation_id`);
        errors.push({
          category: 'INVALID_REQUEST_ERROR',
          code: 'VALUE_EMPTY',
          detail: `Field must not be blank: booking.appointment_segments[${idx}].service_variation_id. Square requires a valid Catalog Item Variation ID.`,
          field: `booking.appointment_segments[${idx}].service_variation_id`
        });
      }

      // service_variation_version
      if (
        seg.service_variation_version === undefined ||
        seg.service_variation_version === null ||
        typeof seg.service_variation_version !== 'number' ||
        seg.service_variation_version <= 0
      ) {
        segMissing.push('service_variation_version');
        missingFields.push(`booking.appointment_segments[${idx}].service_variation_version`);
        errors.push({
          category: 'INVALID_REQUEST_ERROR',
          code: 'VALUE_EMPTY',
          detail: `Field must not be blank: booking.appointment_segments[${idx}].service_variation_version. Square requires the Catalog Item Variation version number.`,
          field: `booking.appointment_segments[${idx}].service_variation_version`
        });
      }

      // team_member_id
      if (!seg.team_member_id || typeof seg.team_member_id !== 'string' || !seg.team_member_id.trim()) {
        segMissing.push('team_member_id');
        missingFields.push(`booking.appointment_segments[${idx}].team_member_id`);
        errors.push({
          category: 'INVALID_REQUEST_ERROR',
          code: 'VALUE_EMPTY',
          detail: `Field must not be blank: booking.appointment_segments[${idx}].team_member_id. A bookable Team Member ID must be assigned.`,
          field: `booking.appointment_segments[${idx}].team_member_id`
        });
      }

      // duration_minutes
      if (
        seg.duration_minutes === undefined ||
        seg.duration_minutes === null ||
        typeof seg.duration_minutes !== 'number' ||
        seg.duration_minutes <= 0
      ) {
        segMissing.push('duration_minutes');
        missingFields.push(`booking.appointment_segments[${idx}].duration_minutes`);
        errors.push({
          category: 'INVALID_REQUEST_ERROR',
          code: 'VALUE_EMPTY',
          detail: `Field must not be blank: booking.appointment_segments[${idx}].duration_minutes. Service duration in minutes is required.`,
          field: `booking.appointment_segments[${idx}].duration_minutes`
        });
      }

      segmentDiagnostics.push({
        index: idx,
        service_variation_id: seg.service_variation_id || undefined,
        service_variation_version: seg.service_variation_version || undefined,
        team_member_id: seg.team_member_id || undefined,
        duration_minutes: seg.duration_minutes || undefined,
        missingFields: segMissing
      });
    });

    const isValid = errors.length === 0;

    return {
      isValid,
      errors,
      diagnostic: {
        isValid,
        missingRequiredFields: missingFields,
        fieldReport: {
          location_id: {
            valid: hasLocation,
            valueMasked: hasLocation ? `${booking.location_id.substring(0, 4)}***` : undefined,
            error: !hasLocation ? 'Location ID is blank or missing.' : undefined
          },
          customer_id: {
            valid: hasCustomer,
            valueMasked: hasCustomer ? `${booking.customer_id.substring(0, 4)}***` : undefined,
            error: !hasCustomer ? 'Customer ID is blank or missing.' : undefined
          },
          start_at: {
            valid: Boolean(hasStartAt && isValidIso),
            value: booking.start_at,
            error: !hasStartAt || !isValidIso ? 'Start timestamp is blank or invalid RFC 3339 format.' : undefined
          },
          appointment_segments: {
            valid: segments.length > 0 && segmentDiagnostics.every(s => s.missingFields.length === 0),
            count: segments.length,
            segments: segmentDiagnostics
          }
        },
        action: isValid
          ? 'Passed pre-flight validation. Forwarding to Square Bookings API.'
          : 'Failed pre-flight validation. Request blocked before sending to Square API.'
      }
    };
  }

  /**
   * Creates an official booking in Square Appointments with deduplication, validation, and localized errors
   */
  async createSquareBooking(input: BookingRequestInput) {
    const lang = input.language || 'fr';

    if (!this.accessToken) {
      const err: any = new Error(this.localizeError('unavailable', lang));
      err.status = 503;
      err.code = 'SQUARE_NOT_CONFIGURED';
      err.isLocalized = true;
      throw err;
    }

    // Deduplication key based on client request ID OR normalized phone + date + time slot + item list
    const normDigits = String(input.clientPhone || '').replace(/\D/g, '');
    const itemsSig = (input.cart?.items || []).map((i: any) => `${i.id}:${i.quantity}`).sort().join(',');
    const dedupSeed = input.clientRequestId?.trim()
      ? `req:${input.clientRequestId.trim()}`
      : `slot:${normDigits}:${input.preferredDate}:${input.preferredTimeSlot}:${itemsSig}`;
    const dedupHash = crypto.createHash('sha256').update(dedupSeed).digest('hex').slice(0, 36);

    // Return cached confirmation if identical booking was just submitted (prevents double-click / mobile retry duplicates)
    const cached = this.recentBookings.get(dedupHash);
    if (cached && cached.expiresAt > Date.now()) {
      console.log(`[SquareBooking] Duplicate request prevented (cached result returned for ${dedupHash})`);
      return cached.result;
    }

    // Coalesce concurrent identical in-flight booking requests
    const inFlight = this.inFlightBookings.get(dedupHash);
    if (inFlight) {
      console.log(`[SquareBooking] Concurrent duplicate request coalesced for ${dedupHash}`);
      return inFlight;
    }

    const executePromise = this.executeCreateSquareBooking(input, dedupHash);
    this.inFlightBookings.set(dedupHash, executePromise);
    try {
      const res = await executePromise;
      this.recentBookings.set(dedupHash, { result: res, expiresAt: Date.now() + 5 * 60 * 1000 });
      return res;
    } finally {
      this.inFlightBookings.delete(dedupHash);
    }
  }

  private async executeCreateSquareBooking(input: BookingRequestInput, deterministicIdempotencyKey: string) {
    const lang = input.language || 'fr';

    // Pre-flight Schedule Availability Validation (America/Toronto timezone)
    const effectiveTimeSlot = String(input.preferredTimeSlot || '').trim();
    const scheduleCheck = validateBookingSchedule(input.preferredDate, effectiveTimeSlot);
    if (!scheduleCheck.isValid || !scheduleCheck.startAtIso) {
      const msg = scheduleCheck.error?.[lang] || scheduleCheck.error?.fr || this.localizeError('slot', lang);
      const err: any = new Error(msg);
      err.status = 400;
      err.isValidationError = true;
      err.isLocalized = true;
      err.squareErrors = [{
        category: 'SCHEDULE_AVAILABILITY_ERROR',
        code: 'TIME_SLOT_UNAVAILABLE',
        detail: msg,
        field: 'preferredTimeSlot'
      }];
      throw err;
    }

    // 1. Resolve & verify active Location ID
    const locationId = await this.getEffectiveLocationId();

    const finalPostalCode = input.confirmedPostalCode || input.postalCode || '';

    // 2. Resolve Customer ID
    const customer = await this.findOrCreateCustomer({
      name: input.clientName,
      phone: input.clientPhone,
      email: input.clientEmail,
      address: input.serviceAddress,
      postalCode: finalPostalCode,
      note: input.notes,
      lang
    });

    // 3. Resolve Bookable Team Members & Live Catalog Variations from Square
    const [teamMembers, liveCatalog] = await Promise.all([
      this.getBookableTeamMembers(),
      this.getLiveCatalogVariations()
    ]);

    const primaryTeamMemberId = teamMembers.find(t => t.isBookable)?.id || teamMembers[0]?.id || 'TMFJ6AiDibVJenrB';

    // 4. Compute validated totals, internal-admin worker duration, Square notes & owner summary
    const artifacts = buildSquareBookingArtifacts(input);
    const {
      normalizedItems,
      totalJobMinutes,
      calculatedTotal,
      customerNote,
      sellerNote,
      ownerNotificationParams
    } = artifacts;

    // Reject bookings whose duration exceeds the selected day's working window (require custom coordination instead of creating an invalid booking)
    const durationFit = doesDurationFitInSlot(input.preferredDate, effectiveTimeSlot, totalJobMinutes);
    if (!durationFit.fits) {
      const customCoordMsg =
        lang === 'en'
          ? 'This order duration exceeds the available working hours for the selected date/slot. Please choose another date or call 873-657-5102 for custom scheduling.'
          : lang === 'ua'
          ? 'Тривалість цього замовлення перевищує доступний робочий час обраної дати або слота. Оберіть інший день або зателефонуйте 873-657-5102 для індивідуального узгодження.'
          : 'La durée de cette commande dépasse les heures disponibles pour la date ou le créneau choisi. Veuillez sélectionner une autre date ou appeler le 873-657-5102 pour une planification sur mesure.';
      const err: any = new Error(customCoordMsg);
      err.status = 400;
      err.isValidationError = true;
      err.isLocalized = true;
      err.requiresCustomCoordination = true;
      throw err;
    }

    const segments: Array<{
      duration_minutes: number;
      service_variation_id: string;
      service_variation_version: number;
      team_member_id: string;
    }> = [];

    const primaryNorm = normalizedItems.find(it => !it.isExtra) || normalizedItems[0];
    if (primaryNorm) {
      const pCat = primaryNorm.category || (artifacts.excludeVehicleInfo ? 'furniture' : input.vehicleCategory || 'auto');
      const resolvedPrimary = resolveServiceVariation(primaryNorm.id, pCat, liveCatalog, primaryTeamMemberId);

      segments.push({
        duration_minutes: totalJobMinutes,
        service_variation_id: resolvedPrimary.serviceVariationId,
        service_variation_version: resolvedPrimary.serviceVariationVersion || 1,
        team_member_id: resolvedPrimary.teamMemberId || primaryTeamMemberId
      });
    }

    if (segments.length === 0) {
      const shortestCatalogVar = [...liveCatalog].sort(
        (a, b) => (a.durationMinutes || 999) - (b.durationMinutes || 999)
      )[0];
      if (shortestCatalogVar) {
        segments.push({
          duration_minutes: totalJobMinutes || 60,
          service_variation_id: shortestCatalogVar.id,
          service_variation_version: shortestCatalogVar.version || 1,
          team_member_id: shortestCatalogVar.teamMemberIds?.[0] || primaryTeamMemberId
        });
      }
    }

    // 5. Start time in Eastern Time (America/Toronto)
    const startAt = scheduleCheck.startAtIso;

    // 6. Deterministic idempotency_key prevents duplicate bookings on retry
    const bookingPayload = {
      idempotency_key: deterministicIdempotencyKey,
      booking: {
        location_id: locationId,
        customer_id: customer.customerId,
        start_at: startAt,
        appointment_segments: segments,
        customer_note: customerNote,
        seller_note: sellerNote
      }
    };

    // 7. Pre-flight Validation
    const validation = this.validateBookingPayloadBeforeSquare(bookingPayload);
    if (!validation.isValid) {
      console.error('[Square Pre-Flight Validation FAILED]:', JSON.stringify({
        errors: validation.errors,
        diagnostic: validation.diagnostic
      }, null, 2));

      const errorObj: any = new Error(this.localizeError('invalidRequest', lang));
      errorObj.status = 400;
      errorObj.squareErrors = validation.errors;
      errorObj.isValidationError = true;
      errorObj.isLocalized = true;
      throw errorObj;
    }

    // 8. Send validated request to Square API (POST /v2/bookings)
    let bookingRes: globalThis.Response;
    let bookingData: any;
    try {
      bookingRes = await fetch(`${this.baseUrl}/bookings`, {
        method: 'POST',
        headers: this.headers,
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify(bookingPayload)
      });
      bookingData = await bookingRes.json().catch(() => ({}));
    } catch (netErr: any) {
      console.error('[Square API Network Error]:', netErr.message);
      const err: any = new Error(this.localizeError('network', lang));
      err.status = 503;
      err.isLocalized = true;
      throw err;
    }

    if (!bookingRes.ok) {
      console.error('[Square API CreateBooking Error]:', JSON.stringify(bookingData, null, 2));
      const firstErr = bookingData.errors?.[0];
      const errorDetail = String(firstErr?.detail || firstErr?.code || `HTTP ${bookingRes.status}`);

      // Save customer booking intent in local database so the request is never lost
      try {
        const itemNames = normalizedItems.map(it => it.name);
        customerDb.recordBooking(input.clientPhone, {
          bookingId: `pending_${Date.now()}`,
          date: input.preferredDate,
          servicesSummary: itemNames.join(', '),
          totalPrice: calculatedTotal,
          squareCustomerId: customer.customerId,
          photos: input.bookingPhotos
        });
      } catch (dbErr) {
        console.warn('[CustomerDb] Could not record pending request:', dbErr);
      }

      let friendlyMessage = this.localizeError('invalidRequest', lang);
      if (bookingRes.status === 401) {
        friendlyMessage = this.localizeError('auth', lang);
      } else if (bookingRes.status === 403 || errorDetail.toLowerCase().includes('subscription')) {
        friendlyMessage = this.localizeError('subscription', lang);
      } else if (firstErr?.field?.includes('location_id') || errorDetail.toLowerCase().includes('location_id')) {
        friendlyMessage = this.localizeError('location', lang);
      } else if (firstErr?.field?.includes('start_at') || errorDetail.toLowerCase().includes('unavailable') || errorDetail.toLowerCase().includes('conflict')) {
        friendlyMessage = this.localizeError('slot', lang);
      }

      const errorObj: any = new Error(friendlyMessage);
      errorObj.status = bookingRes.status >= 400 && bookingRes.status < 600 ? bookingRes.status : 400;
      errorObj.code = firstErr?.code || 'SQUARE_BOOKING_ERROR';
      errorObj.isLocalized = true;
      errorObj.canFallbackToSquarePortal = true;
      throw errorObj;
    }

    const createdBooking = bookingData.booking;
    console.log(`[Square Booking SUCCESS] ID: ${createdBooking.id} (Status: ${createdBooking.status})`);

    // Record booking in local customer database
    try {
      const itemNames = normalizedItems.map(it => it.name);
      customerDb.recordBooking(input.clientPhone, {
        bookingId: createdBooking.id,
        date: input.preferredDate,
        servicesSummary: itemNames.join(', '),
        totalPrice: calculatedTotal,
        squareCustomerId: createdBooking.customer_id,
        photos: input.bookingPhotos
      });
    } catch (dbErr) {
      console.warn('[CustomerDb] Failed to record booking in DB:', dbErr);
    }

    // Trigger owner SMS notification strictly AFTER Square confirms the booking
    try {
      await ownerNotificationService.notifyOwnerOfNewBooking({
        bookingId: createdBooking.id,
        ...ownerNotificationParams
      });
    } catch (notifErr: any) {
      console.warn('[OwnerNotification] Failed to send owner alert:', notifErr.message);
    }

    return {
      success: true,
      bookingId: createdBooking.id,
      status: createdBooking.status,
      version: createdBooking.version,
      startAt: createdBooking.start_at,
      locationId: createdBooking.location_id,
      customerId: createdBooking.customer_id,
      createdAt: createdBooking.created_at,
      totalPrice: calculatedTotal,
      booking: createdBooking,
      message: lang === 'ua'
        ? 'Запис успішно створено в Square Appointments!'
        : lang === 'en'
        ? 'Booking successfully created in Square Appointments!'
        : 'Rendez-vous créé avec succès sur Square Appointments !'
    };
  }
}

export const squareBookingsService = new SquareBookingsService();
