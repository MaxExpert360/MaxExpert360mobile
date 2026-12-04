import crypto from 'crypto';

export type SmsLang = 'fr' | 'ua' | 'en';

export interface SmsSendResult {
  success: boolean;
  message: string;
  maskedPhone: string;
  normalizedPhone: string;
  cooldownSeconds: number;
  isResend?: boolean;
}

export interface SmsVerifyResult {
  success: boolean;
  error?: string;
  normalizedPhone: string;
  verificationToken?: string;
}

const SMS_MESSAGES = {
  invalidPhone: {
    fr: 'Veuillez entrer un numéro de téléphone canadien valide (ex: 819 555-1234).',
    ua: 'Будь ласка, введіть коректний канадський номер телефону (напр. 819 555-1234).',
    en: 'Please enter a valid Canadian phone number (e.g., 819 555-1234).'
  },
  cooldown: (secs: number) => ({
    fr: `Veuillez patienter ${secs} secondes avant de demander un nouveau code.`,
    ua: `Зачекайте ${secs} секунд перед повторним запитом коду.`,
    en: `Please wait ${secs} seconds before requesting a new code.`
  }),
  rateLimit: {
    fr: 'Trop de tentatives. Veuillez patienter quelques minutes ou appeler le 873-657-5102.',
    ua: 'Забагато спроб. Зачекайте кілька хвилин або зателефонуйте 873-657-5102.',
    en: 'Too many attempts. Please wait a few minutes or call 873-657-5102.'
  },
  serviceUnavailable: {
    fr: 'La vérification par SMS est momentanément indisponible. Réessayez plus tard ou appelez-nous au 873-657-5102.',
    ua: 'SMS-підтвердження тимчасово недоступне. Спробуйте пізніше або зателефонуйте 873-657-5102.',
    en: 'SMS verification is temporarily unavailable. Please try again later or call 873-657-5102.'
  },
  sendFailed: {
    fr: 'Impossible d’envoyer le code SMS pour le moment. Veuillez réessayer ou appeler le 873-657-5102.',
    ua: 'Не вдалося надіслати SMS-код. Спробуйте ще раз або зателефонуйте 873-657-5102.',
    en: 'Unable to send the SMS code right now. Please try again or call 873-657-5102.'
  },
  codeSent: (masked: string) => ({
    fr: `Code envoyé au ${masked}`,
    ua: `Код надіслано на ${masked}`,
    en: `Code sent to ${masked}`
  }),
  codeResent: {
    fr: 'Un nouveau code a été envoyé.',
    ua: 'Новий код надіслано.',
    en: 'A new verification code has been sent.'
  },
  codeFormat: {
    fr: 'Le code de vérification doit comporter 6 chiffres.',
    ua: 'Код підтвердження має містити 6 цифр.',
    en: 'Verification code must be 6 digits.'
  },
  codeExpired: {
    fr: 'Ce code a expiré. Veuillez demander un nouveau code.',
    ua: 'Термін дії коду минув. Запросіть новий код.',
    en: 'This code has expired. Please request a new code.'
  },
  codeIncorrect: {
    fr: 'Le code de vérification est incorrect.',
    ua: 'Неправильний код підтвердження.',
    en: 'The verification code is incorrect.'
  },
  verifyFailed: {
    fr: 'Impossible de vérifier le code pour le moment. Veuillez réessayer ou appeler le 873-657-5102.',
    ua: 'Не вдалося перевірити код зараз. Спробуйте ще раз або зателефонуйте 873-657-5102.',
    en: 'Unable to verify the code right now. Please try again or call 873-657-5102.'
  }
};

function pickMsg(pair: { fr: string; ua: string; en: string }, lang: SmsLang = 'fr'): string {
  return pair[lang] || pair.fr;
}

function localizedSmsError(message: string): Error & { isLocalized: boolean } {
  const err = new Error(message) as Error & { isLocalized: boolean };
  err.isLocalized = true;
  return err;
}

export class SmsVerificationService {
  private verifiedSessions: Map<string, { verifiedAt: number; expiresAt: number }> = new Map();
  private lastSentAtPerPhone: Map<string, number> = new Map(); // e164 -> timestamp
  private rateLimitWindows: Map<string, number[]> = new Map(); // e164 -> timestamps
  private ephemeralSecret = crypto.randomBytes(32).toString('hex');

  private getSigningSecret(): string {
    return (
      process.env.GALLERY_SECRET_KEY?.trim() ||
      process.env.TWILIO_AUTH_TOKEN?.trim() ||
      process.env.ADMIN_SECRET_KEY?.trim() ||
      this.ephemeralSecret
    );
  }

