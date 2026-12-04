export type CarpetMeasurementUnit = 'in' | 'ft' | 'cm' | 'm';
export type CarpetInputMode = 'manual' | 'dimensions';

export interface CarpetRoomEntry {
  id: string;
  name?: string;
  lengthInput: string;
  widthInput: string;
}

export interface ParsedMeasurementResult {
  isEmpty: boolean;
  isValid: boolean;
  value: number;
  errorCode: 'negative' | 'invalid' | null;
}

export interface CarpetRoomCalculated extends CarpetRoomEntry {
  lengthParsed: ParsedMeasurementResult;
  widthParsed: ParsedMeasurementResult;
  areaSqFt: number;
  costCad: number;
  hasValidationError: boolean;
}

export const CARPET_PRICE_PER_SQ_FT = 0.30;
export const STAIR_PRICE_PER_STEP = 6.00;
export const CARPET_MIN_MOBILE_CAD = 80;

// Exact conversion factors to meters for lossless unit switching
const UNIT_TO_METERS: Record<CarpetMeasurementUnit, number> = {
  in: 0.0254,
  ft: 0.3048,
  cm: 0.01,
  m: 1
};

export const UNIT_LABELS: Record<
  CarpetMeasurementUnit,
  { short: string; fr: string; ua: string; en: string }
> = {
  in: { short: 'po', fr: 'Pouces (po)', ua: 'Дюйми (po)', en: 'Inches (in)' },
  ft: { short: 'pi', fr: 'Pieds (pi)', ua: 'Фути (pi)', en: 'Feet (ft)' },
  cm: { short: 'cm', fr: 'Centimètres (cm)', ua: 'Сантиметри (cm)', en: 'Centimeters (cm)' },
  m: { short: 'm', fr: 'Mètres (m)', ua: 'Метри (m)', en: 'Meters (m)' }
};

/**
 * Parses positive decimal numbers supporting both comma (,) and dot (.) separators.
 * Empty input is allowed while typing and resolves to value 0 without errors.
 * Rejects negative values and malformed strings.
 */
export function parseMeasurementInput(raw: string | number | null | undefined): ParsedMeasurementResult {
  if (raw === null || raw === undefined) {
    return { isEmpty: true, isValid: true, value: 0, errorCode: null };
  }

  const trimmed = String(raw).trim();
  if (trimmed === '') {
    return { isEmpty: true, isValid: true, value: 0, errorCode: null };
  }

  const normalized = trimmed.replace(/\s+/g, '').replace(/,/g, '.');

  if (normalized.startsWith('-')) {
    return { isEmpty: false, isValid: false, value: 0, errorCode: 'negative' };
  }

  // Strictly match valid non-negative decimal numbers (e.g., 200, 187.5, 0.75, .5)
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) {
    return { isEmpty: false, isValid: false, value: 0, errorCode: 'invalid' };
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) {
    return { isEmpty: false, isValid: false, value: 0, errorCode: 'invalid' };
  }
  if (parsed < 0) {
    return { isEmpty: false, isValid: false, value: 0, errorCode: 'negative' };
  }

  return { isEmpty: false, isValid: true, value: parsed, errorCode: null };
}

/**
 * Parses stair count input (non-negative integer).
 */
export function parseStairsInput(raw: string | number | null | undefined): {
  isValid: boolean;
  count: number;
  errorCode: 'negative' | 'invalid' | null;
} {
  if (raw === null || raw === undefined) {
    return { isValid: true, count: 0, errorCode: null };
  }
  const trimmed = String(raw).trim();
  if (trimmed === '') {
    return { isValid: true, count: 0, errorCode: null };
  }
  if (trimmed.startsWith('-')) {
    return { isValid: false, count: 0, errorCode: 'negative' };
  }
  if (!/^\d+$/.test(trimmed)) {
    return { isValid: false, count: 0, errorCode: 'invalid' };
  }
  const parsed = parseInt(trimmed, 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return { isValid: false, count: 0, errorCode: 'invalid' };
  }
  return { isValid: true, count: Math.min(parsed, 9999), errorCode: null };
}

/**
 * Converts a dimension string cleanly from one unit to another, preserving empty/invalid states.
 */
export function convertDimensionValue(
  rawInput: string,
  fromUnit: CarpetMeasurementUnit,
  toUnit: CarpetMeasurementUnit
): string {
  if (fromUnit === toUnit) return rawInput;
  const parsed = parseMeasurementInput(rawInput);
  if (parsed.isEmpty || !parsed.isValid) {
    return rawInput;
  }

  const meters = parsed.value * UNIT_TO_METERS[fromUnit];
  const targetValue = meters / UNIT_TO_METERS[toUnit];

  if (!Number.isFinite(targetValue)) return rawInput;
  if (Math.abs(targetValue - Math.round(targetValue)) < 1e-9) {
    return String(Math.round(targetValue));
  }
  return String(Number(targetValue.toFixed(4)));
}

