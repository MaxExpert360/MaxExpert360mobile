import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  X,
  CheckCircle2,
  Calendar,
  Clock,
  Car,
  ShoppingBag,
  Sparkles,
  MapPin,
  Trash2,
  Phone,
  AlertCircle,
  ExternalLink,
  Flame,
  Copy,
  MessageSquare,
  Gift,
  ShieldCheck,
  Loader2,
  Mail,
  User,
  ArrowRight,
  ArrowLeft,
  Camera
} from 'lucide-react';
import {
  BookingCart,
  AutoBookingFormData,
  Language,
  CartItem,
  AutoCalculatorState,
  ParsedAddressDetails,
  VehicleCategory
} from '../types';
import {
  EXTRA_SERVICES,
  FURNITURE_SERVICES,
  AUTO_LAUNCH_PROMO,
  isAutoPromoActive,
  calculateServicePrice,
  DYNASTIE_INFO
} from '../data/dynastieData';
import {
  getScheduleRuleForDate,
  getTimeSlotOptionsForDate,
  validateBookingSchedule,
  getLocalizedSlotLabel,
  getDayMaxDurationMinutes,
  doesDurationFitInSlot
} from '../config/bookingSchedule';
import { calculateDynamicDuration } from '../utils/calculatorEngine';
import { formatSingleDuration } from '../utils/durationFormatter';
import {
  openOfficialSquareBooking,
  submitRealSquareBooking,
  checkSquareServerStatus,
  checkSquareAvailability,
  extractQuebecSlotsFromSquareAvailability,
  FormattedSquareSlot,
  generateOrderSummaryText,
  copySummaryToClipboard,
  buildSquareBookingUrl,
  createDefaultCart,
  calculateCartSummary,
  SquareServerStatus,
  SquareApiBookingResult,
  requestSmsVerification,
  verifySmsCode,
  normalizeCanadianPhoneClient,
  fetchAddressSuggestions,
  fetchPlaceDetails,
  validateCanadianPostalCode,
  normalizeCanadianPostalCode,
  AddressSuggestionItem
} from '../services/squareBookings';
import { ensureGoogleMapsLoaded } from '../services/googleMapsLoader';
import { VisualDatePicker } from './VisualDatePicker';
import { WINTER_MODE } from '../config/winterMode';
import { getApiUrl } from '../config/api';
import { fetchBookingConfig, getCachedWorkerCount } from '../config/bookingConfig';
import { trackSquareBookingConversion } from '../utils/googleAds';

interface BookingModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialCart?: BookingCart;
  initialState?: Partial<AutoCalculatorState>;
  initialEstimatedPrice?: number;
  currentLang?: Language;
  onCartUpdate?: (updatedCart: BookingCart) => void;
}

// In-memory persistent map of phone -> cooldown expiration timestamp (in ms)
const smsSessionCooldowns: Record<string, number> = {};