  /**
   * Generates a short-lived signed verification token (valid 2 hours) so Cloud Run multi-instance scaling works reliably.
   */
  public generateSignedVerificationToken(rawPhone: string): string {
    const { valid, e164 } = this.normalizeCanadianPhone(rawPhone);
    const target = valid && e164 ? e164 : String(rawPhone || '').trim();
    const exp = Math.floor(Date.now() / 1000) + 2 * 3600;
    const payload = `${target}.${exp}`;
    const sig = crypto.createHmac('sha256', this.getSigningSecret()).update(payload).digest('hex');
    return `sms_v1.${exp}.${sig}`;
  }

  /**
   * Validates a previously issued SMS verification token for the given phone number.
   */
  public verifySignedVerificationToken(rawPhone: string, token?: string | null): boolean {
    if (!token || typeof token !== 'string') return false;
    const parts = token.trim().split('.');
    if (parts.length !== 3 || parts[0] !== 'sms_v1') return false;
    const exp = parseInt(parts[1], 10);
    const providedSig = parts[2];
    if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;

    const { valid, e164 } = this.normalizeCanadianPhone(rawPhone);
    if (!valid || !e164) return false;
    const expectedSig = crypto
      .createHmac('sha256', this.getSigningSecret())
      .update(`${e164}.${exp}`)
      .digest('hex');
    if (providedSig.length !== expectedSig.length) return false;
    try {
      return crypto.timingSafeEqual(Buffer.from(providedSig), Buffer.from(expectedSig));
    } catch {
      return false;
    }
  }

  /**
   * Reads and inspects Twilio environment variables for Twilio Verify:
   * - TWILIO_ACCOUNT_SID
   * - TWILIO_AUTH_TOKEN
   * - TWILIO_VERIFY_SERVICE_SID
   */
  public getTwilioConfig(): {
    configured: boolean;
    accountSid: string;
    authToken: string;
    verifyServiceSid: string;
    missingVars: string[];
    formatWarnings: string[];
  } {
    const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim() || '';
    const authToken = process.env.TWILIO_AUTH_TOKEN?.trim() || '';
    const verifyServiceSid = process.env.TWILIO_VERIFY_SERVICE_SID?.trim() || '';

    const missingVars: string[] = [];
    if (!accountSid) missingVars.push('TWILIO_ACCOUNT_SID');
    if (!authToken) missingVars.push('TWILIO_AUTH_TOKEN');
    if (!verifyServiceSid) missingVars.push('TWILIO_VERIFY_SERVICE_SID');

    const formatWarnings: string[] = [];
    if (accountSid && !accountSid.startsWith('AC')) {
      formatWarnings.push('TWILIO_ACCOUNT_SID should start with AC');
    }
    if (verifyServiceSid && !verifyServiceSid.startsWith('VA')) {
      formatWarnings.push('TWILIO_VERIFY_SERVICE_SID should start with VA');
    }

    if (!accountSid || !authToken || !verifyServiceSid) {
      return {
        configured: false,
        accountSid: '',
        authToken: '',
        verifyServiceSid: '',
        missingVars,
        formatWarnings
      };
    }

    return {
      configured: true,
      accountSid,
      authToken,
      verifyServiceSid,
      missingVars: [],
      formatWarnings
    };
  }

  /**
   * Normalizes and validates Canadian phone numbers to standard E.164 format (+18195551234)
   */
  public normalizeCanadianPhone(rawPhone: string, lang: SmsLang = 'fr'): {
    valid: boolean;
    e164: string;
    masked: string;
    error?: string;
  } {
    if (!rawPhone || typeof rawPhone !== 'string') {
      return { valid: false, e164: '', masked: '', error: pickMsg(SMS_MESSAGES.invalidPhone, lang) };
    }

    // Strip everything except digits
    const digits = rawPhone.replace(/\D/g, '');

    let tenDigits = '';
    if (digits.length === 10) {
      tenDigits = digits;
    } else if (digits.length === 11 && digits.startsWith('1')) {
      tenDigits = digits.substring(1);
    } else {
      console.warn(`[Phone Normalization Error] Invalid length (${digits.length} digits)`);
      return { valid: false, e164: '', masked: '', error: pickMsg(SMS_MESSAGES.invalidPhone, lang) };
    }

    // Validate standard North American Numbering Plan (NANP) rules:
    // Area code (NXX): N = 2-9, X = 0-9
    // Exchange code (NXX): N = 2-9, X = 0-9
    const areaFirstDigit = parseInt(tenDigits.charAt(0), 10);
    const exchangeFirstDigit = parseInt(tenDigits.charAt(3), 10);

    if (areaFirstDigit < 2 || exchangeFirstDigit < 2) {
      console.warn('[Phone Normalization Error] Invalid NANP area/exchange code');
      return { valid: false, e164: '', masked: '', error: pickMsg(SMS_MESSAGES.invalidPhone, lang) };
    }

    const e164 = `+1${tenDigits}`;
    const last4 = tenDigits.substring(6);
    const masked = `+1 (***) ***-${last4}`;

    return {
      valid: true,
      e164,
      masked
    };
  }

