/**
 * Unified Calculation Engine for MAX EXPERT 360 MOBILE
 * Single source of truth for prices, durations, extras, and discounts.
 * Used by CostCalculator, DifficultStainsSection, BookingCart, BookingModal, and Square API.
 */

import { Language, VehicleCategory, ExtraDetailingService } from '../types';
import { DETAILING_PACKAGES, EXTRA_SERVICES } from '../data/dynastieData';
import { formatSingleDuration } from './durationFormatter';

export const INTERNAL_HOURLY_RATE_CAD = 50;

export interface DynamicDurationResult {
  workerCount: number;
  estimatedHours: number;
  estimatedMinutes: number;
  estimatedDurationMinutes: number;
  formatted: {
    fr: string;
    ua: string;
    en: string;
  };
}

/**
 * Dynamic work duration formula using internal 50 CAD / man-hour rate:
 *   estimatedHours = totalServicePrice / 50
 *   estimatedMinutes = Math.round(estimatedHours * 60)
 *   estimatedDuration = Math.round(estimatedMinutes / workerCount)
 * Does NOT alter any customer service prices.
 */
export function calculateDynamicDuration(
  totalServicePriceCad: number,
  workerCount: number = 1
): DynamicDurationResult {
  const safePrice =
    typeof totalServicePriceCad === 'number' && Number.isFinite(totalServicePriceCad) && totalServicePriceCad > 0
      ? totalServicePriceCad
      : 0;
  const safeWorkers =
    typeof workerCount === 'number' && Number.isFinite(workerCount) && workerCount >= 1
      ? Math.floor(workerCount)
      : 1;

  const estimatedHours = safePrice / INTERNAL_HOURLY_RATE_CAD;
  const estimatedMinutes = Math.round(estimatedHours * 60);
  const estimatedDurationMinutes = Math.round(estimatedMinutes / safeWorkers);

  return {
    workerCount: safeWorkers,
    estimatedHours,
    estimatedMinutes,
    estimatedDurationMinutes,
    formatted: {
      fr: formatSingleDuration(estimatedDurationMinutes, 'fr'),
      ua: formatSingleDuration(estimatedDurationMinutes, 'ua'),
      en: formatSingleDuration(estimatedDurationMinutes, 'en')
    }
  };
}

export interface UnifiedCalculationResult {
  basePrice: number;
  extrasSum: number;
  discountAmount: number;
  totalPrice: number;
  workerCount: number;
  uniqueExtrasList: Array<ExtraDetailingService & { quantity: number; itemTotalPrice: number; itemTotalMinutes: number }>;
  durationMinutesRange: {
    min: number;
    max: number;
  };
  totalMinutesAverage: number;
  durationFormatted: {
    fr: string;
    ua: string;
    en: string;
  };
}

export function calculateUnifiedBookingTotal(params: {
  vehicleCategory?: VehicleCategory | string;
  packageId?: string;
  selectedExtras?: string[];
  extraQuantities?: Record<string, number>;
  discountAmount?: number;
  customBasePrice?: number;
  customDurationMinutes?: { min: number; max: number };
  workerCount?: number;
}): UnifiedCalculationResult {
  const {
    vehicleCategory = 'suv',
    packageId = 'complet',
    selectedExtras = [],
    extraQuantities = {},
    discountAmount = 0,
    customBasePrice,
    workerCount = 1
  } = params;

  // 1. Determine base package price
  let basePrice = 0;

  if (typeof customBasePrice === 'number') {
    basePrice = customBasePrice;
  } else {
    const pkg = DETAILING_PACKAGES.find(p => p.id === packageId) || DETAILING_PACKAGES[1];
    const catKey: 'auto' | 'suv' | 'truck_van' =
      (vehicleCategory === 'suv' || vehicleCategory === 'truck_van') ? vehicleCategory : 'auto';
    basePrice = pkg.prices[catKey] ?? pkg.prices.auto;
  }

  // 2. Strict Deduplication of extra service IDs (duration comes dynamically from price)
  const uniqueIds = Array.from(new Set(selectedExtras.filter(Boolean)));
  let extrasSum = 0;

  const uniqueExtrasList: Array<ExtraDetailingService & { quantity: number; itemTotalPrice: number; itemTotalMinutes: number }> = [];

  for (const extraId of uniqueIds) {
    const extra = EXTRA_SERVICES.find(e => e.id === extraId);
    if (!extra) continue;

    const qty = Math.max(1, Number(extraQuantities[extra.id]) || 1);
    const itemTotalPrice = Math.round(extra.price * qty * 100) / 100;
    const itemDynamic = calculateDynamicDuration(itemTotalPrice, workerCount);

    extrasSum += itemTotalPrice;

    uniqueExtrasList.push({
      ...extra,
      quantity: qty,
      itemTotalPrice,
      itemTotalMinutes: itemDynamic.estimatedDurationMinutes
    });
  }

  // 3. Final Total Calculation: totalPrice = basePackagePrice + sum(extras) - discounts
  const cleanDiscount = Math.max(0, Number(discountAmount) || 0);
  const servicePriceBeforeDiscount = Math.max(0, Math.round((basePrice + extrasSum) * 100) / 100);
  const totalPrice = Math.max(0, Math.round((servicePriceBeforeDiscount - cleanDiscount) * 100) / 100);

  // 4. Dynamic Duration Calculation in Minutes using $50 CAD / man-hour (no double-counting extras)
  const dynamicDuration = calculateDynamicDuration(servicePriceBeforeDiscount, workerCount);
  const durationMinutes = dynamicDuration.estimatedDurationMinutes;

  return {
    basePrice,
    extrasSum: Math.round(extrasSum * 100) / 100,
    discountAmount: cleanDiscount,
    totalPrice,
    workerCount: dynamicDuration.workerCount,
    uniqueExtrasList,
    durationMinutesRange: {
      min: durationMinutes,
      max: durationMinutes
    },
    totalMinutesAverage: durationMinutes,
    durationFormatted: dynamicDuration.formatted
  };
}

/**
 * Quick helper to format currency compactly for mobile
 * e.g., 209 $, 394 $ CAD
 */
export function formatCompactCad(amount: number, withCadSuffix = true): string {
  const clean = amount % 1 === 0 ? amount.toFixed(0) : amount.toFixed(2);
  return withCadSuffix ? `${clean} $ CAD` : `${clean} $`;
}