/**
 * Computes area in square feet (pi²) using exact conversion formulas:
 * - Inches (in): area = length * width / 144
 * - Feet (ft): area = length * width
 * - Centimeters (cm): area = length * width / 929.0304
 * - Meters (m): area = length * width * 10.7639104167
 */
export function calculateAreaSqFtFromDimensions(
  length: number,
  width: number,
  unit: CarpetMeasurementUnit
): number {
  if (!Number.isFinite(length) || !Number.isFinite(width) || length <= 0 || width <= 0) {
    return 0;
  }

  let rawSqFt = 0;
  switch (unit) {
    case 'in':
      rawSqFt = (length * width) / 144;
      break;
    case 'ft':
      rawSqFt = length * width;
      break;
    case 'cm':
      rawSqFt = (length * width) / 929.0304;
      break;
    case 'm':
      rawSqFt = length * width * 10.7639104167;
      break;
  }

  // Round to 2 decimals to prevent IEEE-754 floating dust while keeping exact .5 / .25 / .75 values
  return Math.round(rawSqFt * 100) / 100;
}

export function calculateRoomMetrics(
  room: CarpetRoomEntry,
  unit: CarpetMeasurementUnit
): CarpetRoomCalculated {
  const lengthParsed = parseMeasurementInput(room.lengthInput);
  const widthParsed = parseMeasurementInput(room.widthInput);
  const hasValidationError = !lengthParsed.isValid || !widthParsed.isValid;

  const areaSqFt =
    !hasValidationError && lengthParsed.value > 0 && widthParsed.value > 0
      ? calculateAreaSqFtFromDimensions(lengthParsed.value, widthParsed.value, unit)
      : 0;

  const costCad = Math.round(areaSqFt * CARPET_PRICE_PER_SQ_FT * 100) / 100;

  return {
    ...room,
    lengthParsed,
    widthParsed,
    areaSqFt,
    costCad,
    hasValidationError
  };
}

export function formatAreaSqFt(areaSqFt: number): string {
  if (!Number.isFinite(areaSqFt) || areaSqFt <= 0) return '0';
  const clean = Math.round(areaSqFt * 100) / 100;
  return clean % 1 === 0 ? String(clean) : String(Number(clean.toFixed(2)));
}

export function formatCadPrice(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '0';
  const clean = Math.round(amount * 100) / 100;
  return clean % 1 === 0 ? String(clean) : clean.toFixed(2);
}

export function calculateCarpetQuote(params: {
  mode: CarpetInputMode;
  manualAreaInput: string;
  unit: CarpetMeasurementUnit;
  rooms: CarpetRoomEntry[];
  stairsCount: number;
}) {
  const manualParsed = parseMeasurementInput(params.manualAreaInput);
  const manualSqFt = manualParsed.isValid
    ? Math.round(manualParsed.value * 100) / 100
    : 0;

  const calculatedRooms = params.rooms.map((r) => calculateRoomMetrics(r, params.unit));
  const dimensionsSqFt =
    Math.round(calculatedRooms.reduce((sum, r) => sum + r.areaSqFt, 0) * 100) / 100;

  const totalSqFt = params.mode === 'manual' ? manualSqFt : dimensionsSqFt;
  const cleanStairs = Math.max(0, Math.floor(params.stairsCount || 0));

  const areaCost = Math.round(totalSqFt * CARPET_PRICE_PER_SQ_FT * 100) / 100;
  const stairsCost = Math.round(cleanStairs * STAIR_PRICE_PER_STEP * 100) / 100;
  const subtotalBeforeMinimum = Math.round((areaCost + stairsCost) * 100) / 100;
  const minimumAdjustment =
    subtotalBeforeMinimum > 0 && subtotalBeforeMinimum < CARPET_MIN_MOBILE_CAD
      ? Math.round((CARPET_MIN_MOBILE_CAD - subtotalBeforeMinimum) * 100) / 100
      : 0;
  const finalTotal = Math.round((subtotalBeforeMinimum + minimumAdjustment) * 100) / 100;

  return {
    manualParsed,
    manualSqFt,
    calculatedRooms,
    dimensionsSqFt,
    totalSqFt,
    cleanStairs,
    areaCost,
    stairsCost,
    subtotalBeforeMinimum,
    minimumAdjustment,
    finalTotal
  };
}