  /**
   * Starts an SMS verification via Twilio Verify API (v2) with channel="sms"
   */
  public async sendVerificationCode(rawPhone: string, isResend = false, lang: SmsLang = 'fr'): Promise<SmsSendResult> {
    const { valid, e164, masked, error } = this.normalizeCanadianPhone(rawPhone, lang);
    if (!valid || !e164) {
      throw localizedSmsError(error || pickMsg(SMS_MESSAGES.invalidPhone, lang));
    }

    const now = Date.now();

    // Check 60-second cooldown per phone
    const lastSent = this.lastSentAtPerPhone.get(e164) || 0;
    const elapsed = Math.floor((now - lastSent) / 1000);
    const remainingCooldown = 60 - elapsed;
    if (lastSent > 0 && remainingCooldown > 0) {
      throw localizedSmsError(pickMsg(SMS_MESSAGES.cooldown(remainingCooldown), lang));
    }

    // Check sliding window rate limit: max 5 requests per 15 minutes
    const timestamps = this.rateLimitWindows.get(e164) || [];
    const recentTimestamps = timestamps.filter(t => now - t < 15 * 60 * 1000);
    if (recentTimestamps.length >= 5) {
      throw localizedSmsError(pickMsg(SMS_MESSAGES.rateLimit, lang));
    }

    const twilio = this.getTwilioConfig();
    if (!twilio.configured) {
      console.error(`[Twilio Verify] Unconfigured service. Missing environment variables: ${twilio.missingVars.join(', ')}`);
      throw localizedSmsError(pickMsg(SMS_MESSAGES.serviceUnavailable, lang));
    }
    if (twilio.formatWarnings.length > 0) {
      console.warn('[Twilio Verify] Credential format warnings:', twilio.formatWarnings.join('; '));
    }

    try {
      const endpoint = `https://verify.twilio.com/v2/Services/${encodeURIComponent(twilio.verifyServiceSid)}/Verifications`;
      const basicAuth = Buffer.from(`${twilio.accountSid}:${twilio.authToken}`).toString('base64');

      const bodyParams = new URLSearchParams();
      bodyParams.append('To', e164);
      bodyParams.append('Channel', 'sms');

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Authorization': `Basic ${basicAuth}`,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: bodyParams.toString(),
        signal: AbortSignal.timeout(10000)
      });

      const responseData: any = await response.json().catch(() => ({}));

      if (!response.ok) {
        console.error(`[Twilio Verify] Verification dispatch failed (HTTP ${response.status}): Code=${responseData.code || 'N/A'}, Msg=${responseData.message || 'N/A'}`);

        if (response.status === 401 || response.status === 403 || response.status === 404) {
          throw localizedSmsError(pickMsg(SMS_MESSAGES.serviceUnavailable, lang));
        } else if (response.status === 429 || responseData.code === 20429 || responseData.code === 60200 || responseData.code === 60203) {
          throw localizedSmsError(pickMsg(SMS_MESSAGES.rateLimit, lang));
        } else if (responseData.code === 21211 || responseData.code === 21614 || responseData.code === 60202) {
          throw localizedSmsError(pickMsg(SMS_MESSAGES.invalidPhone, lang));
        } else {
          throw localizedSmsError(pickMsg(SMS_MESSAGES.sendFailed, lang));
        }
      }

