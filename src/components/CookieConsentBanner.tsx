import React from 'react';
import { ShieldCheck, X } from 'lucide-react';
import { Language } from '../types';
import { applyGoogleConsentUpdate } from '../utils/googleAds';

interface CookieConsentBannerProps {
  currentLang: Language;
  isOpen: boolean;
  onClose: () => void;
}

export const CookieConsentBanner: React.FC<CookieConsentBannerProps> = ({
  currentLang,
  isOpen,
  onClose
}) => {
  if (!isOpen) return null;

  const t = {
    fr: {
      title: 'Préférences de confidentialité',
      description:
        'Nous utilisons des témoins (cookies) pour mesurer l’efficacité de nos annonces Google Ads de façon anonyme, sans transmettre vos données personnelles.',
      accept: 'Accepter',
      decline: 'Refuser'
    },
    ua: {
      title: 'Налаштування конфіденційності',
      description:
        'Ми використовуємо файли cookie для анонімного вимірювання ефективності оголошень Google Ads без передачі ваших персональних даних.',
      accept: 'Прийняти',
      decline: 'Відхилити'
    },
    en: {
      title: 'Privacy Preferences',
      description:
        'We use cookies to anonymously measure the effectiveness of our Google Ads without sharing your personal information.',
      accept: 'Accept',
      decline: 'Decline'
    }
  }[currentLang];

  const handleDecision = (granted: boolean) => {
    applyGoogleConsentUpdate(granted);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-label={t.title}
      className="fixed bottom-[64px] sm:bottom-20 left-3 right-3 sm:right-auto sm:left-6 sm:max-w-sm z-40 bg-white/95 backdrop-blur-md border border-[#BEE7CB] rounded-2xl p-4 shadow-xl text-[#122B1E] animate-fade-in"
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-[#15803D]">
          <ShieldCheck className="w-4 h-4 text-[#16A34A] shrink-0" />
          <span>{t.title}</span>
        </div>
        <button
          type="button"
          onClick={() => handleDecision(false)}
          aria-label={t.decline}
          className="text-[#527964] hover:text-[#0D2818] p-0.5 rounded transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <p className="text-[11px] text-[#3E6552] leading-relaxed mt-1.5">
        {t.description}
      </p>

      <div className="flex items-center gap-2 mt-3">
        <button
          type="button"
          onClick={() => handleDecision(false)}
          className="flex-1 py-2 px-3 rounded-xl bg-[#F4FAF6] hover:bg-[#EAF6EE] border border-[#D5EAD9] text-[#3E6552] font-bold text-xs transition-colors cursor-pointer"
        >
          {t.decline}
        </button>
        <button
          type="button"
          onClick={() => handleDecision(true)}
          className="flex-1 py-2 px-3 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-black text-xs transition-colors shadow-xs cursor-pointer"
        >
          {t.accept}
        </button>
      </div>
    </div>
  );
};
