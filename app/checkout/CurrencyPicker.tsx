'use client';

import { memo, useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { CheckoutCurrency } from '@/lib/locale-pricing';

type CurrencyPickerProps = {
  selectedCurrency: CheckoutCurrency;
  selectedLabel: string;
  t: (key: string, params?: Record<string, string | number | null | undefined>) => string;
  onChange: (currency: CheckoutCurrency) => void;
};

const CHECKOUT_CURRENCY_OPTIONS: { code: CheckoutCurrency; label: string }[] = [
  { code: 'USD', label: 'US - USD - US Dollar' },
  { code: 'EUR', label: 'EU - EUR - Euro' },
  { code: 'GBP', label: 'UK - GBP - British Pound' },
  { code: 'JPY', label: 'JP - JPY - Japanese Yen' },
  { code: 'AUD', label: 'AU - AUD - Australian Dollar' },
  { code: 'CAD', label: 'CA - CAD - Canadian Dollar' },
  { code: 'SGD', label: 'SG - SGD - Singapore Dollar' },
  { code: 'HKD', label: 'HK - HKD - Hong Kong Dollar' },
  { code: 'KRW', label: 'KR - KRW - South Korean Won' },
  { code: 'CNY', label: 'CN - CNY - Chinese Yuan' },
];

const CHECKOUT_CURRENCY_DISPLAY_META: Record<CheckoutCurrency, { flagUrl: string; region: string; currency: string }> = {
  USD: { flagUrl: '/flags/us.svg', region: 'US', currency: 'USD' },
  EUR: { flagUrl: '/flags/eu.svg', region: 'EU', currency: 'EUR' },
  GBP: { flagUrl: '/flags/gb.svg', region: 'UK', currency: 'GBP' },
  JPY: { flagUrl: '/flags/jp.svg', region: 'JP', currency: 'JPY' },
  AUD: { flagUrl: '/flags/au.svg', region: 'AU', currency: 'AUD' },
  CAD: { flagUrl: '/flags/ca.svg', region: 'CA', currency: 'CAD' },
  SGD: { flagUrl: '/flags/sg.svg', region: 'SG', currency: 'SGD' },
  HKD: { flagUrl: '/flags/hk.svg', region: 'HK', currency: 'HKD' },
  KRW: { flagUrl: '/flags/kr.svg', region: 'KR', currency: 'KRW' },
  CNY: { flagUrl: '/flags/cn.svg', region: 'CN', currency: 'CNY' },
};

function CurrencyOptionLabel({ currency, compact = false }: { currency: CheckoutCurrency; compact?: boolean }) {
  const meta = CHECKOUT_CURRENCY_DISPLAY_META[currency] ?? CHECKOUT_CURRENCY_DISPLAY_META.USD;
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span
        className="h-4 w-6 shrink-0 rounded-[3px] bg-cover bg-center shadow-sm ring-1 ring-black/5"
        style={{ backgroundImage: `url(${meta.flagUrl})` }}
        aria-hidden="true"
      />
      {!compact && <span className="truncate text-gray-500">{meta.region} &middot;</span>}
      <span className="shrink-0">{meta.currency}</span>
    </span>
  );
}

function CurrencyPickerComponent({ selectedCurrency, selectedLabel, t, onChange }: CurrencyPickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleClick = (event: MouseEvent) => {
      if (!dropdownRef.current) return;
      if (!dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [isOpen]);

  const handleSelect = (currency: CheckoutCurrency) => {
    onChange(currency);
    triggerRef.current?.focus();
    setIsOpen(false);
  };

  return (
    <div className="relative ml-auto shrink-0" ref={dropdownRef}
      onKeyDown={event => {
        if (event.key === 'Escape' && isOpen) {
          setIsOpen(false);
          triggerRef.current?.focus();
        }
      }}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setIsOpen(false);
      }}>
      <button
        type="button"
        ref={triggerRef}
        aria-label={`${selectedLabel}: ${selectedCurrency}`}
        onClick={() => setIsOpen((prev) => !prev)}
        className="flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-2.5 sm:px-3 text-left text-sm font-semibold text-gray-800 outline-none transition hover:border-amber-200 focus:border-amber-300 focus:ring-2 focus:ring-amber-100"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
      >
        <CurrencyOptionLabel currency={selectedCurrency} compact />
        <ChevronDown
          className={`h-4 w-4 text-gray-400 transition-transform ${isOpen ? 'rotate-180' : 'rotate-0'}`}
        />
      </button>
      {isOpen ? (
        <div
          role="listbox"
          aria-label={selectedLabel}
          className="absolute right-0 z-[300] mt-2 w-52 max-h-[min(24rem,60dvh)] overflow-y-auto rounded-2xl border border-white/85 bg-white/98 p-1.5 shadow-[0_22px_54px_rgba(148,93,34,0.22)] backdrop-blur-xl"
        >
          {CHECKOUT_CURRENCY_OPTIONS.map((option) => {
            const isSelected = option.code === selectedCurrency;
            return (
              <button
                key={option.code}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => handleSelect(option.code)}
                className={`flex h-10 w-full items-center justify-between rounded-xl px-3 text-left text-sm font-semibold transition ${
                  isSelected
                    ? 'bg-amber-100 text-amber-800'
                    : 'text-gray-700 hover:bg-amber-50 hover:text-amber-700'
                }`}
              >
                <CurrencyOptionLabel currency={option.code} />
                {isSelected ? <span className="text-xs text-amber-600">{t('checkout.rewardVoucherSelected')}</span> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export const CurrencyPicker = memo(CurrencyPickerComponent);