      console.log(`[Twilio Verify] Verification code dispatched to ${masked} (Status: ${responseData.status})`);
    } catch (err: any) {
      console.error('[Twilio Verify] Error dispatching SMS:', err?.message || err);
      if (err?.isLocalized) {
        throw err;
      }
      throw localizedSmsError(pickMsg(SMS_MESSAGES.sendFailed, lang));
    }

    // Update timestamps on success
    this.lastSentAtPerPhone.set(e164, now);
    recentTimestamps.push(now);
    this.rateLimitWindows.set(e164, recentTimestamps);

    return {
      success: true,
      message: isResend ? pickMsg(SMS_MESSAGES.codeResent, lang) : pickMsg(SMS_MESSAGES.codeSent(masked), lang),
      maskedPhone: masked,
      normalizedPhone: e164,
      cooldownSeconds: 60,
      isResend
    };
  }

  /**
   * Verifies the OTP code submitted by customer using Twilio Verify API (status === "approved")
   */
  public async verifyCode(rawPhone: string, inputCode: string, lang: SmsLang = 'fr'): Promise<SmsVerifyResult> {
    const { valid, e164, error } = this.normalizeCanadianPhone(rawPhone, lang);
    if (!valid || !e164) {
      return {
        success: false,
        error: error || pickMsg(SMS_MESSAGES.invalidPhone, lang),
        normalizedPhone: ''
      };
    }

    const cleanCode = (inputCode || '').replace(/\s+/g, '').trim();
    if (!/^\d{4,10}$/.test(cleanCode)) {
      return {
        success: false,
        error: pickMsg(SMS_MESSAGES.codeFormat, lang),
        normalizedPhone: e164
      };
    }

    const twilio = this.getTwilioConfig();
    if (!twilio.configured) {
      console.error(`[Twilio Verify] Verify check aborted — missing: ${twilio.missingVars.join(', ')}`);
      return {
        success: false,
        error: pickMsg(SMS_MESSAGES.serviceUnavailable, lang),
        normalizedPhone: e164
      };
    }

    try {
      const endpoint = `https://verify.twilio.com/v2/Services/${encodeURIComponent(twilio.verifyServiceSid)}/VerificationCheck`;
      const basicAuth = Buffer.from(`${twilio.accountSid}:${twilio.authToken}`).toString('base64');

      const bodyParams = new URLSearchParams();
      bodyParams.append('To', e164);
      bodyParams.append('Code', cleanCode);

      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Authorization': `Basic ${basicAuth}`,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: bodyParams.toString(),
        signal: AbortSignal.timeout(10000)
      });

      const responseData: any = await response.json().catch(() => ({}));

      if (!response.ok) {
        console.error(`[Twilio Verify] VerificationCheck failed (HTTP ${response.status}): Code=${responseData.code || 'N/A'}`);

        if (response.status === 401 || response.status === 403) {
          return {
            success: false,
            error: pickMsg(SMS_MESSAGES.serviceUnavailable, lang),
            normalizedPhone: e164
          };
        } else if (response.status === 404 || responseData.code === 20404 || responseData.code === 60200) {
          return {
            success: false,
            error: pickMsg(SMS_MESSAGES.codeExpired, lang),
            normalizedPhone: e164
          };
        } else if (response.status === 429 || responseData.code === 60203 || responseData.code === 20429) {
          return {
            success: false,
            error: pickMsg(SMS_MESSAGES.rateLimit, lang),
            normalizedPhone: e164
          };
        } else {
          return {
            success: false,
            error: pickMsg(SMS_MESSAGES.codeIncorrect, lang),
            normalizedPhone: e164
          };
        }
      }

      if (responseData.status === 'approved') {
        this.verifiedSessions.set(e164, {
          verifiedAt: Date.now(),
          expiresAt: Date.now() + 60 * 60 * 1000 // 1-hour verified session
        });

        return {
          success: true,
          normalizedPhone: e164,
          verificationToken: this.generateSignedVerificationToken(e164)
        };
      } else {
        return {
          success: false,
          error: pickMsg(SMS_MESSAGES.codeIncorrect, lang),
          normalizedPhone: e164
        };
      }
    } catch (err: any) {
      console.error('[Twilio Verify] VerificationCheck error:', err.message);
      return {
        success: false,
        error: pickMsg(SMS_MESSAGES.verifyFailed, lang),
        normalizedPhone: e164
      };
    }
  }

  /**
   * Checks if phone has an active verified session
   */
  public isPhoneVerified(rawPhone: string): boolean {
    const { valid, e164 } = this.normalizeCanadianPhone(rawPhone);
    if (!valid || !e164) return false;
    const session = this.verifiedSessions.get(e164);
    if (!session) return false;
    if (Date.now() > session.expiresAt) {
      this.verifiedSessions.delete(e164);
      return false;
    }
    return true;
  }
}

export const smsService = new SmsVerificationService();
