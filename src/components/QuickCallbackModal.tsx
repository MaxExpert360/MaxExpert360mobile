import React, { useState } from 'react';
import { 
  X, 
  Phone, 
  CheckCircle2, 
  Sparkles, 
  Clock,
  Car,
  AlertCircle,
  Loader2
} from 'lucide-react';
import { DYNASTIE_INFO } from '../data/dynastieData';
import { Language } from '../types';
import { getApiUrl } from '../config/api';

interface QuickCallbackModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentLang: Language;
}

export const QuickCallbackModal: React.FC<QuickCallbackModalProps> = ({
  isOpen,
  onClose,
  currentLang
}) => {
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  if (!isOpen) return null;

  const t = {
    fr: {
      title: 'Rappel Rapide en 30 Minutes',
      subtitle: 'Laissez votre numéro pour que Max vous contacte directement pour échanger sur vos besoins.',
      nameLabel: 'Votre nom',
      phoneLabel: 'Votre numéro de téléphone (SMS ou Appel)',
      submitBtn: 'Demander mon rappel gratuit',
      successTitle: 'Demande Reçue !',
      successMsg: 'Max vous appellera sous peu pour échanger sur vos besoins.',
      directLinesTitle: 'Ou appelez directement :'
    },
    ua: {
      title: 'Швидкий Дзвінок за 30 Хвилин',
      subtitle: 'Залиште номер, і Макс зателефонує вам для консультації.',
      nameLabel: 'Ваше імʼя',
      phoneLabel: 'Номер телефону (SMS або дзвінок)',
      submitBtn: 'Замовити дзвінок майстра',
      successTitle: 'Запит Прийнято !',
      successMsg: 'Макс зателефонує вам найближчим часом для детальної консультації.',
      directLinesTitle: 'Або зателефонуйте прямо зараз :'
    },
    en: {
      title: 'Fast Callback within 30 Minutes',
      subtitle: 'Leave your phone number for Max to call you back directly.',
      nameLabel: 'Your name',
      phoneLabel: 'Phone number (Call or SMS)',
      submitBtn: 'Request Free Callback',
      successTitle: 'Request Received!',
      successMsg: 'Max will call you shortly to assist you.',
      directLinesTitle: 'Or call us right now :'
    }
  }[currentLang];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phone.trim() || isSubmitting) return;
    setSubmitError(null);
    setIsSubmitting(true);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(getApiUrl('/api/contact-request'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          phone: phone.trim(),
          source: 'quick_callback',
          language: currentLang
        }),
        signal: controller.signal
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error('non-json');
      }
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'failed');
      }
      setSubmitted(true);
    } catch (err: any) {
      const fallbackErr =
        currentLang === 'en'
          ? 'Unable to send request right now. Please call Max directly at 873-657-5102.'
          : currentLang === 'ua'
          ? 'Не вдалося надіслати запит. Зателефонуйте Максу напряму: 873-657-5102.'
          : 'Impossible d’envoyer la demande pour le moment. Appelez Max au 873-657-5102.';
      setSubmitError(err?.message && !/non-json|failed|abort/i.test(err.message) ? err.message : fallbackErr);
    } finally {
      clearTimeout(timer);
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
      <div className="bg-white border border-[#D5EAD9] rounded-2xl w-full max-w-md p-6 sm:p-7 shadow-2xl relative text-[#122B1E]">
        
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 p-2 text-[#4F7A64] hover:text-[#0D2818] rounded-xl bg-[#F4FAF6] border border-[#D5EAD9] transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        {submitted ? (
          <div className="py-8 text-center space-y-4 animate-fade-in">
            <div className="w-14 h-14 rounded-full bg-[#EAF6EE] border-2 border-[#16A34A] text-[#16A34A] flex items-center justify-center mx-auto shadow-md shadow-[#16A34A]/20">
              <CheckCircle2 className="w-7 h-7" />
            </div>
            <h4 className="font-heading text-2xl font-black text-[#0D2818] uppercase">
              {t.successTitle}
            </h4>
            <p className="text-xs text-[#3E6552] leading-relaxed">
              {t.successMsg}
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-4 px-6 py-2.5 rounded-xl bg-[#16A34A] text-white font-bold text-xs uppercase tracking-wider cursor-pointer hover:bg-[#15803D] transition-colors"
            >
              Fermer
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            
            <div className="space-y-1">
              <span className="text-[10px] uppercase font-mono tracking-widest text-[#15803D] font-bold block">
                MAXEXPERT360MOBILE
              </span>
              <h3 className="font-heading text-xl sm:text-2xl font-black text-[#0D2818] uppercase">
                {t.title}
              </h3>
              <p className="text-xs text-[#3E6552]">
                {t.subtitle}
              </p>
            </div>

            <div className="space-y-3 pt-2">
              <div className="space-y-1">
                <label className="text-[11px] font-mono uppercase text-[#4F7A64] block font-bold">
                  {t.nameLabel}
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Jean Tremblay"
                  className="w-full px-4 py-2.5 rounded-xl bg-[#F8FCF9] border border-[#D5EAD9] text-xs text-[#0D2818] placeholder-[#8BAAA0] focus:border-[#16A34A] focus:bg-white focus:outline-none transition-colors"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-mono uppercase text-[#4F7A64] block font-bold">
                  {t.phoneLabel} *
                </label>
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="873-657-5102"
                  className="w-full px-4 py-2.5 rounded-xl bg-[#F8FCF9] border border-[#D5EAD9] text-xs text-[#0D2818] placeholder-[#8BAAA0] focus:border-[#16A34A] focus:bg-white focus:outline-none transition-colors"
                />
              </div>
            </div>

            {submitError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
                <span>{submitError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3.5 rounded-xl bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-60 active:scale-95 text-white font-black text-xs uppercase tracking-widest transition-all flex items-center justify-center gap-2 cursor-pointer shadow-md shadow-[#16A34A]/25 border border-[#16A34A]"
            >
              {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{t.submitBtn}</span>
            </button>

            <div className="pt-2 text-center">
              <span className="text-[10px] text-[#527964] block mb-1.5">{t.directLinesTitle}</span>
              <a
                href={`tel:${DYNASTIE_INFO.phones[0].raw}`}
                className="inline-flex items-center gap-2 text-xs font-mono font-bold text-[#15803D] hover:text-[#0D2818]"
              >
                <Phone className="w-3.5 h-3.5 text-[#16A34A]" />
                <span>Max: {DYNASTIE_INFO.phones[0].number}</span>
              </a>
            </div>

          </form>
        )}

      </div>
    </div>
  );
};