export const BookingModal: React.FC<BookingModalProps> = ({
  isOpen,
  onClose,
  initialCart,
  initialState,
  currentLang = 'fr',
  onCartUpdate
}) => {
  // Step state: 1: Phone & SMS, 2: Name/Email & Address, 3: Services & Date/Time, 4: Summary & Confirm, 5: Success
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);

  // Loading & Submission states
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [bookingResult, setBookingResult] = useState<SquareApiBookingResult | null>(null);
  const [copiedToast, setCopiedToast] = useState(false);
  const [squareStatus, setSquareStatus] = useState<SquareServerStatus | null>(null);

  // Centralized Validation Error
  const [validationError, setValidationError] = useState<{ field: string; message: string } | null>(null);

  // Phone & SMS OTP authentication state
  const [phoneInput, setPhoneInput] = useState('');
  const [smsCodeInput, setSmsCodeInput] = useState('');
  const [isSendingCode, setIsSendingCode] = useState(false);
  const [isVerifyingCode, setIsVerifyingCode] = useState(false);
  const [smsSentNotice, setSmsSentNotice] = useState<string | null>(null);
  const [resendNotice, setResendNotice] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [isPhoneVerified, setIsPhoneVerified] = useState(false);
  const [smsVerificationToken, setSmsVerificationToken] = useState('');
  const [verifiedCustomer, setVerifiedCustomer] = useState<any | null>(null);
  const [loyaltySummary, setLoyaltySummary] = useState<any | null>(null);
  const [welcomeBanner, setWelcomeBanner] = useState<string | null>(null);

  // Customer Contact Fields
  const [clientName, setClientName] = useState('');
  const [clientEmail, setClientEmail] = useState('');

  // Google Maps Autocomplete & Postal Code State
  const [addressInput, setAddressInput] = useState('');
  const [postalCodeInput, setPostalCodeInput] = useState('');
  const [selectedAddressDetails, setSelectedAddressDetails] = useState<ParsedAddressDetails | null>(null);
  const [isAddressConfirmed, setIsAddressConfirmed] = useState(false);
  const [postalCodeErrorNotice, setPostalCodeErrorNotice] = useState<string | null>(null);
  const [addressSuggestions, setAddressSuggestions] = useState<AddressSuggestionItem[]>([]);
  const [isSearchingAddress, setIsSearchingAddress] = useState(false);
  const [showSuggestionsDropdown, setShowSuggestionsDropdown] = useState(false);
  const autocompleteTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Dynamic category custom fields
  const [vehicleCategoryInput, setVehicleCategoryInput] = useState<VehicleCategory>(
    initialState?.vehicleCategory || (WINTER_MODE ? 'sofa' : 'suv')
  );
  const [vehicleMakeInput, setVehicleMakeInput] = useState('');
  const [vehicleModelInput, setVehicleModelInput] = useState('');
  const [vehicleYearInput, setVehicleYearInput] = useState(
    WINTER_MODE ? '' : new Date().getFullYear().toString()
  );
  const [vehicleMakeModelInput, setVehicleMakeModelInput] = useState('');
  const [furnitureDescInput, setFurnitureDescInput] = useState('');
  const [carpetDescInput, setCarpetDescInput] = useState('');
  const [mattressDescInput, setMattressDescInput] = useState('');
  const [truckDescInput, setTruckDescInput] = useState('');
  const [userNotesInput, setUserNotesInput] = useState('');
  const [bookingPhotos, setBookingPhotos] = useState<string[]>([]);
  const [isUploadingPhotos, setIsUploadingPhotos] = useState(false);
  const [photoUploadNotice, setPhotoUploadNotice] = useState<string | null>(null);
  const selectingSuggestionRef = useRef(false);
  const clientRequestIdRef = useRef<string>(`req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);

  const handleBookingPhotoFiles = async (files: FileList | null) => {
    if (!files) return;
    setPhotoUploadNotice(null);
    const remainingSlots = Math.max(0, 5 - bookingPhotos.length);
    if (remainingSlots <= 0) {
      setPhotoUploadNotice(
        currentLang === 'en'
          ? 'Maximum of 5 photos allowed.'
          : currentLang === 'ua'
          ? 'Можна додати максимум 5 фото.'
          : 'Maximum de 5 photos atteint.'
      );
      return;
    }

    const selected = Array.from(files).slice(0, remainingSlots);
    const valid = selected.filter(file => file.type.startsWith('image/') && file.size <= 10 * 1024 * 1024);
    if (valid.length === 0) {
      setPhotoUploadNotice(
        currentLang === 'en'
          ? 'Please choose valid image files under 10 MB.'
          : currentLang === 'ua'
          ? 'Оберіть зображення розміром до 10 МБ.'
          : 'Veuillez choisir des images valides de moins de 10 Mo.'
      );
      return;
    }

    setIsUploadingPhotos(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const base64List = await Promise.all(valid.map(file => new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      })));

      // Upload directly to private backend upload endpoint
      const res = await fetch(getApiUrl('/api/upload-photos'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ photos: base64List }),
        signal: controller.signal
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error('non-json-response');
      }
      const data = await res.json();
      if (res.ok && data.success && Array.isArray(data.urls) && data.urls.length > 0) {
        setBookingPhotos(prev => [...prev, ...data.urls].slice(0, 5));
      } else {
        throw new Error(data.error || 'upload-failed');
      }
    } catch {
      setPhotoUploadNotice(
        currentLang === 'en'
          ? 'Photo upload is temporarily unavailable. You can still complete your booking without photos.'
          : currentLang === 'ua'
          ? 'Завантаження фото тимчасово недоступне. Ви все одно можете завершити запис без фото.'
          : 'L’envoi des photos est temporairement indisponible. Vous pouvez tout de même finaliser votre réservation sans photo.'
      );
    } finally {
      clearTimeout(timer);
      setIsUploadingPhotos(false);
    }
  };

  // Selected loyalty reward
  const [selectedLoyaltyReward, setSelectedLoyaltyReward] = useState<any | null>(null);

  // Internal admin workerCount (synced via /api/booking-config)
  const [adminWorkerCount, setAdminWorkerCount] = useState<number>(() => getCachedWorkerCount());

  // Local cart state
  const [cart, setCart] = useState<BookingCart>(() => {
    if (initialCart && initialCart.items.length > 0) {
      return calculateCartSummary(initialCart.items, initialCart.activeCategory, getCachedWorkerCount());
    }
    return createDefaultCart();
  });

  const [formData, setFormData] = useState<AutoBookingFormData>({
    vehicleCategory: initialState?.vehicleCategory || (WINTER_MODE ? 'sofa' : 'suv'),
    vehicleMakeModel: '',
    vehicleYear: WINTER_MODE ? '' : new Date().getFullYear().toString(),
    packageId: initialState?.packageId || 'complet',
    feetLength: initialState?.feetLength || 22,
    selectedExtras: initialState?.selectedExtras || [],
    extraQuantities: initialState?.extraQuantities || {},
    serviceLocation: 'mobile',
    serviceAddress: '',
    postalCode: '',
    preferredDate: '',
    preferredTimeSlot: '',
    clientName: '',
    clientPhone: '',
    clientEmail: '',
    notes: ''
  });

  // Real Square Availability State
  const [squareAvailableSlots, setSquareAvailableSlots] = useState<FormattedSquareSlot[]>([]);
  const [isLoadingSquareAvailability, setIsLoadingSquareAvailability] = useState(false);
  const [squareAvailabilityChecked, setSquareAvailabilityChecked] = useState(false);
  const [squareAvailabilityNotice, setSquareAvailabilityNotice] = useState<string | null>(null);

  const workerCount = adminWorkerCount;
  const requiredDurationMinutes = useMemo(() => {
    if (typeof cart.durationMinutes === 'number' && cart.durationMinutes > 0) {
      return cart.durationMinutes;
    }
    return calculateDynamicDuration(cart.subtotal ?? cart.totalPrice ?? 0, workerCount).estimatedDurationMinutes;
  }, [cart.durationMinutes, cart.subtotal, cart.totalPrice, workerCount]);

  const maxSingleDayMinutes = getDayMaxDurationMinutes();
  const selectedDayCapacityMinutes = formData.preferredDate
    ? getDayMaxDurationMinutes(formData.preferredDate)
    : maxSingleDayMinutes;

  const exceedsOverallSingleDay = requiredDurationMinutes > maxSingleDayMinutes;
  const exceedsSelectedDayCapacity =
    Boolean(formData.preferredDate) && requiredDurationMinutes > selectedDayCapacityMinutes;

  const fetchAvailabilityForDateAndDuration = async (targetDate: string, targetDuration: number) => {
    if (!targetDate) {
      setSquareAvailableSlots([]);
      setSquareAvailabilityChecked(false);
      setSquareAvailabilityNotice(null);
      return;
    }

    const dayCapacity = getDayMaxDurationMinutes(targetDate);
    if (targetDuration > maxSingleDayMinutes || targetDuration > dayCapacity) {
      setSquareAvailableSlots([]);
      setSquareAvailabilityChecked(true);
      setIsLoadingSquareAvailability(false);
      setFormData(prev => ({ ...prev, preferredTimeSlot: '' }));
      setSquareAvailabilityNotice(
        currentLang === 'en'
          ? `Estimated job duration (${formatSingleDuration(targetDuration, 'en')}) exceeds single-day hours (${formatSingleDuration(dayCapacity, 'en')}).`
          : currentLang === 'ua'
          ? `Орієнтовна тривалість (${formatSingleDuration(targetDuration, 'ua')}) перевищує робочий день (${formatSingleDuration(dayCapacity, 'ua')}).`
          : `La durée estimée (${formatSingleDuration(targetDuration, 'fr')}) dépasse les heures disponibles d'une journée (${formatSingleDuration(dayCapacity, 'fr')}).`
      );
      return;
    }

    setIsLoadingSquareAvailability(true);
    setSquareAvailabilityNotice(null);

    try {
      const res = await checkSquareAvailability(targetDate, undefined, currentLang, targetDuration);
      if (res && res.success && Array.isArray(res.availabilities)) {
        const slots = extractQuebecSlotsFromSquareAvailability(res.availabilities, targetDate, targetDuration);
        setSquareAvailableSlots(slots);
        setSquareAvailabilityChecked(true);

        if (slots.length > 0) {
          setFormData(prev => {
            const currentStillValid = slots.some(s => s.value === prev.preferredTimeSlot);
            return {
              ...prev,
              preferredTimeSlot: currentStillValid ? prev.preferredTimeSlot : slots[0].value
            };
          });
        } else {
          setFormData(prev => ({ ...prev, preferredTimeSlot: '' }));
          setSquareAvailabilityNotice(
            currentLang === 'en'
              ? `No continuous slot available for ${formatSingleDuration(targetDuration, 'en')} on this date.`
              : currentLang === 'ua'
              ? `Немає вільного неперервного вікна на ${formatSingleDuration(targetDuration, 'ua')} у цей день.`
              : `Aucun créneau continu disponible pour une durée de ${formatSingleDuration(targetDuration, 'fr')} à cette date.`
          );
        }
      } else {
        setSquareAvailableSlots([]);
        setSquareAvailabilityChecked(true);
        setSquareAvailabilityNotice(
          res?.error ||
            (currentLang === 'en'
              ? 'Unable to verify real-time availability right now.'
              : currentLang === 'ua'
              ? 'Наразі не вдається перевірити вільні години.'
              : 'Impossible de vérifier les disponibilités pour le moment.')
        );
      }
    } catch {
      setSquareAvailableSlots([]);
      setSquareAvailabilityChecked(true);
      setSquareAvailabilityNotice(
        currentLang === 'en'
          ? 'Error checking Square availability.'
          : currentLang === 'ua'
          ? 'Помилка перевірки вільних годин.'
          : 'Erreur lors de la vérification de la disponibilité.'
      );
    } finally {
      setIsLoadingSquareAvailability(false);
    }
  };

  const handleDateSelect = async (newDate: string) => {
    setFormData(prev => ({
      ...prev,
      preferredDate: newDate,
      preferredTimeSlot: ''
    }));

    if (validationError?.field === 'preferredDate' || validationError?.field === 'preferredTimeSlot') {
      setValidationError(null);
    }

    await fetchAvailabilityForDateAndDuration(newDate, requiredDurationMinutes);
  };

  // Re-evaluate Square availability automatically whenever duration or workerCount changes while a date is selected
  useEffect(() => {
    if (!isOpen || !formData.preferredDate) return;
    const timer = setTimeout(() => {
      fetchAvailabilityForDateAndDuration(formData.preferredDate, requiredDurationMinutes);
    }, 150);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requiredDurationMinutes]);

  // Maintain countdown timer linked to persistent session cooldown timestamp
  useEffect(() => {
    const cleanDigits = phoneInput.replace(/\D/g, '');
    const updateCountdown = () => {
      const until = smsSessionCooldowns[cleanDigits] || 0;
      const remaining = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      setCooldownSeconds(remaining);
    };

    updateCountdown();
    const interval = setInterval(updateCountdown, 500);
    return () => clearInterval(interval);
  }, [phoneInput, smsSentNotice]);

  useEffect(() => {
    return () => {
      if (autocompleteTimeoutRef.current) {
        clearTimeout(autocompleteTimeoutRef.current);
      }
    };
  }, []);

  // Check Square backend status, internal booking config, and preload Google Maps on mount
  useEffect(() => {
    let active = true;
    const syncWorkerConfig = () => {
      fetchBookingConfig(true).then(cfg => {
        if (!active) return;
        setAdminWorkerCount(cfg.workerCount);
        setCart(prev => calculateCartSummary(prev.items, prev.activeCategory, cfg.workerCount));
      });
    };
    syncWorkerConfig();
    window.addEventListener('booking_config_updated', syncWorkerConfig);

    if (isOpen) {
      checkSquareServerStatus(currentLang)
        .then(status => { if (active) setSquareStatus(status); })
        .catch(() => { if (active) setSquareStatus({ configured: false, environment: 'unknown' }); });
      ensureGoogleMapsLoaded().catch(() => {});
    }

    return () => {
      active = false;
      window.removeEventListener('booking_config_updated', syncWorkerConfig);
    };
  }, [isOpen, currentLang]);

  // Sync cart and formData when modal opens without discarding unsaved user draft
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      if (initialCart) {
        setCart(calculateCartSummary(initialCart.items, initialCart.activeCategory, adminWorkerCount));
      }
      if (initialState) {
        if (initialState.carpetDetailsSummary) {
          setCarpetDescInput(initialState.carpetDetailsSummary);
        }
        setFormData(prev => ({
          ...prev,
          vehicleCategory: initialState.vehicleCategory || prev.vehicleCategory,
          packageId: initialState.packageId || prev.packageId,
          feetLength: initialState.feetLength || prev.feetLength,
          selectedExtras: initialState.selectedExtras || prev.selectedExtras,
          extraQuantities: initialState.extraQuantities || prev.extraQuantities
        }));

        if (!WINTER_MODE) {
          const isDefaultCatLabel = !vehicleMakeModelInput.trim() || 
            vehicleMakeModelInput === 'Auto / Berline' || 
            vehicleMakeModelInput === 'VUS / SUV' || 
            vehicleMakeModelInput === 'Camionnette / Van' ||
            vehicleMakeModelInput === 'Легкове авто / Седан' ||
            vehicleMakeModelInput === 'Кросовер / VUS' ||
            vehicleMakeModelInput === 'Пікап / Вен';

          if (isDefaultCatLabel) {
            const defaultCatLabel = initialState.vehicleCategory === 'suv' 
              ? 'VUS / SUV' 
              : initialState.vehicleCategory === 'truck_van' 
              ? 'Camionnette / Van' 
              : 'Auto / Berline';
            setVehicleMakeModelInput(defaultCatLabel);
          }
        }
      }
      // Reset to Step 1 only when starting fresh after a completed booking
      if (step === 5 || bookingResult) {
        setStep(1);
        setBookingResult(null);
        clientRequestIdRef.current = `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      }
      setIsSubmitting(false);
      setSubmissionError(null);
      setValidationError(null);
      setCopiedToast(false);
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, initialCart, initialState, step, bookingResult]);

  const triggerValidation = (fieldKey: string, elementId: string, message: string) => {
    setValidationError({ field: fieldKey, message });
    setTimeout(() => {
      const el = document.getElementById(elementId);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if ('focus' in el && typeof (el as any).focus === 'function') {
          (el as HTMLElement).focus();
        }
      }
    }, 60);
  };

  // Propagate cart changes back to parent using internal admin workerCount
  const updateCartItems = (newItems: CartItem[], nextWorkerCount?: number) => {
    const targetWorkers = typeof nextWorkerCount === 'number' ? nextWorkerCount : adminWorkerCount;
    const updated = calculateCartSummary(newItems, cart.activeCategory, targetWorkers);
    setCart(updated);
    if (validationError?.field === 'cart' && newItems.length > 0) {
      setValidationError(null);
    }
    if (onCartUpdate) {
      onCartUpdate(updated);
    }
  };

  const handleQuantityChange = (itemId: string, delta: number) => {
    const newItems = cart.items.map(item => {
      if (item.id === itemId) {
        const nextQty = Math.max(0, item.quantity + delta);
        return {
          ...item,
          quantity: nextQty,
          totalPrice: nextQty * item.unitPrice
        };
      }
      return item;
    }).filter(item => item.quantity > 0);

    updateCartItems(newItems);
  };

  const handleRemoveItem = (itemId: string) => {
    const newItems = cart.items.filter(item => item.id !== itemId);
    updateCartItems(newItems);
  };

  const handleToggleServiceItem = (
    item: { id: string; name: { fr: string; ua: string; en: string }; price: number },
    category: 'furniture' | 'carpet' | 'mattress' | 'truck' | 'auto'
  ) => {
    const existingIndex = cart.items.findIndex(it => it.id === item.id);
    if (existingIndex >= 0) {
      handleRemoveItem(item.id);
    } else {
      const priceInfo = calculateServicePrice(item.price, category);
      const unitPrice = priceInfo.finalPrice;

      const newItem: CartItem = {
        id: item.id,
        category,
        name: item.name,
        details: {
          fr: category === 'furniture' ? 'Meuble / Divan' : category === 'carpet' ? 'Tapis / Moquette' : category === 'mattress' ? 'Matelas' : 'Véhicule',
          ua: category === 'furniture' ? 'Меблі / Диван' : category === 'carpet' ? 'Килим' : category === 'mattress' ? 'Матрац' : 'Транспорт',
          en: category === 'furniture' ? 'Furniture / Sofa' : category === 'carpet' ? 'Carpet' : category === 'mattress' ? 'Mattress' : 'Vehicle'
        },
        quantity: 1,
        unitPrice,
        totalPrice: unitPrice
      };
      updateCartItems([...cart.items, newItem]);
    }
  };

  const handleToggleExtraOption = (extraId: string) => {
    const extra = EXTRA_SERVICES.find(e => e.id === extraId);
    if (!extra) return;

    const existingIndex = cart.items.findIndex(it => it.id === extraId);
    if (existingIndex >= 0) {
      handleRemoveItem(extraId);
    } else {
      const newItem: CartItem = {
        id: extra.id,
        category: 'extra',
        name: extra.name,
        details: {
          fr: 'Option supplémentaire',
          ua: 'Додаткова опція',
          en: 'Add-on option'
        },
        quantity: 1,
        unitPrice: extra.price,
        totalPrice: extra.price
      };
      updateCartItems([...cart.items, newItem]);
    }
  };

  // Phone input handler
  const handlePhoneInputChange = (rawVal: string) => {
    setPhoneInput(rawVal);
    if (validationError?.field === 'phone') setValidationError(null);
    setIsPhoneVerified(false);
    setSmsVerificationToken('');
    setSmsSentNotice(null);
    setWelcomeBanner(null);

    const norm = normalizeCanadianPhoneClient(rawVal);
    if (norm.isValid) {
      setFormData(prev => ({
        ...prev,
        clientPhone: norm.e164
      }));
    } else {
      setFormData(prev => ({
        ...prev,
        clientPhone: rawVal
      }));
    }
  };

  // SMS Verification Handlers
  const handleSendSmsCode = async (isResend = false) => {
    if (isSendingCode) return;

    const raw = phoneInput.trim();
    const phoneCheck = normalizeCanadianPhoneClient(raw);

    if (!phoneCheck.isValid) {
      triggerValidation(
        'phone',
        'booking-field-phone',
        currentLang === 'en'
          ? 'Please enter a valid Canadian phone number (e.g. 819 555-1234).'
          : currentLang === 'ua'
          ? 'Введіть дійсний канадський номер телефону (напр. 819 555-1234).'
          : 'Veuillez entrer un numéro de téléphone canadien valide (ex: 819 555-1234).'
      );
      return;
    }

    const clean = raw.replace(/\D/g, '');
    const cleanTen = clean.length === 11 ? clean.substring(1) : clean;

    const until = smsSessionCooldowns[cleanTen] || 0;
    const remaining = Math.max(0, Math.ceil((until - Date.now()) / 1000));
    if (isResend && remaining > 0) {
      return;
    }

    setIsSendingCode(true);
    setValidationError(null);
    setResendNotice(null);

    try {
      const res = await requestSmsVerification(phoneCheck.e164, isResend, currentLang);

      const cooldownSec = res.cooldownSeconds || 60;
      const targetTime = Date.now() + cooldownSec * 1000;
      smsSessionCooldowns[cleanTen] = targetTime;
      setCooldownSeconds(cooldownSec);

      if (isResend) {
        const sentMsg =
          currentLang === 'en'
            ? 'A new code has been sent.'
            : currentLang === 'ua'
            ? 'Новий код надіслано.'
            : 'Un nouveau code a été envoyé.';
        setResendNotice(sentMsg);
        setSmsSentNotice(res.message || sentMsg);
      } else {
        const masked = res.maskedPhone || `+1 (***) ***-${cleanTen.substring(6)}`;
        setSmsSentNotice(
          res.message ||
            (currentLang === 'en'
              ? `Code sent to ${masked}`
              : currentLang === 'ua'
              ? `Код надіслано на ${masked}`
              : `Code envoyé au ${masked}`)
        );
      }
    } catch (err: any) {
      triggerValidation(
        'phone',
        'booking-field-phone',
        err.message ||
          (currentLang === 'en'
            ? 'Unable to send the verification code right now. Please try again.'
            : currentLang === 'ua'
            ? 'Не вдалося надіслати код перевірки. Спробуйте ще раз.'
            : 'Impossible d’envoyer le code pour le moment. Veuillez réessayer.')
      );
    } finally {
      setIsSendingCode(false);
    }
  };

  const handleVerifySmsCode = async () => {
    if (isVerifyingCode) return;

    const phoneCheck = normalizeCanadianPhoneClient(phoneInput.trim());
    if (!phoneCheck.isValid) {
      triggerValidation(
        'phone',
        'booking-field-phone',
        currentLang === 'en'
          ? 'Please enter a valid Canadian phone number.'
          : currentLang === 'ua'
          ? 'Введіть дійсний канадський номер телефону.'
          : 'Veuillez entrer un numéro de téléphone canadien valide.'
      );
      return;
    }
    if (!smsCodeInput.trim() || smsCodeInput.trim().length < 4) {
      triggerValidation(
        'smsCode',
        'booking-field-code',
        currentLang === 'en'
          ? 'Please enter the verification code received by SMS.'
          : currentLang === 'ua'
          ? 'Введіть код перевірки з SMS.'
          : 'Veuillez entrer le code de vérification reçu par SMS.'
      );
      return;
    }

    setIsVerifyingCode(true);
    setValidationError(null);

    try {
      const res = await verifySmsCode(phoneCheck.e164, smsCodeInput.trim(), currentLang);
      setIsPhoneVerified(true);
      const token = res.verificationToken || '';
      setSmsVerificationToken(token);
      setFormData(prev => ({
        ...prev,
        clientPhone: res.customer?.phone || phoneCheck.e164,
        smsVerificationToken: token
      }));

      // If returning customer: prefill contact & address information
      if (res.isReturning && res.customer) {
        setVerifiedCustomer(res.customer);
        setWelcomeBanner(res.welcomeMessage || `Bon retour, ${res.customer.name} !`);

        if (res.customer.name) setClientName(res.customer.name);
        if (res.customer.email) setClientEmail(res.customer.email);
        if (res.customer.primaryAddress) {
          setAddressInput(res.customer.primaryAddress);
          setIsAddressConfirmed(false);
          // Pre-fetch suggestions for user convenience
          fetchAddressSuggestions(res.customer.primaryAddress).then(sugs => {
            if (sugs.length > 0) setAddressSuggestions(sugs);
          }).catch(() => {});
        }
        if (res.customer.postalCode) {
          const normPostal = normalizeCanadianPostalCode(res.customer.postalCode);
          if (validateCanadianPostalCode(normPostal)) {
            setPostalCodeInput(normPostal);
          }
        }

        setFormData(prev => ({
          ...prev,
          clientName: res.customer?.name || prev.clientName,
          clientEmail: res.customer?.email || prev.clientEmail,
          clientPhone: res.customer?.phone || prev.clientPhone,
          serviceAddress: res.customer?.primaryAddress || prev.serviceAddress,
          addressValidated: false,
          placeId: '',
          postalCode: res.customer?.postalCode || prev.postalCode,
          confirmedPostalCode: res.customer?.postalCode || prev.confirmedPostalCode
        }));
      }

      if (res.loyalty) {
        setLoyaltySummary(res.loyalty);
      }
    } catch (err: any) {
      triggerValidation(
        'smsCode',
        'booking-field-code',
        err.message ||
          (currentLang === 'en'
            ? 'The verification code is incorrect.'
            : currentLang === 'ua'
            ? 'Невірний код перевірки.'
            : 'Le code de vérification est incorrect.')
      );
    } finally {
      setIsVerifyingCode(false);
    }
  };

  // Google Maps Autocomplete & Address selection
  const handleAddressInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setAddressInput(val);
    
    // Invalidate previous Google selection & components
    setIsAddressConfirmed(false);
    setSelectedAddressDetails(null);
    setPostalCodeInput('');
    setPostalCodeErrorNotice(null);

    setFormData(prev => ({
      ...prev,
      address: val,
      serviceAddress: val,
      formattedAddress: '',
      placeId: '',
      googlePlaceId: '',
      streetNumber: '',
      street: '',
      city: '',
      province: '',
      country: '',
      postalCode: '',
      googlePostalCode: '',
      confirmedPostalCode: '',
      postalCodeSource: null,
      postalCodeStatus: undefined,
      latitude: null,
      longitude: null,
      addressVerified: false,
      addressValidated: false,
      addressDetails: undefined
    }));

    if (validationError?.field === 'serviceAddress' || validationError?.field === 'postalCode') {
      setValidationError(null);
    }

    if (autocompleteTimeoutRef.current) {
      clearTimeout(autocompleteTimeoutRef.current);
    }

    if (val.trim().length >= 2) {
      setIsSearchingAddress(true);
      autocompleteTimeoutRef.current = setTimeout(async () => {
        try {
          const suggestions = await fetchAddressSuggestions(val);
          setAddressSuggestions(suggestions);
          setShowSuggestionsDropdown(suggestions.length > 0);
        } catch {
          setAddressSuggestions([]);
          setShowSuggestionsDropdown(false);
        } finally {
          setIsSearchingAddress(false);
        }
      }, 200);
    } else {
      setAddressSuggestions([]);
      setShowSuggestionsDropdown(false);
      setIsSearchingAddress(false);
    }
  };

  const handleSelectAddressSuggestion = async (sug: AddressSuggestionItem) => {
    if (selectingSuggestionRef.current) return;
    selectingSuggestionRef.current = true;
    setShowSuggestionsDropdown(false);
    setIsSearchingAddress(true);
    setPostalCodeErrorNotice(null);

    let details: Awaited<ReturnType<typeof fetchPlaceDetails>> = null;
    try {
      details = await fetchPlaceDetails(sug.placeId, sug.description);
    } finally {
      setIsSearchingAddress(false);
      setTimeout(() => {
        selectingSuggestionRef.current = false;
      }, 250);
    }

    if (!details || !details.formattedAddress) {
      triggerValidation(
        'serviceAddress',
        'booking-field-address',
        currentLang === 'en'
          ? 'Unable to verify this address. Please pick another suggestion.'
          : currentLang === 'ua'
          ? 'Не вдалося перевірити цю адресу. Оберіть іншу підказку.'
          : 'Impossible de vérifier cette adresse. Veuillez sélectionner une autre suggestion.'
      );
      setIsAddressConfirmed(false);
      setFormData(prev => ({
        ...prev,
        addressValidated: false,
        placeId: '',
        googlePlaceId: '',
        formattedAddress: ''
      }));
      return;
    }

    const officialAddress = details.formattedAddress || sug.description;
    setAddressInput(officialAddress);

    const streetNumber = details.streetNumber || details.street_number || '';
    const route = details.streetName || details.route || '';
    const city = details.city || 'Drummondville';
    const province = details.province || 'QC';
    const country = details.country || 'Canada';
    const placeId = details.placeId || sug.placeId;

    // Read postal code ONLY from Google address_components (where type = "postal_code")
    const rawPostal = details.postalCode || details.postal_code || details.googlePostalCode || '';
    const normalizedPostal = rawPostal ? normalizeCanadianPostalCode(rawPostal) : '';
    const hasValidPostal = Boolean(normalizedPostal && validateCanadianPostalCode(normalizedPostal));

    // If Google returned a valid postal code, automatically populate & format it.
    // If not, clear postal code input to allow manual entry.
    if (hasValidPostal) {
      setPostalCodeInput(normalizedPostal);
      setPostalCodeErrorNotice(null);
    } else {
      setPostalCodeInput('');
      setPostalCodeErrorNotice(null);
    }

    setSelectedAddressDetails({
      ...details,
      placeId,
      postalCode: hasValidPostal ? normalizedPostal : '',
      googlePostalCode: hasValidPostal ? normalizedPostal : undefined,
      confirmedPostalCode: hasValidPostal ? normalizedPostal : undefined
    });
    
    setIsAddressConfirmed(true);

    // Atomically update formData with all separated address fields
    setFormData(prev => ({
      ...prev,
      address: officialAddress,
      serviceAddress: officialAddress,
      formattedAddress: officialAddress,
      streetNumber,
      street: route,
      city,
      province,
      country,
      placeId,
      googlePlaceId: placeId,
      postalCode: hasValidPostal ? normalizedPostal : '',
      googlePostalCode: hasValidPostal ? normalizedPostal : undefined,
      confirmedPostalCode: hasValidPostal ? normalizedPostal : undefined,
      postalCodeSource: hasValidPostal ? 'google' : 'manual',
      postalCodeStatus: hasValidPostal ? 'suggested' : undefined,
      latitude: details.latitude ?? null,
      longitude: details.longitude ?? null,
      addressVerified: true,
      addressValidated: true,
      addressDetails: details
    }));

    // Immediately clear validation errors for address & postalCode if valid
    if (validationError?.field === 'serviceAddress') {
      setValidationError(null);
    }
    if (hasValidPostal && validationError?.field === 'postalCode') {
      setValidationError(null);
    }
  };

  const handlePostalCodeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawVal = e.target.value;
    const clean = rawVal.toUpperCase().replace(/[^A-Z0-9]/g, '');
    let formattedVal = clean;
    if (clean.length > 3) {
      formattedVal = `${clean.slice(0, 3)} ${clean.slice(3, 6)}`;
    }

    setPostalCodeInput(formattedVal);

    const normalized = normalizeCanadianPostalCode(formattedVal);
    const isValid = validateCanadianPostalCode(normalized);

    setFormData(prev => ({
      ...prev,
      postalCode: isValid ? normalized : formattedVal,
      confirmedPostalCode: isValid ? normalized : '',
      postalCodeSource: 'manual',
      postalCodeStatus: isValid ? 'manually_confirmed' : undefined
    }));

    if (isValid) {
      setPostalCodeErrorNotice(null);
      if (validationError?.field === 'postalCode') {
        setValidationError(null);
      }
    }
  };

  const handlePostalCodeBlur = () => {
    const raw = postalCodeInput.trim();
    if (raw) {
      const normalized = normalizeCanadianPostalCode(raw);
      setPostalCodeInput(normalized);
      if (validateCanadianPostalCode(normalized)) {
        setFormData(prev => ({
          ...prev,
          postalCode: normalized,
          confirmedPostalCode: normalized,
          postalCodeSource: 'manual',
          postalCodeStatus: 'manually_confirmed'
        }));
        setPostalCodeErrorNotice(null);
        if (validationError?.field === 'postalCode') {
          setValidationError(null);
        }
      } else {
        setPostalCodeErrorNotice('Veuillez entrer un code postal canadien valide (ex. J2C 1A1).');
      }
    }
  };

  // Dynamic Cart Category detection
  const hasAutoInCart = useMemo(() => WINTER_MODE ? false : cart.items.some(it => it.category === 'auto'), [cart.items]);
  const hasFurnitureInCart = useMemo(() => cart.items.some(it => it.category === 'furniture'), [cart.items]);
  const hasCarpetInCart = useMemo(() => cart.items.some(it => it.category === 'carpet'), [cart.items]);
  const hasMattressInCart = useMemo(() => cart.items.some(it => it.category === 'mattress'), [cart.items]);
  const hasTruckInCart = useMemo(() => cart.items.some(it => it.category === 'truck'), [cart.items]);

  // Compute total loyalty discount
  const loyaltyCreditDiscount = useMemo(() => {
    if (selectedLoyaltyReward && selectedLoyaltyReward.rewardType === 'credit') {
      return selectedLoyaltyReward.rewardValue || 0;
    }
    return 0;
  }, [selectedLoyaltyReward]);

  const finalAdjustedTotal = useMemo(() => {
    return Math.max(0, cart.totalPrice - loyaltyCreditDiscount);
  }, [cart.totalPrice, loyaltyCreditDiscount]);

  // Google Ads conversion tracking: fires strictly once after Square booking creation & confirmation
  useEffect(() => {
    if (step === 5 && bookingResult?.success && bookingResult?.bookingId) {
      trackSquareBookingConversion({
        bookingId: bookingResult.bookingId,
        value: finalAdjustedTotal,
        success: bookingResult.success
      });
    }
  }, [step, bookingResult, finalAdjustedTotal]);

  // ================= STEP VALIDATION RULES =================
  const validateStep = (currentStepNumber: 1 | 2 | 3 | 4): boolean => {
    // Step 1: Phone number (+ SMS OTP if requested)
    if (currentStepNumber === 1) {
      if (!phoneInput.trim()) {
        triggerValidation(
          'phone',
          'booking-field-phone',
          currentLang === 'en'
            ? 'Please enter your mobile phone number.'
            : currentLang === 'ua'
            ? 'Введіть ваш номер мобільного телефону.'
            : 'Veuillez entrer votre numéro de téléphone.'
        );
        return false;
      }

      const phoneCheck = normalizeCanadianPhoneClient(phoneInput.trim());
      if (!phoneCheck.isValid) {
        triggerValidation(
          'phone',
          'booking-field-phone',
          currentLang === 'en'
            ? 'Please enter a valid Canadian phone number (e.g. 819 555-1234).'
            : currentLang === 'ua'
            ? 'Введіть дійсний канадський номер телефону (напр. 819 555-1234).'
            : 'Veuillez entrer un numéro de téléphone canadien valide (ex: 819 555-1234).'
        );
        return false;
      }

      if (!isPhoneVerified) {
        if (smsSentNotice) {
          triggerValidation(
            'smsCode',
            'booking-field-code',
            currentLang === 'en'
              ? 'Please verify the SMS code sent to your phone before continuing.'
              : currentLang === 'ua'
              ? 'Підтвердіть SMS-код, надісланий на ваш телефон, перш ніж продовжити.'
              : 'Veuillez valider le code SMS envoyé sur votre téléphone avant de continuer.'
          );
        } else {
          triggerValidation(
            'phone',
            'booking-field-phone',
            currentLang === 'en'
              ? 'Please verify your mobile number via SMS first, or call us at 873-657-5102.'
              : currentLang === 'ua'
              ? 'Спочатку підтвердіть номер телефону через SMS або зателефонуйте 873-657-5102.'
              : 'Veuillez d’abord envoyer et confirmer votre code par SMS pour continuer, ou appelez le 873-657-5102.'
          );
        }
        return false;
      }

      setFormData(prev => ({
        ...prev,
        clientPhone: phoneCheck.e164
      }));
    }

    // Step 2: Name / Email & Address / Postal Code
    if (currentStepNumber === 2) {
      if (!clientName.trim()) {
        triggerValidation(
          'clientName',
          'booking-field-name',
          currentLang === 'en'
            ? 'Please enter your full name.'
            : currentLang === 'ua'
            ? 'Введіть ваше імʼя та прізвище.'
            : 'Veuillez entrer votre nom et prénom.'
        );
        return false;
      }

      if (!addressInput.trim() || addressInput.trim().length < 3) {
        triggerValidation(
          'serviceAddress',
          'booking-field-address',
          currentLang === 'en'
            ? 'Please enter your mobile service address.'
            : currentLang === 'ua'
            ? 'Введіть адресу для виїзного обслуговування.'
            : 'Veuillez entrer votre adresse de service à domicile.'
        );
        return false;
      }

      // Postal code validation: accept valid Canadian postal code (A1A 1A1)
      const rawPostal = postalCodeInput.trim() || formData.postalCode?.trim() || '';
      if (!rawPostal) {
        const errorMsg =
          currentLang === 'en'
            ? 'Postal code is required (e.g. J2C 1A1).'
            : currentLang === 'ua'
            ? 'Поштовий індекс обовʼязковий (напр. J2C 1A1).'
            : 'Le code postal est requis (ex: J2C 1A1).';
        setPostalCodeErrorNotice(errorMsg);
        triggerValidation('postalCode', 'booking-field-postal', errorMsg);
        return false;
      }

      const normalizedPostal = normalizeCanadianPostalCode(rawPostal);
      if (!validateCanadianPostalCode(normalizedPostal)) {
        const errorMsg =
          currentLang === 'en'
            ? 'Please enter a valid Canadian postal code (e.g. J2C 1A1).'
            : currentLang === 'ua'
            ? 'Введіть дійсний канадський поштовий індекс (напр. J2C 1A1).'
            : 'Veuillez entrer un code postal canadien valide (ex. J2C 1A1).';
        setPostalCodeErrorNotice(errorMsg);
        triggerValidation('postalCode', 'booking-field-postal', errorMsg);
        return false;
      }
    }

    // Step 3: Cart Services, Date & Time Slot
    if (currentStepNumber === 3) {
      if (cart.items.length === 0) {
        triggerValidation(
          'cart',
          'booking-field-cart',
          currentLang === 'en'
            ? 'Please select at least one service.'
            : currentLang === 'ua'
            ? 'Оберіть принаймні одну послугу.'
            : 'Veuillez sélectionner au moins une prestation.'
        );
        return false;
      }

      if (exceedsOverallSingleDay) {
        triggerValidation(
          'preferredTimeSlot',
          'booking-field-custom-schedule',
          currentLang === 'en'
            ? `Order duration (${cart.estimatedDuration.en}) exceeds maximum single-day working hours. Please coordinate custom scheduling by phone/SMS.`
            : currentLang === 'ua'
            ? `Тривалість замовлення (${cart.estimatedDuration.ua}) перевищує максимум робочого дня. Узгодьте індивідуальний графік по телефону/SMS.`
            : `La durée totale (${cart.estimatedDuration.fr}) dépasse la capacité d'une seule journée. Veuillez coordonner un horaire sur mesure par téléphone/SMS.`
        );
        return false;
      }

      if (!formData.preferredDate) {
        triggerValidation(
          'preferredDate',
          'booking-field-date',
          currentLang === 'en'
            ? 'Please choose an appointment date.'
            : currentLang === 'ua'
            ? 'Оберіть дату запису.'
            : 'Veuillez sélectionner une date de rendez-vous.'
        );
        return false;
      }

      if (!formData.preferredTimeSlot) {
        triggerValidation(
          'preferredTimeSlot',
          'booking-field-timeslot',
          currentLang === 'en'
            ? 'Please select a time slot.'
            : currentLang === 'ua'
            ? 'Оберіть бажаний час.'
            : 'Veuillez sélectionner un créneau horaire.'
        );
        return false;
      }

      // Schedule & duration capacity validation (America/Toronto)
      const scheduleValidation = validateBookingSchedule(formData.preferredDate, formData.preferredTimeSlot);
      if (!scheduleValidation.isValid) {
        const errorMsg = scheduleValidation.error?.[currentLang] || scheduleValidation.error?.fr || 'Ce créneau horaire n\'est pas disponible pour cette date.';
        triggerValidation('preferredTimeSlot', 'booking-field-timeslot', errorMsg);
        return false;
      }

      const fitCheck = doesDurationFitInSlot(
        formData.preferredDate,
        formData.preferredTimeSlot,
        requiredDurationMinutes
      );
      if (!fitCheck.fits) {
        const errorMsg =
          currentLang === 'en'
            ? `Selected slot cannot fit ${cart.estimatedDuration.en} before closing (21:00). Please choose an earlier date/time or coordinate by SMS.`
            : currentLang === 'ua'
            ? `Обраний час не вміщує тривалість ${cart.estimatedDuration.ua} до кінця робочого дня (21:00). Оберіть раніший час або іншу дату.`
            : `Ce créneau ne permet pas de réaliser ${cart.estimatedDuration.fr} avant la fin de journée (21h00). Choisissez un horaire plus tôt ou une autre date.`;
        triggerValidation('preferredTimeSlot', 'booking-field-timeslot', errorMsg);
        return false;
      }

      // Mandatory Vehicle Validation: If the cart has auto or truck, Make, Model, and Year are required!
      const isVehicleBooking = WINTER_MODE ? false : (hasAutoInCart || hasTruckInCart || ['auto', 'suv', 'truck_van', 'heavy_truck', 'rv'].includes(vehicleCategoryInput));
      if (isVehicleBooking) {
        if (!vehicleMakeInput.trim()) {
          const msg = currentLang === 'fr' 
            ? 'La marque du véhicule est obligatoire (ex: Toyota, Honda, Ford).' 
            : currentLang === 'ua'
            ? 'Марка авто є обовʼязковою (напр. Toyota, Honda, Ford).'
            : 'Vehicle make is required (e.g. Toyota, Honda, Ford).';
          triggerValidation('vehicleMake', 'booking-field-vehicle-make', msg);
          return false;
        }

        if (!vehicleModelInput.trim()) {
          const msg = currentLang === 'fr' 
            ? 'Le modèle du véhicule est obligatoire (ex: RAV4, Civic, F-150).' 
            : currentLang === 'ua'
            ? 'Модель авто є обовʼязковою (напр. RAV4, Civic, F-150).'
            : 'Vehicle model is required (e.g. RAV4, Civic, F-150).';
          triggerValidation('vehicleModel', 'booking-field-vehicle-model', msg);
          return false;
        }

        if (!vehicleYearInput.trim()) {
          const msg = currentLang === 'fr' 
            ? 'L\'année du véhicule est obligatoire (ex: 2022).' 
            : currentLang === 'ua'
            ? 'Рік випуску авто є обовʼязковим (напр. 2022).'
            : 'Vehicle year is required (e.g. 2022).';
          triggerValidation('vehicleYear', 'booking-field-vehicle-year', msg);
          return false;
        }
      }

      if (hasFurnitureInCart && !furnitureDescInput.trim()) {
        setFurnitureDescInput('Mobilier / Divan');
      }
      if (hasCarpetInCart && !carpetDescInput.trim()) {
        setCarpetDescInput('Tapis & moquette');
      }
      if (hasMattressInCart && !mattressDescInput.trim()) {
        setMattressDescInput('Matelas');
      }
      if (hasTruckInCart && !truckDescInput.trim()) {
        setTruckDescInput('Camion / Poids lourd');
      }
    }

    setValidationError(null);
    return true;
  };

  // Next Step Action
  const handleNext = async () => {
    if (step === 1) {
      if (!validateStep(1)) return;
      setValidationError(null);
      setStep(2);
    } else if (step === 2) {
      if (!validateStep(2)) return;

      const rawPostal = postalCodeInput.trim() || formData.confirmedPostalCode || formData.postalCode || '';
      const normalizedPostal = normalizeCanadianPostalCode(rawPostal);

      setFormData(prev => ({
        ...prev,
        clientName: clientName.trim(),
        clientEmail: clientEmail.trim(),
        serviceAddress: addressInput.trim(),
        address: addressInput.trim(),
        postalCode: normalizedPostal,
        confirmedPostalCode: normalizedPostal,
        addressValidated: true,
        addressVerified: true
      }));

      setValidationError(null);
      setStep(3);
    } else if (step === 3) {
      if (!validateStep(3)) return;

      const isVehicleOrder = !WINTER_MODE && (hasAutoInCart || hasTruckInCart);
      const fullVehicleName = isVehicleOrder
        ? `${vehicleMakeInput.trim()} ${vehicleModelInput.trim()} ${vehicleYearInput.trim()}`.trim()
        : '';
      const vehicleDesc = isVehicleOrder ? (fullVehicleName || vehicleMakeModelInput.trim()) : '';

      // Compile dynamic notes freshly from raw userNotesInput (prevents duplication on Back -> Next)
      const notesParts: string[] = [];
      if (isVehicleOrder && (vehicleMakeInput || hasAutoInCart || hasTruckInCart)) {
        notesParts.push(`Véhicule: [${vehicleCategoryInput === 'suv' ? 'VUS/SUV' : vehicleCategoryInput === 'truck_van' ? 'Camionnette/Van' : 'Auto/Berline'}] ${fullVehicleName}`);
      }
      if (hasFurnitureInCart) {
        notesParts.push(`Meuble: ${furnitureDescInput.trim() || 'Mobilier'}`);
      }
      if (hasCarpetInCart) {
        notesParts.push(`Tapis: ${carpetDescInput.trim() || 'Tapis'}`);
      }
      if (hasMattressInCart) {
        notesParts.push(`Matelas: ${mattressDescInput.trim() || 'Matelas'}`);
      }
      if (hasTruckInCart) {
        notesParts.push(`Camion: ${truckDescInput.trim() || 'Camion'}`);
      }
      if (userNotesInput.trim()) {
        notesParts.push(`Notes: ${userNotesInput.trim()}`);
      }

      // Refresh clientRequestId when services/date/slot change for clean Square idempotency
      clientRequestIdRef.current = `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

      setFormData(prev => ({
        ...prev,
        vehicleCategory: isVehicleOrder ? vehicleCategoryInput : undefined,
        vehicleMake: isVehicleOrder ? vehicleMakeInput.trim() : '',
        vehicleModel: isVehicleOrder ? vehicleModelInput.trim() : '',
        vehicleYear: isVehicleOrder ? vehicleYearInput.trim() : '',
        vehicleMakeModel: isVehicleOrder ? vehicleDesc : '',
        notes: notesParts.join(' | '),
        bookingPhotos
      }));

      setValidationError(null);
      setStep(4);
    } else if (step === 4) {
      if (isSubmitting) return;
      if (!validateStep(3)) return;
      // Final confirmation & submission directly to Square Bookings API
      setIsSubmitting(true);
      setSubmissionError(null);
      setValidationError(null);

      try {
        const rawPostal = postalCodeInput.trim() || formData.confirmedPostalCode || formData.postalCode || formData.googlePostalCode || '';
        const normalizedPostal = normalizeCanadianPostalCode(rawPostal);
        const isVehicleOrder = !WINTER_MODE && (hasAutoInCart || hasTruckInCart);
        const fullVehicleName = isVehicleOrder
          ? `${vehicleMakeInput.trim()} ${vehicleModelInput.trim()} ${vehicleYearInput.trim()}`.trim()
          : '';
        const phoneCheck = normalizeCanadianPhoneClient(phoneInput.trim() || formData.clientPhone || '');

        const finalSubmissionData = {
          ...formData,
          vehicleCategory: isVehicleOrder ? vehicleCategoryInput : undefined,
          vehicleMake: isVehicleOrder ? vehicleMakeInput.trim() : undefined,
          vehicleModel: isVehicleOrder ? vehicleModelInput.trim() : undefined,
          vehicleYear: isVehicleOrder ? vehicleYearInput.trim() : undefined,
          vehicleMakeModel: isVehicleOrder ? (fullVehicleName || formData.vehicleMakeModel) : '',
          bookingPhotos,
          clientName: clientName.trim() || formData.clientName,
          clientPhone: phoneCheck.isValid ? phoneCheck.e164 : (phoneInput.trim() || formData.clientPhone),
          clientEmail: clientEmail.trim() || formData.clientEmail,
          serviceAddress: addressInput.trim() || formData.serviceAddress,
          postalCode: normalizedPostal || rawPostal,
          confirmedPostalCode: normalizedPostal || rawPostal,
          postalCodeSource: formData.postalCodeSource || 'manual',
          smsVerificationToken: smsVerificationToken || formData.smsVerificationToken
        };

        const result = await submitRealSquareBooking(
          cart,
          finalSubmissionData,
          currentLang,
          clientRequestIdRef.current
        );

        if (result.success && result.bookingId) {
          setBookingResult(result);
          setIsSubmitting(false);
          setStep(5); // Success confirmation step
        } else {
          setIsSubmitting(false);
          setSubmissionError(
            result.error ||
              (currentLang === 'en'
                ? 'Unable to finalize booking right now. Please try again.'
                : currentLang === 'ua'
                ? 'Не вдалося завершити бронювання. Спробуйте ще раз.'
                : 'Impossible de finaliser la réservation pour le moment. Veuillez réessayer.')
          );
        }
      } catch (err: any) {
        setIsSubmitting(false);
        const rawMsg = typeof err?.message === 'string' ? err.message : '';
        const isTechError = !rawMsg || /load failed|failed to fetch|networkerror|network request failed|timeout|aborted|econn|enotfound/i.test(rawMsg);
        setSubmissionError(
          !isTechError
            ? rawMsg
            : currentLang === 'en'
            ? 'Connection to the booking server was interrupted. Please try again or call 873-657-5102.'
            : currentLang === 'ua'
            ? 'Звʼязок із сервером бронювання перервано. Спробуйте ще раз або зателефонуйте 873-657-5102.'
            : 'La connexion au serveur de réservation a été interrompue. Veuillez réessayer ou appeler le 873-657-5102.'
        );
      }
    }
  };

  const handleCopySummary = async () => {
    const ref = bookingResult?.bookingId || undefined;
    const text = generateOrderSummaryText(cart, currentLang, formData, ref);
    const success = await copySummaryToClipboard(text);
    if (success) {
      setCopiedToast(true);
      setTimeout(() => setCopiedToast(false), 3500);
    }
  };

  const handleOpenSquareFallback = () => {
    openOfficialSquareBooking();
  };

  const handleSendSms = () => {
    const ref = bookingResult?.bookingId || undefined;
    const text = generateOrderSummaryText(cart, currentLang, formData, ref);
    const phoneRaw = DYNASTIE_INFO.phones[0].raw;
    const smsUrl = `sms:${phoneRaw}?body=${encodeURIComponent(text)}`;
    window.location.href = smsUrl;
  };

  const t = {
    fr: {
      modalTitle: 'Réservation & Rendez-vous Square',
      step1: '1. Téléphone & SMS',
      step2: '2. Coordonnées & Adresse',
      step3: '3. Prestations & Date',
      step4: '4. Récapitulatif & Validation',
      phoneFirstTitle: 'Identification par SMS',
      phoneFirstSubtitle: 'Entrez votre numéro de cellulaire canadien pour recevoir un code de sécurité instantané.',
      phoneLabel: 'Votre numéro de téléphone cellulaire *',
      phonePlaceholder: 'ex: 819 555-1234',
      btnSendCode: 'Envoyer le code par SMS',
      btnSending: 'Envoi en cours…',
      btnResendCode: 'Renvoyer le code',
      codeLabel: 'Code de sécurité reçu par SMS *',
      codePlaceholder: 'Entrez le code à 6 chiffres',
      btnVerifyCode: 'Vérifier le code',
      btnVerifying: 'Vérification en cours…',
      countdownNotice: (s: number) => `Vous pourrez demander un nouveau code dans ${s} s`,
      resendPrompt: 'Vous n’avez pas reçu le code ?',
      verifiedBadge: '✓ Numéro vérifié avec succès',
      nameLabel: 'Votre nom et prénom *',
      namePlaceholder: 'ex: Jean Tremblay',
      emailLabel: 'Courriel (pour confirmation Square)',
      emailPlaceholder: 'ex: jean.tremblay@email.com',
      addressLabel: 'Votre adresse de service à domicile *',
      addressPlaceholder: 'Tapez votre adresse (ex: 450 Rue Lindsay, Drummondville)...',
      postalCodeLabel: 'CODE POSTAL *',
      postalCodePlaceholder: 'ex: J2C 1A1',
      dateLabel: 'Date souhaitée *',
      timeSlotLabel: 'Créneau horaire souhaité *',
      notesLabel: 'Notes particulières (taches tenaces, stationnement, etc.)',
      subtotalLabel: 'Sous-total des prestations :',
      totalEstimated: 'Prix total estimé :',
      estimatedTime: 'Durée totale estimée :',
      localTravelNote: 'Déplacement inclus à Drummondville • Sans acompte',
      btnNext: 'Continuer',
      btnBack: 'Précédent',
      btnConfirmSquare: 'Créer le Rendez-vous sur Square',
      btnProcessing: 'Création en cours sur Square...',
      btnCopySummary: 'Copier le récapitulatif',
      btnSmsMax: 'Envoyer par SMS à Max',
      copiedSuccess: '✓ Récapitulatif copié dans le presse-papier !',
      successHeader: 'Rendez-vous Confirmé sur Square !',
      successSub: 'Votre rendez-vous a été enregistré avec succès dans notre système Square Appointments.',
      refNumber: 'Square Booking ID :',
      statusLabel: 'Statut du rendez-vous :',
      btnClose: 'Fermer',
      errorHeader: 'Impossible de finaliser sur Square',
      btnRetry: 'Réessayer la réservation',
      btnFallbackSquare: 'Ouvrir sur le portail Square Appointments',
      loyaltyTitle: 'Programme de Fidélité MaxExpert360',
      loyaltyProgress: (count: number, next: number) => `Fidélité : ${count} / ${next} visites`,
      loyaltyRemaining: (rem: number) => `Encore ${rem} visite${rem > 1 ? 's' : ''} pour votre prochaine récompense.`,
      availableRewardsHeading: 'Vos Récompenses Disponibles :',
      applyRewardBtn: 'Appliquer ce privilège',
      rewardAppliedBadge: '✓ Récompense appliquée',
      loyaltyCreditLabel: 'Crédit Privilège Fidélité :'
    },
    ua: {
      modalTitle: 'Бронювання через Square Appointments',
      step1: '1. Телефон та SMS',
      step2: '2. Контакти та Адреса',
      step3: '3. Послуги та Дата',
      step4: '4. Підсумок та Запис',
      phoneFirstTitle: 'Вхід за Номером Телефону',
      phoneFirstSubtitle: 'Введіть номер мобільного для отримання захисного SMS коду.',
      phoneLabel: 'Номер мобільного телефону *',
      phonePlaceholder: 'напр: 819 555-1234',
      btnSendCode: 'Надіслати SMS код',
      btnSending: 'Відправка коду…',
      btnResendCode: 'Надіслати код повторно',
      codeLabel: 'Код перевірки з SMS *',
      codePlaceholder: 'Введіть 6-значний код',
      btnVerifyCode: 'Підтвердити код',
      btnVerifying: 'Перевірка…',
      countdownNotice: (s: number) => `Повторний запит доступний через ${s} с`,
      resendPrompt: 'Не отримали код?',
      verifiedBadge: '✓ Телефон успішно підтверджено',
      nameLabel: 'Ваше імʼя та прізвище *',
      namePlaceholder: 'напр: Іван Петренко',
      emailLabel: 'Email (для підтвердження)',
      emailPlaceholder: 'напр: ivan@email.com',
      addressLabel: 'Адреса виїзду *',
      addressPlaceholder: 'Почніть вводити адресу (напр: 450 Rue Lindsay, Drummondville)...',
      postalCodeLabel: 'ПОШТОВИЙ ІНДЕКС *',
      postalCodePlaceholder: 'напр: J2C 1A1',
      dateLabel: 'Бажана дата *',
      timeSlotLabel: 'Бажаний час *',
      notesLabel: 'Особливі побажання',
      subtotalLabel: 'Підсумок послуг :',
      totalEstimated: 'Загальна вартість :',
      localTravelNote: 'Виїзд по Драммондвілю включено • Без передплати',
      btnNext: 'Далі',
      btnBack: 'Назад',
      btnConfirmSquare: 'Створити Запис у Square',
      btnProcessing: 'Створення запису у Square...',
      btnCopySummary: 'Скопіювати опис',
      btnSmsMax: 'Відправити SMS Максу',
      copiedSuccess: '✓ Деталі скопійовано !',
      successHeader: 'Запис Успішно Створено у Square !',
      successSub: 'Ваш запис зареєстровано в системі Square Appointments.',
      refNumber: 'Square Booking ID :',
      statusLabel: 'Статус запису :',
      btnClose: 'Закрити',
      errorHeader: 'Помилка створення запису в Square',
      btnRetry: 'Спробувати знову',
      btnFallbackSquare: 'Відкрити онлайн-портал Square',
      loyaltyTitle: 'Програма Лояльності MaxExpert360',
      loyaltyProgress: (count: number, next: number) => `Лояльність : ${count} / ${next} візитів`,
      loyaltyRemaining: (rem: number) => `Ще ${rem} візит${rem > 1 ? 'и' : ''} до винагороди.`,
      availableRewardsHeading: 'Доступні Бонуси :',
      applyRewardBtn: 'Застосувати бонус',
      rewardAppliedBadge: '✓ Бонус застосовано',
      loyaltyCreditLabel: 'Знижка за лояльність :'
    },
    en: {
      modalTitle: 'Square Appointments Booking',
      step1: '1. Phone & SMS',
      step2: '2. Contact & Address',
      step3: '3. Services & Date',
      step4: '4. Summary & Confirm',
      phoneFirstTitle: 'SMS Phone Verification',
      phoneFirstSubtitle: 'Enter your mobile phone number to receive an instant verification code.',
      phoneLabel: 'Mobile Phone Number *',
      phonePlaceholder: 'e.g., 819 555-1234',
      btnSendCode: 'Send SMS Code',
      btnSending: 'Sending code…',
      btnResendCode: 'Resend code',
      codeLabel: 'SMS Verification Code *',
      codePlaceholder: 'Enter 6-digit code',
      btnVerifyCode: 'Verify code',
      btnVerifying: 'Verifying…',
      countdownNotice: (s: number) => `You can request a new code in ${s} s`,
      resendPrompt: 'Didn’t receive the code?',
      verifiedBadge: '✓ Phone number verified',
      nameLabel: 'Full Name *',
      namePlaceholder: 'e.g., John Smith',
      emailLabel: 'Email (for Square confirmation)',
      emailPlaceholder: 'e.g., john@email.com',
      addressLabel: 'Service Address *',
      addressPlaceholder: 'Start typing your address (e.g., 450 Rue Lindsay, Drummondville)...',
      postalCodeLabel: 'CODE POSTAL *',
      postalCodePlaceholder: 'e.g., J2C 1A1',
      dateLabel: 'Preferred Date *',
      timeSlotLabel: 'Preferred Time Slot *',
      notesLabel: 'Special instructions (parking, stains, etc.)',
      subtotalLabel: 'Services Subtotal :',
      totalEstimated: 'Total Estimate :',
      localTravelNote: 'Travel included in Drummondville • No deposit required',
      btnNext: 'Next',
      btnBack: 'Back',
      btnConfirmSquare: 'Create Booking on Square',
      btnProcessing: 'Creating Square Appointment...',
      btnCopySummary: 'Copy Order Summary',
      btnSmsMax: 'Send via SMS to Max',
      copiedSuccess: '✓ Summary copied to clipboard !',
      successHeader: 'Booking Confirmed in Square !',
      successSub: 'Your appointment has been successfully created in Square Appointments.',
      refNumber: 'Square Booking ID :',
      statusLabel: 'Booking status :',
      btnClose: 'Close',
      errorHeader: 'Unable to finalize on Square',
      btnRetry: 'Retry Booking',
      btnFallbackSquare: 'Open Square Appointments Portal',
      loyaltyTitle: 'MaxExpert360 Loyalty Program',
      loyaltyProgress: (count: number, next: number) => `Loyalty: ${count} / ${next} visits`,
      loyaltyRemaining: (rem: number) => `${rem} more visit${rem > 1 ? 's' : ''} until next reward.`,
      availableRewardsHeading: 'Your Available Rewards:',
      applyRewardBtn: 'Apply Reward',
      rewardAppliedBadge: '✓ Reward applied',
      loyaltyCreditLabel: 'Loyalty Reward Discount :'
    }
  }[currentLang];

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/85 backdrop-blur-md animate-fade-in overflow-y-auto">
      <div className="relative w-full max-w-2xl bg-[#0B130E] border-2 border-[#1E3A24] rounded-2xl shadow-2xl overflow-hidden my-4 sm:my-8">

        {/* Top Header */}
        <div className="p-4 sm:p-5 border-b border-[#1A301E] flex items-center justify-between bg-[#0F1D13]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#142B1A] border border-[#22C55E]/40 flex items-center justify-center text-[#22C55E]">
              <ShoppingBag className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] uppercase font-mono tracking-widest text-[#22C55E] font-bold block">
                  MAXEXPERT360 • SQUARE BOOKINGS API
                </span>
                {squareStatus && squareStatus.configured && (
                  <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-[#15341E] text-[#86EFAC] border border-[#22C55E]/40">
                    ● {currentLang === 'en' ? 'Square Connected' : currentLang === 'ua' ? 'Square Підключено' : 'Square Connecté'}
                  </span>
                )}
              </div>
              <h3 className="font-heading text-base sm:text-lg font-black text-white uppercase tracking-tight">
                {t.modalTitle}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg bg-[#142618] border border-[#223B27] text-[#9CA3AF] hover:text-white hover:border-[#22C55E] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Stepper Progress Bar */}
        {step < 5 && (
          <div className="grid grid-cols-4 border-b border-[#1A301E] bg-[#0A120C] text-[10px] sm:text-[11px] font-mono font-bold text-center">
            <button
              type="button"
              onClick={() => {
                setValidationError(null);
                setStep(1);
              }}
              className={`py-2.5 px-1 cursor-pointer transition-colors ${step === 1 ? 'text-[#22C55E] border-b-2 border-[#22C55E] bg-[#122416]' : 'text-[#6B7280] hover:text-white'}`}
            >
              {t.step1}
            </button>
            <button
              type="button"
              onClick={() => {
                if (step > 2 || validateStep(1)) {
                  setValidationError(null);
                  setStep(2);
                }
              }}
              className={`py-2.5 px-1 cursor-pointer transition-colors ${step === 2 ? 'text-[#22C55E] border-b-2 border-[#22C55E] bg-[#122416]' : 'text-[#6B7280] hover:text-white'}`}
            >
              {t.step2}
            </button>
            <button
              type="button"
              onClick={() => {
                if (step > 3 || (validateStep(1) && validateStep(2))) {
                  setValidationError(null);
                  setStep(3);
                } else if (!isPhoneVerified) {
                  setStep(1);
                }
              }}
              className={`py-2.5 px-1 cursor-pointer transition-colors ${step === 3 ? 'text-[#22C55E] border-b-2 border-[#22C55E] bg-[#122416]' : 'text-[#6B7280] hover:text-white'}`}
            >
              {t.step3}
            </button>
            <button
              type="button"
              onClick={() => {
                if (validateStep(1) && validateStep(2) && validateStep(3)) {
                  setValidationError(null);
                  setStep(4);
                } else if (!isPhoneVerified) {
                  setStep(1);
                }
              }}
              className={`py-2.5 px-1 cursor-pointer transition-colors ${step === 4 ? 'text-[#22C55E] border-b-2 border-[#22C55E] bg-[#122416]' : 'text-[#6B7280] hover:text-white'}`}
            >
              {t.step4}
            </button>
          </div>
        )}

        {/* Centralized Alert Banner */}
        {validationError && (
          <div
            id="booking-modal-validation-alert"
            className="m-4 p-4 rounded-xl bg-[#2A0E0E] border-2 border-[#EF4444] shadow-2xl flex items-center justify-center gap-3 text-center animate-bounce-subtle"
          >
            <AlertCircle className="w-6 h-6 text-[#EF4444] shrink-0" />
            <div className="text-sm font-bold text-white tracking-wide">
              {validationError.message}
            </div>
          </div>
        )}

        {/* Modal Body */}
        <div className="p-4 sm:p-6 max-h-[75dvh] overflow-y-auto space-y-6">

          {/* ================= STEP 1: PHONE & SMS VERIFICATION ================= */}
          {step === 1 && (
            <div className="space-y-6">
              <div
                id="booking-field-phone-block"
                className={`p-4 sm:p-5 rounded-xl border transition-all ${
                  isPhoneVerified
                    ? 'bg-[#0E2013] border-[#22C55E]/60'
                    : validationError?.field === 'phone' || validationError?.field === 'smsCode'
                    ? 'bg-[#261010] border-2 border-red-500'
                    : 'bg-[#0D1810] border-[#1C3221]'
                }`}
              >
                <div className="flex items-center gap-3 mb-4">
                  <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${isPhoneVerified ? 'bg-[#22C55E] text-black' : 'bg-[#152B1B] text-[#22C55E]'}`}>
                    <Phone className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-white uppercase tracking-tight">
                      {t.phoneFirstTitle}
                    </h4>
                    <p className="text-[11px] text-[#9CA3AF]">
                      {t.phoneFirstSubtitle}
                    </p>
                  </div>
                </div>

                {/* Returning customer welcome notice */}
                {welcomeBanner && (
                  <div className="mb-4 p-3 rounded-lg bg-gradient-to-r from-[#14381E] to-[#0E2614] border border-[#22C55E] flex items-center gap-2.5 text-[#86EFAC] text-xs font-bold shadow-md animate-fade-in">
                    <Sparkles className="w-4 h-4 text-[#FACC15] shrink-0" />
                    <span>{welcomeBanner}</span>
                  </div>
                )}

                {/* Phone Input and Send Button */}
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-mono font-bold text-[#D1D5DB] mb-1.5 uppercase">
                      {t.phoneLabel}
                    </label>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <div className="relative flex-1">
                        <input
                          id="booking-field-phone"
                          type="tel"
                          value={phoneInput}
                          onChange={(e) => handlePhoneInputChange(e.target.value)}
                          placeholder={t.phonePlaceholder}
                          disabled={isPhoneVerified}
                          className={`w-full bg-[#080E0A] rounded-xl px-4 py-3 text-base sm:text-sm text-white focus:outline-none transition-all ${
                            isPhoneVerified
                              ? 'border border-[#22C55E] bg-[#09150C] text-[#86EFAC]'
                              : validationError?.field === 'phone'
                              ? 'border-2 border-red-500 bg-red-950/20'
                              : 'border border-[#203926] focus:border-[#22C55E]'
                          }`}
                        />
                      </div>

                      {!isPhoneVerified && (
                        <button
                          type="button"
                          onClick={() => handleSendSmsCode(Boolean(smsSentNotice))}
                          disabled={isSendingCode || cooldownSeconds > 0}
                          className="px-4 py-3 rounded-xl bg-[#22C55E] hover:bg-[#1EA750] disabled:bg-[#183620] disabled:text-[#6B7280] text-black font-bold text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 cursor-pointer shadow-md shrink-0"
                        >
                          {isSendingCode ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              <span>{t.btnSending}</span>
                            </>
                          ) : cooldownSeconds > 0 ? (
                            <span>{cooldownSeconds}s</span>
                          ) : smsSentNotice ? (
                            <span>{t.btnResendCode}</span>
                          ) : (
                            <span>{t.btnSendCode}</span>
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* SMS Sent Notice */}
                  {smsSentNotice && !isPhoneVerified && (
                    <div className="p-3 rounded-lg bg-[#122616] border border-[#22C55E]/40 text-xs text-[#86EFAC] flex items-center justify-between gap-2">
                      <span>{smsSentNotice}</span>
                      {cooldownSeconds > 0 && (
                        <span className="text-[10px] font-mono text-[#9CA3AF]">
                          {cooldownSeconds}s
                        </span>
                      )}
                    </div>
                  )}

                  {/* OTP Code Entry Block */}
                  {smsSentNotice && !isPhoneVerified && (
                    <div className="pt-3 border-t border-[#1A2E1E] space-y-3">
                      <div>
                        <label className="block text-xs font-mono font-bold text-[#D1D5DB] mb-1.5 uppercase">
                          {t.codeLabel}
                        </label>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            id="booking-field-code"
                            type="text"
                            maxLength={6}
                            value={smsCodeInput}
                            onChange={(e) => {
                              setSmsCodeInput(e.target.value);
                              if (validationError?.field === 'smsCode') setValidationError(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleVerifySmsCode();
                              }
                            }}
                            placeholder={t.codePlaceholder}
                            className={`w-full bg-[#080E0A] rounded-xl px-4 py-3 text-base sm:text-sm text-white font-mono tracking-widest focus:outline-none transition-all ${
                              validationError?.field === 'smsCode'
                                ? 'border-2 border-red-500 bg-red-950/20'
                                : 'border border-[#203926] focus:border-[#22C55E]'
                            }`}
                          />
                          <button
                            type="button"
                            onClick={handleVerifySmsCode}
                            disabled={isVerifyingCode || !smsCodeInput.trim()}
                            className="px-5 py-3 rounded-xl bg-[#22C55E] hover:bg-[#1EA750] disabled:bg-[#183620] disabled:text-[#6B7280] text-black font-bold text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 cursor-pointer shadow-md shrink-0"
                          >
                            {isVerifyingCode ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                <span>{t.btnVerifying}</span>
                              </>
                            ) : (
                              <>
                                <CheckCircle2 className="w-4 h-4" />
                                <span>{t.btnVerifyCode}</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Verified Badge */}
                  {isPhoneVerified && (
                    <div className="p-3 rounded-lg bg-[#14331C] border border-[#22C55E] flex items-center justify-between text-xs text-[#86EFAC] font-bold">
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-[#22C55E]" />
                        <span>{t.verifiedBadge}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setIsPhoneVerified(false);
                          setSmsVerificationToken('');
                          setSmsSentNotice(null);
                          setSmsCodeInput('');
                          setFormData(prev => ({ ...prev, smsVerificationToken: '' }));
                        }}
                        className="text-[10px] text-[#9CA3AF] hover:text-white underline cursor-pointer"
                      >
                        Modifier le numéro
                      </button>
                    </div>
                  )}

                  {/* Fallback contact & Square portal option when SMS verification has an error */}
                  {(validationError?.field === 'phone' || validationError?.field === 'smsCode') && (
                    <div className="p-3 rounded-xl bg-[#0D1A10] border border-[#22C55E]/30 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <a
                        href={`tel:${DYNASTIE_INFO.phones[0].raw}`}
                        className="inline-flex items-center gap-1.5 font-mono font-bold text-[#86EFAC] hover:underline"
                      >
                        <Phone className="w-3.5 h-3.5 text-[#22C55E]" />
                        <span>Max: 873-657-5102</span>
                      </a>
                      <button
                        type="button"
                        onClick={handleOpenSquareFallback}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-black font-bold text-[11px] cursor-pointer transition-colors"
                      >
                        <span>{t.btnFallbackSquare}</span>
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Loyalty summary display if customer exists */}
              {loyaltySummary && isPhoneVerified && (
                <div className="p-4 rounded-xl bg-gradient-to-br from-[#0F2615] to-[#0A160D] border border-[#22C55E]/40 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Gift className="w-4 h-4 text-[#FACC15]" />
                      <span className="text-xs font-bold text-white uppercase">{t.loyaltyTitle}</span>
                    </div>
                    <span className="text-xs font-mono font-bold text-[#86EFAC]">
                      {t.loyaltyProgress(loyaltySummary.completedBookingsCount, loyaltySummary.nextRewardAt || 3)}
                    </span>
                  </div>

                  {loyaltySummary.unlockedRewards && loyaltySummary.unlockedRewards.length > 0 && (
                    <div className="pt-2 border-t border-[#1C3A22] space-y-1.5">
                      <div className="text-[11px] font-bold text-[#FACC15]">{t.availableRewardsHeading}</div>
                      {loyaltySummary.unlockedRewards.map((reward: any) => {
                        const isApplied = selectedLoyaltyReward?.id === reward.id;
                        return (
                          <div key={reward.id} className="p-2.5 rounded-lg bg-[#071209] border border-[#1E3E25] flex items-center justify-between gap-2">
                            <div>
                              <div className="text-xs font-bold text-white">{reward.title[currentLang] || reward.title.fr}</div>
                              <div className="text-[10px] text-[#9CA3AF]">{reward.description[currentLang] || reward.description.fr}</div>
                            </div>
                            <button
                              type="button"
                              onClick={() => setSelectedLoyaltyReward(isApplied ? null : reward)}
                              className={`px-2.5 py-1 rounded text-[11px] font-bold transition-all cursor-pointer ${
                                isApplied
                                  ? 'bg-[#22C55E] text-black'
                                  : 'bg-[#152B1B] text-[#86EFAC] hover:bg-[#1E3E25]'
                              }`}
                            >
                              {isApplied ? t.rewardAppliedBadge : t.applyRewardBtn}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ================= STEP 2: NAME/EMAIL & ADDRESS / POSTAL CODE ================= */}
          {step === 2 && (
            <div className="space-y-5">
              
              {/* Name & Email Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-mono font-bold text-[#D1D5DB] mb-1.5 uppercase">
                    {t.nameLabel}
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-[#9CA3AF]">
                      <User className="w-4 h-4" />
                    </div>
                    <input
                      id="booking-field-name"
                      type="text"
                      value={clientName}
                      onChange={(e) => {
                        setClientName(e.target.value);
                        if (validationError?.field === 'clientName') setValidationError(null);
                      }}
                      placeholder={t.namePlaceholder}
                      className={`w-full bg-[#080E0A] rounded-xl pl-9 pr-3 py-3 text-base sm:text-sm text-white focus:outline-none transition-all ${
                        validationError?.field === 'clientName'
                          ? 'border-2 border-red-500 bg-red-950/20'
                          : 'border border-[#203926] focus:border-[#22C55E]'
                      }`}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-mono font-bold text-[#D1D5DB] mb-1.5 uppercase">
                    {t.emailLabel}
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-[#9CA3AF]">
                      <Mail className="w-4 h-4" />
                    </div>
                    <input
                      id="booking-field-email"
                      type="email"
                      value={clientEmail}
                      onChange={(e) => setClientEmail(e.target.value)}
                      placeholder={t.emailPlaceholder}
                      className="w-full bg-[#080E0A] rounded-xl pl-9 pr-3 py-3 text-base sm:text-sm text-white border border-[#203926] focus:border-[#22C55E] focus:outline-none transition-all"
                    />
                  </div>
                </div>
              </div>

              {/* Google Maps Address Autocomplete Field */}
              <div className="relative z-30" id="booking-field-address-container">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-mono font-bold text-[#D1D5DB] uppercase">
                    {t.addressLabel}
                  </label>
                  {isAddressConfirmed && formData.addressValidated && (
                    <span className="text-[10px] font-mono text-[#86EFAC] bg-[#14301B] px-2 py-0.5 rounded border border-[#22C55E]/40 flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3 text-[#22C55E]" />
                      <span>Adresse validée Google Places</span>
                    </span>
                  )}
                </div>

                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-[#22C55E]">
                    <MapPin className="w-4 h-4" />
                  </div>
                  <input
                    id="booking-field-address"
                    type="text"
                    value={addressInput}
                    onChange={handleAddressInputChange}
                    onFocus={() => {
                      if (addressSuggestions.length > 0) setShowSuggestionsDropdown(true);
                    }}
                    onBlur={() => {
                      setTimeout(() => setShowSuggestionsDropdown(false), 300);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        if (addressSuggestions.length > 0) {
                          handleSelectAddressSuggestion(addressSuggestions[0]);
                        }
                      }
                    }}
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    data-lpignore="true"
                    data-form-type="other"
                    placeholder={t.addressPlaceholder}
                    className={`w-full bg-[#080E0A] rounded-xl pl-10 pr-10 py-3 text-base sm:text-sm text-white focus:outline-none transition-all ${
                      validationError?.field === 'serviceAddress'
                        ? 'border-2 border-red-500 bg-red-950/20'
                        : isAddressConfirmed
                        ? 'border border-[#22C55E] bg-[#09150C]'
                        : 'border border-[#203926] focus:border-[#22C55E]'
                    }`}
                  />
                  {isSearchingAddress && (
                    <div className="absolute inset-y-0 right-0 pr-3.5 flex items-center pointer-events-none">
                      <Loader2 className="w-4 h-4 text-[#22C55E] animate-spin" />
                    </div>
                  )}
                </div>

                {/* Google Places Dropdown */}
                {showSuggestionsDropdown && addressSuggestions.length > 0 && (
                  <div
                    id="booking-field-address-dropdown"
                    className="absolute z-50 top-full left-0 right-0 mt-1.5 bg-[#0D1810] border-2 border-[#22C55E] rounded-xl shadow-2xl overflow-hidden max-h-60 overflow-y-auto pointer-events-auto"
                    style={{ isolation: 'isolate' }}
                  >
                    <div className="px-3 py-1.5 bg-[#08120A] border-b border-[#1A2E1E] text-[10px] font-mono font-bold text-[#86EFAC] flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <MapPin className="w-3 h-3 text-[#22C55E]" />
                        <span>SUGGESTIONS GOOGLE PLACES</span>
                      </div>
                      <span className="text-gray-400 font-normal text-[9px]">Sélectionnez votre adresse</span>
                    </div>
                    {addressSuggestions.map((sug) => (
                      <button
                        key={sug.placeId}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          handleSelectAddressSuggestion(sug);
                        }}
                        onClick={() => handleSelectAddressSuggestion(sug)}
                        className="w-full px-4 py-3 text-left text-xs text-[#D1D5DB] hover:bg-[#152D1B] hover:text-white transition-colors flex items-start gap-2.5 border-b border-[#1A2E1E] last:border-0 cursor-pointer min-h-[44px]"
                      >
                        <MapPin className="w-4 h-4 text-[#22C55E] shrink-0 mt-0.5" />
                        <div className="flex-1 min-w-0">
                          <div className="font-bold text-white truncate text-sm">{sug.mainText}</div>
                          <div className="text-[11px] text-[#9CA3AF] truncate">{sug.secondaryText}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Postal Code Field (Populated from Google or entered manually) */}
              <div className="p-4 rounded-xl bg-[#09140C] border border-[#1B3220] space-y-2">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-mono font-bold text-[#D1D5DB] uppercase">
                    {t.postalCodeLabel}
                  </label>
                  {postalCodeInput && validateCanadianPostalCode(postalCodeInput) && (
                    <span className="text-[10px] font-mono text-[#86EFAC] bg-[#14301B] px-2 py-0.5 rounded border border-[#22C55E]/40 flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3 text-[#22C55E]" />
                      <span>Code postal validé</span>
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <input
                    id="booking-field-postal"
                    type="text"
                    maxLength={7}
                    value={postalCodeInput}
                    onChange={handlePostalCodeChange}
                    onBlur={handlePostalCodeBlur}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handlePostalCodeBlur();
                        if (validateStep(2)) {
                          handleNext();
                        }
                      }
                    }}
                    placeholder={t.postalCodePlaceholder}
                    className={`w-40 bg-[#080E0A] rounded-xl px-4 py-2.5 text-base sm:text-sm text-white font-mono uppercase focus:outline-none transition-all ${
                      validationError?.field === 'postalCode' || postalCodeErrorNotice
                        ? 'border-2 border-red-500 bg-red-950/20'
                        : postalCodeInput && validateCanadianPostalCode(postalCodeInput)
                        ? 'border border-[#22C55E] bg-[#0A1A0E] text-[#86EFAC]'
                        : 'border border-[#203926] focus:border-[#22C55E]'
                    }`}
                  />
                  <span className="text-[11px] text-[#9CA3AF]">
                    Format canadien normalisé : <span className="font-mono text-white">A1A 1A1</span>
                  </span>
                </div>

                {postalCodeErrorNotice && (
                  <p className="text-[11px] text-[#EF4444] font-medium">
                    {postalCodeErrorNotice}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* ================= STEP 3: PRESTATIONS & DATE / TIME ================= */}
          {step === 3 && (
            <div className="space-y-6">

              {/* Selected Services / Cart List */}
              <div
                id="booking-field-cart"
                className={`space-y-3 p-4 rounded-xl border transition-all ${
                  validationError?.field === 'cart'
                    ? 'border-2 border-red-500 bg-red-950/20'
                    : 'bg-[#0D1810] border-[#1C3221]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-mono font-bold text-[#D1D5DB] uppercase tracking-wider flex items-center gap-2">
                    <ShoppingBag className="w-4 h-4 text-[#22C55E]" />
                    <span>Prestations dans votre panier ({cart.items.length})</span>
                  </h4>

                  {!WINTER_MODE && isAutoPromoActive() && hasAutoInCart && (
                    <span className="text-[10px] font-mono font-bold bg-[#DC2626]/20 text-[#FCA5A5] border border-[#DC2626]/40 px-2 py-0.5 rounded-full flex items-center gap-1">
                      <Flame className="w-3 h-3 text-[#F97316]" />
                      <span>{AUTO_LAUNCH_PROMO.badgeText[currentLang] || AUTO_LAUNCH_PROMO.badgeText.fr}</span>
                    </span>
                  )}
                </div>

                {cart.items.length === 0 ? (
                  <div className="py-6 text-center text-xs text-[#9CA3AF]">
                    Aucune prestation dans le panier. Ajoutez un service ci-dessous.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {cart.items.map((item) => {
                      const isAuto = item.category === 'auto';
                      const isCarpetArea = item.id === 'carpet_sqft';
                      return (
                        <div
                          key={item.id}
                          className="p-3 rounded-lg bg-[#09110B] border border-[#1A2E1E] flex items-center justify-between gap-3"
                        >
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold text-white truncate">
                                {item.name[currentLang] || item.name.fr}
                              </span>
                              {!WINTER_MODE && isAuto && isAutoPromoActive() && (
                                <span className="text-[9px] font-mono font-bold bg-[#22C55E]/20 text-[#86EFAC] px-1.5 py-0.2 rounded">
                                  -20 $ PROMO
                                </span>
                              )}
                            </div>
                            {item.details && (
                              <div className="text-[10px] text-[#9CA3AF]">
                                {item.details[currentLang] || item.details.fr}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-3">
                            {!isCarpetArea && !isAuto && (
                              <div className="flex items-center bg-[#050A06] border border-[#1A2E1E] rounded-lg">
                                <button
                                  type="button"
                                  onClick={() => handleQuantityChange(item.id, -1)}
                                  className="px-2 py-1 text-xs text-[#9CA3AF] hover:text-white transition-colors cursor-pointer"
                                >
                                  -
                                </button>
                                <span className="px-2 text-xs font-mono font-bold text-white">
                                  {item.quantity}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleQuantityChange(item.id, 1)}
                                  className="px-2 py-1 text-xs text-[#9CA3AF] hover:text-white transition-colors cursor-pointer"
                                >
                                  +
                                </button>
                              </div>
                            )}

                            <div className="text-right min-w-[60px]">
                              <span className="text-xs font-mono font-black text-[#22C55E]">
                                {item.totalPrice % 1 === 0 ? item.totalPrice : item.totalPrice.toFixed(2)} $ CAD
                              </span>
                            </div>

                            <button
                              type="button"
                              onClick={() => handleRemoveItem(item.id)}
                              className="p-1 text-[#6B7280] hover:text-[#EF4444] transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Quick Add services picker */}
                <div className="pt-3 border-t border-[#1A2E1E] space-y-2">
                  <span className="text-[10px] uppercase font-mono font-bold text-[#9CA3AF] block">
                    Ajouter d'autres prestations en 1 clic :
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {FURNITURE_SERVICES.slice(0, 3).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => handleToggleServiceItem(f, 'furniture')}
                        className="px-2.5 py-1 rounded-lg bg-[#08120A] border border-[#1E3623] hover:border-[#22C55E] text-[11px] text-[#D1D5DB] hover:text-white transition-colors cursor-pointer"
                      >
                        + {f.name[currentLang] || f.name.fr} ({f.price} $)
                      </button>
                    ))}
                    {(WINTER_MODE ? EXTRA_SERVICES.filter(e => e.id !== 'child_seat' && e.id !== 'heavy_dirt') : EXTRA_SERVICES).map((extra) => {
                      const isAdded = cart.items.some(it => it.id === extra.id);
                      const durBadge = `+${calculateDynamicDuration(extra.price, workerCount).formatted[currentLang]}`;
                      return (
                        <button
                          key={extra.id}
                          type="button"
                          onClick={() => handleToggleExtraOption(extra.id)}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] transition-colors cursor-pointer flex items-center gap-1.5 ${
                            isAdded
                              ? 'bg-[#16A34A] border-[#22C55E] text-white font-bold shadow-xs'
                              : 'bg-[#08120A] border-[#1E3623] hover:border-[#22C55E] text-[#D1D5DB] hover:text-white'
                          }`}
                        >
                          <span>{isAdded ? '✓' : '+'}</span>
                          <span>{extra.name[currentLang] || extra.name.fr}</span>
                          <span className="font-mono opacity-90">({extra.price} $ · {durBadge})</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Cart Pricing Breakdown */}
                <div className="pt-3 border-t border-[#1A2E1E] space-y-2 text-xs font-mono">
                  <div className="flex justify-between text-[#9CA3AF]">
                    <span>{t.subtotalLabel}</span>
                    <span>{cart.subtotal % 1 === 0 ? cart.subtotal : cart.subtotal.toFixed(2)} $ CAD</span>
                  </div>

                  {cart.minimumAdjustment > 0 && (
                    <div className="flex justify-between text-[#FACC15]">
                      <span>
                        {currentLang === 'en'
                          ? 'Minimum mobile service adjustment :'
                          : currentLang === 'ua'
                          ? 'Мінімальне замовлення виїзду :'
                          : 'Ajustement minimum de déplacement :'}
                      </span>
                      <span>+{cart.minimumAdjustment.toFixed(2)} $ CAD</span>
                    </div>
                  )}

                  <div className="flex justify-between text-[#9CA3AF]">
                    <span>{currentLang === 'fr' ? 'Durée totale estimée :' : currentLang === 'ua' ? 'Орієнтовний час :' : 'Estimated duration :'}</span>
                    <span className="text-[#22C55E] font-bold">{cart.estimatedDuration[currentLang] || cart.estimatedDuration.fr}</span>
                  </div>

                  {selectedLoyaltyReward && loyaltyCreditDiscount > 0 && (
                    <div className="flex justify-between text-[#22C55E] font-bold">
                      <span>{t.loyaltyCreditLabel}</span>
                      <span>-{loyaltyCreditDiscount} $ CAD</span>
                    </div>
                  )}

                  <div className="flex justify-between text-base font-black text-white pt-2 border-t border-[#1A2E1E]">
                    <span>{t.totalEstimated}</span>
                    <span className="text-[#22C55E]">
                      {finalAdjustedTotal % 1 === 0 ? finalAdjustedTotal : finalAdjustedTotal.toFixed(2)} $ CAD
                    </span>
                  </div>
                </div>
              </div>

              {/* Mandatory Vehicle Details when Auto or Truck is in cart */}
              {!WINTER_MODE && (hasAutoInCart || hasTruckInCart || ['auto', 'suv', 'truck_van', 'heavy_truck', 'rv'].includes(vehicleCategoryInput)) && (
                <div className="p-4 rounded-xl bg-[#0C1A10] border border-[#1E3E25] space-y-3.5">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-mono font-bold text-[#86EFAC] uppercase tracking-wider flex items-center gap-2">
                      <Car className="w-4 h-4 text-[#22C55E]" />
                      <span>
                        {currentLang === 'fr' 
                          ? 'Informations obligatoires sur le véhicule' 
                          : currentLang === 'ua'
                          ? 'Обовʼязкова інформація про авто'
                          : 'Mandatory Vehicle Information'}
                      </span>
                    </h4>
                    <span className="text-[10px] text-red-400 font-mono font-bold">* Requis</span>
                  </div>

                  {/* 1. Category / Type */}
                  <div>
                    <label className="block text-[11px] font-mono font-bold text-[#D1D5DB] mb-1.5 uppercase">
                      {currentLang === 'fr' ? '1. Catégorie de véhicule *' : currentLang === 'ua' ? '1. Категорія авто *' : '1. Vehicle Category *'}
                    </label>
                    <div className="grid grid-cols-3 gap-2 text-xs">
                      {[
                        { id: 'auto', label: currentLang === 'fr' ? 'Auto / Berline' : currentLang === 'ua' ? 'Легкове / Седан' : 'Sedan' },
                        { id: 'suv', label: currentLang === 'fr' ? 'VUS / SUV' : currentLang === 'ua' ? 'Кросовер / VUS' : 'SUV' },
                        { id: 'truck_van', label: currentLang === 'fr' ? 'Camionnette / Van' : currentLang === 'ua' ? 'Пікап / Вен' : 'Pickup / Van' }
                      ].map(cat => (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setVehicleCategoryInput(cat.id as any)}
                          className={`py-2 px-2 rounded-lg border text-center transition-all cursor-pointer font-bold text-[11px] sm:text-xs truncate ${
                            vehicleCategoryInput === cat.id
                              ? 'bg-[#1C3E25] border-[#22C55E] text-[#86EFAC]'
                              : 'bg-[#080E0A] border-[#1E3823] text-gray-400 hover:text-white'
                          }`}
                        >
                          {cat.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 2. Make, Model, Year */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {/* Make */}
                    <div>
                      <label className="block text-[11px] font-mono font-bold text-[#D1D5DB] mb-1 uppercase">
                        {currentLang === 'fr' ? '2. Marque *' : currentLang === 'ua' ? '2. Марка авто *' : '2. Make *'}
                      </label>
                      <input
                        id="booking-field-vehicle-make"
                        type="text"
                        value={vehicleMakeInput}
                        onChange={(e) => {
                          setVehicleMakeInput(e.target.value);
                          if (validationError?.field === 'vehicleMake') setValidationError(null);
                        }}
                        placeholder="ex: Toyota, Honda, Ford"
                        className={`w-full bg-[#080E0A] rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none transition-all ${
                          validationError?.field === 'vehicleMake'
                            ? 'border-2 border-red-500 bg-red-950/20'
                            : 'border border-[#203926] focus:border-[#22C55E]'
                        }`}
                      />
                    </div>

                    {/* Model */}
                    <div>
                      <label className="block text-[11px] font-mono font-bold text-[#D1D5DB] mb-1 uppercase">
                        {currentLang === 'fr' ? '3. Modèle *' : currentLang === 'ua' ? '3. Модель *' : '3. Model *'}
                      </label>
                      <input
                        id="booking-field-vehicle-model"
                        type="text"
                        value={vehicleModelInput}
                        onChange={(e) => {
                          setVehicleModelInput(e.target.value);
                          if (validationError?.field === 'vehicleModel') setValidationError(null);
                        }}
                        placeholder="ex: RAV4, Civic, F-150"
                        className={`w-full bg-[#080E0A] rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none transition-all ${
                          validationError?.field === 'vehicleModel'
                            ? 'border-2 border-red-500 bg-red-950/20'
                            : 'border border-[#203926] focus:border-[#22C55E]'
                        }`}
                      />
                    </div>

                    {/* Year */}
                    <div>
                      <label className="block text-[11px] font-mono font-bold text-[#D1D5DB] mb-1 uppercase">
                        {currentLang === 'fr' ? '4. Année *' : currentLang === 'ua' ? '4. Рік випуску *' : '4. Year *'}
                      </label>
                      <input
                        id="booking-field-vehicle-year"
                        type="text"
                        maxLength={4}
                        value={vehicleYearInput}
                        onChange={(e) => {
                          setVehicleYearInput(e.target.value.replace(/\D/g, ''));
                          if (validationError?.field === 'vehicleYear') setValidationError(null);
                        }}
                        placeholder="ex: 2022"
                        className={`w-full bg-[#080E0A] rounded-xl px-3.5 py-2.5 text-sm text-white font-mono focus:outline-none transition-all ${
                          validationError?.field === 'vehicleYear'
                            ? 'border-2 border-red-500 bg-red-950/20'
                            : 'border border-[#203926] focus:border-[#22C55E]'
                        }`}
                      />
                    </div>
                  </div>
                </div>
              )}

              {hasFurnitureInCart && (
                <div>
                  <label className="block text-xs font-mono font-bold text-[#D1D5DB] mb-1.5 uppercase">
                    Description du meuble (Type, tissu, nombre de places) *
                  </label>
                  <input
                    id="booking-field-furniture-desc"
                    type="text"
                    value={furnitureDescInput}
                    onChange={(e) => {
                      setFurnitureDescInput(e.target.value);
                      if (validationError?.field === 'furnitureDesc') setValidationError(null);
                    }}
                    placeholder="ex: Divan sectionnel en L, tissu microfibre gris"
                    className="w-full bg-[#080E0A] rounded-xl px-4 py-2.5 text-sm text-white border border-[#203926] focus:border-[#22C55E] focus:outline-none"
                  />
                </div>
              )}

              {hasCarpetInCart && (
                <div>
                  <label className="block text-xs font-mono font-bold text-[#D1D5DB] mb-1.5 uppercase">
                    Description du tapis (Dimensions approx, laine/synthétique) *
                  </label>
                  <input
                    id="booking-field-carpet-desc"
                    type="text"
                    value={carpetDescInput}
                    onChange={(e) => {
                      setCarpetDescInput(e.target.value);
                      if (validationError?.field === 'carpetDesc') setValidationError(null);
                    }}
                    placeholder="ex: Tapis de salon 8x10 pieds, poils courts"
                    className="w-full bg-[#080E0A] rounded-xl px-4 py-2.5 text-sm text-white border border-[#203926] focus:border-[#22C55E] focus:outline-none"
                  />
                </div>
              )}

              {hasMattressInCart && (
                <div>
                  <label className="block text-xs font-mono font-bold text-[#D1D5DB] mb-1.5 uppercase">
                    Taille et faces du matelas *
                  </label>
                  <input
                    id="booking-field-mattress-desc"
                    type="text"
                    value={mattressDescInput}
                    onChange={(e) => {
                      setMattressDescInput(e.target.value);
                      if (validationError?.field === 'mattressDesc') setValidationError(null);
                    }}
                    placeholder="ex: Matelas Queen, nettoyage 2 côtés"
                    className="w-full bg-[#080E0A] rounded-xl px-4 py-2.5 text-sm text-white border border-[#203926] focus:border-[#22C55E] focus:outline-none"
                  />
                </div>
              )}

              {hasTruckInCart && (
                <div>
                  <label className="block text-xs font-mono font-bold text-[#D1D5DB] mb-1.5 uppercase">
                    Description du camion lourd ou VR *
                  </label>
                  <input
                    id="booking-field-truck-desc"
                    type="text"
                    value={truckDescInput}
                    onChange={(e) => {
                      setTruckDescInput(e.target.value);
                      if (validationError?.field === 'truckDesc') setValidationError(null);
                    }}
                    placeholder="ex: Tracteur routier Kenworth T680, cabine couchette"
                    className="w-full bg-[#080E0A] rounded-xl px-4 py-2.5 text-sm text-white border border-[#203926] focus:border-[#22C55E] focus:outline-none"
                  />
                </div>
              )}

              {/* Date & Time Slot Selection or Custom Scheduling Coordination */}
              <div className="space-y-4">
                {exceedsOverallSingleDay ? (
                  <div
                    id="booking-field-custom-schedule"
                    className="p-4 rounded-xl bg-amber-950/35 border-2 border-amber-400/60 text-xs text-amber-100 space-y-3"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <h4 className="text-sm font-bold text-amber-200">
                          {currentLang === 'en'
                            ? 'Custom Multi-Day Scheduling Required'
                            : currentLang === 'ua'
                            ? 'Потрібне індивідуальне планування графіка'
                            : 'Planification personnalisée requise'}
                        </h4>
                        <p className="text-xs text-amber-100/90 leading-relaxed">
                          {currentLang === 'en'
                            ? `Your selection totals ${cart.estimatedDuration.en}, which exceeds single-day hours (max 13 hrs). We cannot squeeze this into one Square slot cleanly.`
                            : currentLang === 'ua'
                            ? `Обрані послуги триватимуть ${cart.estimatedDuration.ua}, що перевищує ліміт одного робочого дня (макс. 13 год).`
                            : `Vos prestations représentent une durée totale de ${cart.estimatedDuration.fr}, ce qui dépasse la capacité d'une seule journée (13 h max).`}
                        </p>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-amber-500/30 space-y-2">
                      <p className="text-[11px] text-amber-100/80">
                        {currentLang === 'en'
                          ? 'Or coordinate custom dates directly with Max (your full itemized cart transfers automatically via SMS):'
                          : currentLang === 'ua'
                          ? 'Або узгодьте індивідуальний графік безпосередньо з Максом (список послуг та тривалість передаються в SMS):'
                          : 'Ou coordonnez un horaire sur mesure directement avec Max (votre panier détaillé est transmis par SMS) :'}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={`tel:${DYNASTIE_INFO.phones[0].raw}`}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0D1A10] border border-[#22C55E]/40 text-[#86EFAC] font-mono font-bold text-xs"
                        >
                          <Phone className="w-3.5 h-3.5 text-[#22C55E]" />
                          <span>873-657-5102</span>
                        </a>
                        <button
                          type="button"
                          onClick={handleSendSms}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#142A1A] border border-[#22C55E]/50 hover:border-[#22C55E] text-[#86EFAC] font-bold text-xs cursor-pointer transition-colors"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>{t.btnSmsMax}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                      {/* 1. Visual Calendar Picker */}
                      <div>
                        <label className="block text-xs font-mono font-bold text-[#D1D5DB] mb-1.5 uppercase">
                          {t.dateLabel}
                        </label>
                        <VisualDatePicker
                          id="booking-field-date"
                          selectedDate={formData.preferredDate}
                          onSelectDate={handleDateSelect}
                          hasError={validationError?.field === 'preferredDate'}
                        />
                        {validationError?.field === 'preferredDate' && (
                          <p className="text-red-400 text-xs mt-1 font-medium">{validationError.message}</p>
                        )}
                      </div>

                      {/* 2. Real Square Availability Time Slot Selector */}
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label className="block text-xs font-mono font-bold text-[#D1D5DB] uppercase">
                            {t.timeSlotLabel}
                          </label>
                          {isLoadingSquareAvailability && (
                            <span className="text-[11px] text-[#22C55E] flex items-center gap-1 font-mono">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#22C55E] animate-ping" />
                              Square direct...
                            </span>
                          )}
                        </div>

                        {!formData.preferredDate ? (
                          <div className="p-3 rounded-xl bg-[#080E0A] border border-[#203926] text-xs text-gray-400 flex items-center gap-2">
                            <Clock className="w-4 h-4 text-gray-500 shrink-0" />
                            <span>
                              {currentLang === 'en'
                                ? 'Select a date on the calendar first.'
                                : currentLang === 'ua'
                                ? 'Спочатку оберіть дату в календарі.'
                                : "Sélectionnez d'abord une date sur le calendrier."}
                            </span>
                          </div>
                        ) : isLoadingSquareAvailability ? (
                          <div className="p-3 rounded-xl bg-[#0F2013] border border-[#22C55E]/40 text-xs text-[#86EFAC] flex items-center gap-2.5">
                            <div className="w-3.5 h-3.5 border-2 border-[#22C55E] border-t-transparent rounded-full animate-spin shrink-0" />
                            <span>
                              {currentLang === 'en'
                                ? `Checking Square slots for ${cart.estimatedDuration.en}...`
                                : currentLang === 'ua'
                                ? `Перевірка вільних слотів Square на ${cart.estimatedDuration.ua}...`
                                : `Recherche des créneaux Square pour ${cart.estimatedDuration.fr}...`}
                            </span>
                          </div>
                        ) : (squareAvailabilityChecked && squareAvailableSlots.length === 0) || exceedsSelectedDayCapacity ? (
                          <div className="p-3.5 rounded-xl bg-red-950/30 border border-red-500/50 text-xs text-red-200 space-y-2.5">
                            <p className="font-semibold text-red-300">
                              ⚠️ {squareAvailabilityNotice ||
                                (currentLang === 'en'
                                  ? 'No available time slots fit this duration on the selected date.'
                                  : currentLang === 'ua'
                                  ? 'На обрану дату немає вільного вікна для цієї тривалості.'
                                  : 'Aucun créneau disponible ne convient à cette durée pour cette date.')}
                            </p>
                            <p className="text-[11px] text-gray-300">
                              {currentLang === 'en'
                                ? 'Choose a weekend/Friday date with longer hours, or coordinate by phone/SMS:'
                                : currentLang === 'ua'
                                ? 'Оберіть іншу дату (наприклад пʼятницю або вихідні) чи узгодьте час по телефону/SMS:'
                                : 'Choisissez un autre jour (ex. vendredi ou week-end avec plus d’heures) ou contactez-nous :'}
                            </p>
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <a
                                href={`tel:${DYNASTIE_INFO.phones[0].raw}`}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0D1A10] border border-[#22C55E]/40 text-[#86EFAC] font-mono font-bold text-[11px]"
                              >
                                <Phone className="w-3.5 h-3.5 text-[#22C55E]" />
                                <span>873-657-5102</span>
                              </a>
                              <button
                                type="button"
                                onClick={handleSendSms}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#142A1A] border border-[#22C55E]/50 text-[#86EFAC] font-bold text-[11px] cursor-pointer transition-colors"
                              >
                                <MessageSquare className="w-3.5 h-3.5" />
                                <span>{t.btnSmsMax}</span>
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {/* Interactive pills of real Square slots */}
                            <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 max-h-36 overflow-y-auto p-1.5 bg-[#080E0A] rounded-xl border border-[#203926]">
                              {squareAvailableSlots.map(slot => (
                                <button
                                  key={slot.value}
                                  type="button"
                                  onClick={() => {
                                    setFormData(prev => ({ ...prev, preferredTimeSlot: slot.value }));
                                    if (validationError?.field === 'preferredTimeSlot') setValidationError(null);
                                  }}
                                  className={`py-2 px-1.5 rounded-lg text-xs font-mono font-bold transition-all cursor-pointer text-center ${
                                    formData.preferredTimeSlot === slot.value
                                      ? 'bg-[#22C55E] text-black shadow-md shadow-[#22C55E]/40 scale-105 z-10'
                                      : 'bg-[#101D14] text-gray-200 hover:bg-[#1A3322] hover:text-white border border-[#203926]/60'
                                  }`}
                                >
                                  {slot.label}
                                </button>
                              ))}
                            </div>

                            {/* Synchronized accessible select dropdown */}
                            <div className="relative">
                              <select
                                id="booking-field-timeslot"
                                value={formData.preferredTimeSlot}
                                onChange={(e) => {
                                  setFormData(prev => ({ ...prev, preferredTimeSlot: e.target.value }));
                                  if (validationError?.field === 'preferredTimeSlot') setValidationError(null);
                                }}
                                className={`w-full bg-[#080E0A] rounded-xl px-3 py-2 text-xs text-white border transition-all ${
                                  validationError?.field === 'preferredTimeSlot'
                                    ? 'border-2 border-red-500 bg-red-950/20'
                                    : 'border border-[#203926] focus:border-[#22C55E]'
                                }`}
                              >
                                <option value="">-- Choisir un créneau horaire --</option>
                                {squareAvailableSlots.map(slot => (
                                  <option key={slot.value} value={slot.value}>
                                    {slot.label} (Heure locale Québec)
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="flex items-center justify-between text-[11px] text-[#86EFAC] px-1">
                              <span className="flex items-center gap-1.5">
                                <span className="w-1.5 h-1.5 rounded-full bg-[#22C55E]" />
                                {squareAvailableSlots.length} créneaux disponibles ({cart.estimatedDuration[currentLang] || cart.estimatedDuration.fr})
                              </span>
                              <span className="text-gray-400 font-mono">
                                {formData.preferredTimeSlot ? `Sélectionné : ${formData.preferredTimeSlot}` : ''}
                              </span>
                            </div>
                          </div>
                        )}

                        {validationError?.field === 'preferredTimeSlot' && (
                          <p className="text-red-400 text-xs mt-1 font-medium">{validationError.message}</p>
                        )}
                      </div>
                    </div>

                    {/* Availability Notice Banner */}
                    {formData.preferredDate && squareAvailableSlots.length > 0 && (
                      <div className="flex items-center gap-2 p-2.5 rounded-lg bg-[#0F2013] border border-[#22C55E]/40 text-xs text-[#86EFAC]">
                        <Clock className="w-4 h-4 text-[#22C55E] shrink-0" />
                        <span>
                          📅 Disponibilités Square confirmées pour le {formData.preferredDate} ({squareAvailableSlots.length} créneaux compatibles avec {cart.estimatedDuration[currentLang] || cart.estimatedDuration.fr}).
                        </span>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Optional booking photos */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <label className="block text-xs font-mono font-bold text-[#D1D5DB] uppercase">
                      {currentLang === 'fr' ? 'Photos (facultatif)' : currentLang === 'ua' ? 'Фото (необов’язково)' : 'Photos (optional)'}
                    </label>
                    <p className="text-[11px] text-[#9CA3AF] mt-1">
                      {WINTER_MODE
                        ? (currentLang === 'fr' ? 'Ajoutez jusqu’à 5 photos des taches, du tapis, du sofa ou du matelas.' : currentLang === 'ua' ? 'Додайте до 5 фото плям, килима, дивана або матраца.' : 'Add up to 5 photos of stains, carpet, sofa or mattress.')
                        : (currentLang === 'fr' ? 'Ajoutez jusqu’à 5 photos des taches, du tapis, du sofa, du matelas ou du véhicule.' : currentLang === 'ua' ? 'Додайте до 5 фото плям, килима, дивана, матраца або авто.' : 'Add up to 5 photos of stains, carpet, sofa, mattress or vehicle.')}
                    </p>
                  </div>
                  <label className="shrink-0 inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-[#122616] border border-[#22C55E]/50 text-[#86EFAC] text-xs font-bold cursor-pointer">
                    <Camera className="w-4 h-4" />
                    {currentLang === 'fr' ? 'Ajouter' : currentLang === 'ua' ? 'Додати' : 'Add'}
                    <input type="file" accept="image/*" multiple className="hidden" onChange={e => { handleBookingPhotoFiles(e.target.files); e.currentTarget.value = ''; }} />
                  </label>
                </div>
                {isUploadingPhotos && (
                  <p className="text-[11px] text-[#86EFAC] font-mono">
                    {currentLang === 'en' ? 'Uploading photos securely...' : currentLang === 'ua' ? 'Завантаження фото...' : 'Envoi sécurisé des photos...'}
                  </p>
                )}
                {photoUploadNotice && (
                  <p className="text-[11px] text-amber-300 font-medium">{photoUploadNotice}</p>
                )}
                {bookingPhotos.length > 0 && (
                  <div className="grid grid-cols-5 gap-2">
                    {bookingPhotos.map((photo, index) => (
                      <div key={index} className="relative">
                        <img
                          src={photo.startsWith('/api/') ? getApiUrl(photo) : photo}
                          alt={`Booking ${index + 1}`}
                          className="w-full aspect-square rounded-lg object-cover border border-[#203926]"
                        />
                        <button type="button" onClick={() => setBookingPhotos(prev => prev.filter((_, i) => i !== index))} className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-[#1B0D0D] border border-red-500 text-red-300 text-xs">×</button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Notes */}
              <div>
                <label className="block text-xs font-mono font-bold text-[#D1D5DB] mb-1.5 uppercase">
                  {t.notesLabel}
                </label>
                <textarea
                  value={userNotesInput}
                  onChange={(e) => setUserNotesInput(e.target.value)}
                  rows={2}
                  placeholder={WINTER_MODE
                    ? 'ex: Prise électrique disponible, tache de café sur le sofa...'
                    : 'ex: Prise électrique disponible, tache de café sur siège passager...'}
                  className="w-full bg-[#080E0A] rounded-xl p-3 text-base sm:text-xs text-white border border-[#203926] focus:border-[#22C55E] focus:outline-none"
                />
              </div>

            </div>
          )}

          {/* ================= STEP 4: SUMMARY & CONFIRM ================= */}
          {step === 4 && (
            <div className="space-y-5">
              <div className="p-4 sm:p-5 rounded-xl bg-[#0D1910] border border-[#1E3E25] space-y-4">
                <h4 className="text-xs font-mono font-bold text-[#86EFAC] uppercase tracking-wider flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#22C55E]" />
                  <span>Récapitulatif de votre rendez-vous</span>
                </h4>

                {/* Customer Details */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-[#071109] border border-[#162C1B]">
                    <div className="text-[10px] text-[#9CA3AF] uppercase font-mono">Client</div>
                    <div className="font-bold text-white mt-0.5">{clientName || formData.clientName}</div>
                    <div className="text-[#86EFAC] font-mono mt-0.5">{phoneInput || formData.clientPhone}</div>
                    {clientEmail && <div className="text-[#9CA3AF] mt-0.5">{clientEmail}</div>}
                  </div>

                  <div className="p-3 rounded-lg bg-[#071109] border border-[#162C1B]">
                    <div className="text-[10px] text-[#9CA3AF] uppercase font-mono">Lieu & Date</div>
                    <div className="font-bold text-white mt-0.5">{addressInput || formData.serviceAddress}</div>
                    <div className="text-[#86EFAC] font-mono mt-0.5">
                      Code postal : {postalCodeInput || formData.confirmedPostalCode || formData.postalCode}
                    </div>
                    <div className="text-[#D1D5DB] mt-0.5">
                      {formData.preferredDate} ({getLocalizedSlotLabel(formData.preferredDate, formData.preferredTimeSlot, currentLang)})
                    </div>
                  </div>
                </div>

                {/* Vehicle Details */}
                {!WINTER_MODE && (hasAutoInCart || hasTruckInCart || vehicleMakeInput || vehicleModelInput) && (
                  <div className="p-3 rounded-lg bg-[#071109] border border-[#162C1B] text-xs space-y-1">
                    <div className="text-[10px] text-[#9CA3AF] uppercase font-mono">Véhicule renseigné</div>
                    <div className="text-white font-bold text-sm">
                      {vehicleMakeInput} {vehicleModelInput} {vehicleYearInput ? `(${vehicleYearInput})` : ''}
                    </div>
                    <div className="text-[11px] text-[#86EFAC] font-mono">
                      Catégorie : {vehicleCategoryInput === 'suv' ? 'VUS / SUV' : vehicleCategoryInput === 'truck_van' ? 'Camionnette / Van' : 'Auto / Berline'}
                    </div>
                  </div>
                )}

                {/* Services List */}
                <div className="space-y-2 pt-2 border-t border-[#18341E]">
                  <div className="text-[10px] text-[#9CA3AF] uppercase font-mono">Prestations sélectionnées ({cart.items.length})</div>
                  {cart.items.map((it) => {
                    const itemDetail = it.details?.[currentLang] || it.details?.fr;
                    return (
                      <div key={it.id} className="flex justify-between items-start gap-3 text-xs">
                        <div className="min-w-0">
                          <div className="text-white font-medium">
                            {it.quantity} × {it.name[currentLang] || it.name.fr}
                            {it.quantity > 1 && (
                              <span className="text-[#9CA3AF] font-mono text-[10px] ml-1.5">
                                ({it.unitPrice % 1 === 0 ? it.unitPrice : it.unitPrice.toFixed(2)} $ / u.)
                              </span>
                            )}
                          </div>
                          {itemDetail && (
                            <div className="text-[10px] text-[#9CA3AF] leading-snug">
                              {itemDetail}
                            </div>
                          )}
                        </div>
                        <span className="font-mono text-[#86EFAC] font-bold shrink-0">
                          {it.totalPrice % 1 === 0 ? it.totalPrice : it.totalPrice.toFixed(2)} $ CAD
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Minimum adjustment if applicable */}
                {cart.minimumAdjustment > 0 && (
                  <div className="flex justify-between items-center text-xs text-[#FACC15] pt-2 border-t border-[#18341E]">
                    <span>
                      {currentLang === 'en'
                        ? 'Minimum mobile service adjustment :'
                        : currentLang === 'ua'
                        ? 'Мінімальне замовлення виїзду :'
                        : 'Ajustement minimum de déplacement :'}
                    </span>
                    <span className="font-mono font-bold">+{cart.minimumAdjustment.toFixed(2)} $ CAD</span>
                  </div>
                )}

                {/* Estimated Duration */}
                <div className="flex justify-between items-center text-xs text-[#9CA3AF] pt-2 border-t border-[#18341E]">
                  <span>
                    {currentLang === 'fr' ? 'Durée totale estimée' : currentLang === 'ua' ? 'Орієнтовний час' : 'Estimated total duration'}
                    {workerCount > 1
                      ? (currentLang === 'fr' ? ` (${workerCount} techniciens) :` : currentLang === 'ua' ? ` (${workerCount} техніки) :` : ` (${workerCount} technicians) :`)
                      : ' :'}
                  </span>
                  <span className="font-mono text-[#86EFAC] font-bold">
                    {cart.estimatedDuration[currentLang] || cart.estimatedDuration.fr}
                  </span>
                </div>

                {/* Total */}
                <div className="pt-2 border-t border-[#18341E] flex justify-between items-center text-base font-bold">
                  <span className="text-white">Total estimé :</span>
                  <span className="text-xl font-mono font-black text-[#22C55E]">
                    {finalAdjustedTotal % 1 === 0 ? finalAdjustedTotal : finalAdjustedTotal.toFixed(2)} $ CAD
                  </span>
                </div>

                {/* Submission Error Alert */}
                {submissionError && (
                  <div className="mt-3 p-3.5 rounded-xl bg-red-950/60 border border-red-700/80 text-xs text-red-200 space-y-2 animate-shake">
                    <div className="font-bold flex items-center gap-1.5 text-red-300">
                      <span>⚠️</span> {t.errorHeader}
                    </div>
                    <div className="text-red-200/90 leading-relaxed">{submissionError}</div>
                    <div className="pt-2 border-t border-red-800/60 space-y-2">
                      <p className="text-[11px] text-gray-300">
                        {currentLang === 'en'
                          ? 'You can also confirm your appointment directly on the official Square booking page:'
                          : currentLang === 'ua'
                          ? 'Ви також можете підтвердити запис безпосередньо на офіційній сторінці Square:'
                          : 'Vous pouvez également confirmer votre rendez-vous directement via la page sécurisée officielle Square :'}
                      </p>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <button
                          type="button"
                          onClick={openOfficialSquareBooking}
                          className="flex-1 py-2.5 px-3 rounded-lg bg-[#22C55E] hover:bg-[#16A34A] text-black font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <span>{t.btnFallbackSquare}</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                        <a
                          href={`tel:${DYNASTIE_INFO.phones[0].raw}`}
                          className="py-2.5 px-4 rounded-lg bg-[#0D1A10] border border-[#22C55E]/40 text-[#86EFAC] font-mono font-bold text-xs flex items-center justify-center gap-1.5"
                        >
                          <Phone className="w-3.5 h-3.5 text-[#22C55E]" />
                          <span>873-657-5102</span>
                        </a>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================= STEP 5: SUCCESS CONFIRMATION ================= */}
          {step === 5 && bookingResult && (
            <div className="py-6 text-center space-y-5">
              <div className="w-16 h-16 rounded-full bg-[#173D22] border-2 border-[#22C55E] text-[#22C55E] flex items-center justify-center mx-auto animate-bounce-subtle">
                <CheckCircle2 className="w-8 h-8" />
              </div>

              <div>
                <h4 className="font-heading text-lg sm:text-xl font-black text-white uppercase">
                  {t.successHeader}
                </h4>
                <p className="text-xs text-[#9CA3AF] mt-1 max-w-md mx-auto">
                  {t.successSub}
                </p>
              </div>

              <div className="p-4 rounded-xl bg-[#0C1A10] border border-[#1F4228] text-xs font-mono max-w-md mx-auto space-y-2">
                <div className="flex justify-between">
                  <span className="text-[#9CA3AF]">{t.refNumber}</span>
                  <span className="text-[#22C55E] font-bold">{bookingResult.bookingId}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#9CA3AF]">{t.statusLabel}</span>
                  <span className="text-white uppercase">{bookingResult.status || 'CONFIRMED'}</span>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleCopySummary}
                  className="px-4 py-2.5 rounded-xl bg-[#142A1A] border border-[#22C55E]/40 hover:border-[#22C55E] text-xs text-[#86EFAC] font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <Copy className="w-4 h-4" />
                  <span>{copiedToast ? t.copiedSuccess : t.btnCopySummary}</span>
                </button>

                <button
                  type="button"
                  onClick={handleSendSms}
                  className="px-4 py-2.5 rounded-xl bg-[#142A1A] border border-[#22C55E]/40 hover:border-[#22C55E] text-xs text-[#86EFAC] font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <MessageSquare className="w-4 h-4" />
                  <span>{t.btnSmsMax}</span>
                </button>
              </div>
            </div>
          )}

        </div>

        {/* Modal Bottom Footer Navigation */}
        <div className="p-4 sm:p-5 border-t border-[#1A301E] bg-[#0A140D] flex items-center justify-between gap-3">
          {step > 1 && step < 5 ? (
            <button
              type="button"
              onClick={() => {
                setValidationError(null);
                setStep((prev) => (prev - 1) as any);
              }}
              className="px-4 py-2.5 rounded-xl bg-[#122416] border border-[#1E3823] hover:border-[#22C55E] text-xs font-bold text-[#D1D5DB] hover:text-white transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{t.btnBack}</span>
            </button>
          ) : (
            <div />
          )}

          {step < 4 ? (
            <button
              type="button"
              onClick={handleNext}
              className="px-6 py-3 rounded-xl bg-[#22C55E] hover:bg-[#1EA750] text-black font-bold text-xs uppercase tracking-wider transition-all flex items-center gap-2 cursor-pointer shadow-lg ml-auto"
            >
              <span>{t.btnNext}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          ) : step === 4 ? (
            <button
              type="button"
              onClick={handleNext}
              disabled={isSubmitting}
              className="px-6 py-3 rounded-xl bg-[#22C55E] hover:bg-[#1EA750] disabled:bg-[#183620] disabled:text-[#6B7280] text-black font-black text-xs uppercase tracking-wider transition-all flex items-center gap-2 cursor-pointer shadow-lg ml-auto"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{t.btnProcessing}</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{t.btnConfirmSquare}</span>
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="px-6 py-2.5 rounded-xl bg-[#22C55E] hover:bg-[#1EA750] text-black font-bold text-xs uppercase tracking-wider transition-all cursor-pointer ml-auto"
            >
              {t.btnClose}
            </button>
          )}
        </div>

      </div>
    </div>
  );
};
