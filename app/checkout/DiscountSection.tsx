'use client';

import { memo, useEffect, useRef, useState } from 'react';
import { CheckCircle2, ChevronDown, Ticket, X } from 'lucide-react';
import { formatCurrencyAmount, type CheckoutCurrency } from '@/lib/locale-pricing';
import type { CheckoutVoucher } from '@/lib/discounts';
import { Button } from '@/components/Button';

export type RewardVoucher = Pick<CheckoutVoucher,
  'instrumentId' | 'name' | 'effectType' | 'effectConfig' | 'expiresAt' | 'minimumOrderAmountUsd'
> & { label: string };

type DiscountSectionProps = {
  isOpen: boolean;
  onToggleOpen: () => void;
  t: (key: string, params?: Record<string, string | number | null | undefined>) => string;
  isSignedIn: boolean;
  orderId: string | null;
  canApply: boolean;
  offerUnavailable?: boolean;
  onVoucherSignIn?: () => void;
  allowAutoApply: boolean;
  incomingDiscountCode: string;
  appliedDiscountCode: string | null;
  selectedRewardVoucherId: string | null;
  selectedRewardVoucherName: string | null;
  appliedProductDiscountInstrumentId: string | null;
  appliedShippingDiscountInstrumentId: string | null;
  appliedProductCode: string | null;
  appliedShippingCode: string | null;
  discountTotalUsd: number;
  shippingDiscountTotalUsd: number;
  formattedDiscount: string;
  formattedShippingDiscount: string;
  discountSummaryLabel: string;
  currency: CheckoutCurrency;
  quotedSubtotalUsd?: number;
  hasPhysicalBooks: boolean;
  appliedSavingsUsd?: number;
  isApplyingDiscount: boolean;
  discountError: string;
  setDiscountError: (message: string) => void;
  rewardVouchers: RewardVoucher[];
  isRewardVouchersLoading: boolean;
  onApplyDiscountCode: (code: string) => Promise<boolean>;
  onApplyRewardVoucher: (instrumentId?: string) => Promise<boolean>;
  onClearAppliedDiscount: (stackingGroup?: 'product_discount' | 'shipping_discount') => Promise<boolean>;
};

function AppliedDiscountTag({ label, amount, removeLabel, onRemove, disabled }: {
  label: string;
  amount?: string;
  removeLabel?: string;
  onRemove?: () => void;
  disabled?: boolean;
}) {
  return (
    <span className={`inline-flex min-h-8 min-w-0 max-w-full items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 py-0.5 pl-1.5 text-xs text-emerald-800 ${onRemove ? 'pr-0.5' : 'pr-2'}`}>
      <CheckCircle2 aria-hidden="true" className="h-3 w-3 shrink-0 text-emerald-600" />
      <span className="truncate font-semibold" title={label}>{label}</span>
      {amount ? <span className="shrink-0 font-medium tabular-nums text-emerald-700">-{amount}</span> : null}
      {onRemove ? (
        <button
          type="button"
          aria-label={removeLabel}
          onClick={onRemove}
          disabled={disabled}
          className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-emerald-700 transition hover:bg-emerald-100 focus-visible:outline-2 focus-visible:outline-emerald-700 disabled:opacity-50"
        >
          <X aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </span>
  );
}

function DiscountSectionComponent({
  isOpen,
  onToggleOpen,
  t,
  isSignedIn,
  orderId,
  canApply,
  offerUnavailable = false,
  onVoucherSignIn,
  allowAutoApply,
  incomingDiscountCode,
  appliedDiscountCode,
  selectedRewardVoucherId,
  selectedRewardVoucherName,
  appliedProductDiscountInstrumentId,
  appliedShippingDiscountInstrumentId,
  appliedProductCode,
  appliedShippingCode,
  discountTotalUsd,
  shippingDiscountTotalUsd,
  formattedDiscount,
  formattedShippingDiscount,
  discountSummaryLabel,
  currency,
  quotedSubtotalUsd,
  hasPhysicalBooks,
  appliedSavingsUsd,
  isApplyingDiscount,
  discountError,
  setDiscountError,
  rewardVouchers,
  isRewardVouchersLoading,
  onApplyDiscountCode,
  onApplyRewardVoucher,
  onClearAppliedDiscount,
}: DiscountSectionProps) {
  const [discountCodeInput, setDiscountCodeInput] = useState('');
  const autoDiscountAttemptedRef = useRef(false);
  const [voucherTime, setVoucherTime] = useState(() => Date.now());
  useEffect(() => {
    const upcoming = rewardVouchers.map(voucher => Date.parse(voucher.expiresAt ?? ''))
      .filter(expiry => expiry > voucherTime);
    if (!upcoming.length) return;
    const delay = Math.max(0, Math.min(...upcoming) - Date.now());
    const timer = window.setTimeout(() => setVoucherTime(Date.now()), Math.min(delay, 2147483647));
    return () => window.clearTimeout(timer);
  }, [rewardVouchers, voucherTime]);

  useEffect(() => {
    if (incomingDiscountCode) {
      const nextCode = incomingDiscountCode.toUpperCase();
      setDiscountCodeInput(nextCode);
      try {
        window.localStorage.setItem('ymi_discount_code', nextCode);
      } catch { /* An optional browser cache must not block checkout. */ }
      return;
    }

    if (typeof window === 'undefined') return;
    if (appliedDiscountCode) return;
    try {
      const storedCode = window.localStorage.getItem('ymi_discount_code');
      if (storedCode) setDiscountCodeInput((current) => current || storedCode.toUpperCase());
    } catch { /* Checkout works without local storage. */ }
  }, [incomingDiscountCode, appliedDiscountCode]);

  useEffect(() => {
    if (!allowAutoApply || !canApply || isApplyingDiscount || !orderId) return;
    if (appliedDiscountCode || appliedProductDiscountInstrumentId || appliedShippingDiscountInstrumentId) return;
    if (autoDiscountAttemptedRef.current) return;

    const code = discountCodeInput.trim();
    if (!code) return;

    autoDiscountAttemptedRef.current = true;
    void onApplyDiscountCode(code).then((applied) => {
      if (applied) setDiscountCodeInput('');
    });
  }, [
    allowAutoApply,
    canApply,
    isApplyingDiscount,
    appliedDiscountCode,
    appliedProductDiscountInstrumentId,
    appliedShippingDiscountInstrumentId,
    discountCodeInput,
    onApplyDiscountCode,
    orderId,
  ]);

  const handleApplyCode = async () => {
    const applied = await onApplyDiscountCode(discountCodeInput);
    if (applied) setDiscountCodeInput('');
  };

  const handleVoucherChange = async (instrumentId: string) => {
    if (!instrumentId) {
      const cleared = await onClearAppliedDiscount();
      if (cleared) setDiscountCodeInput('');
      return;
    }
    const applied = await onApplyRewardVoucher(instrumentId);
    if (applied) setDiscountCodeInput('');
  };

  const removeSlot = (slot: 'product_discount' | 'shipping_discount') => {
    // Never auto-apply a cached code after the customer intentionally removed it.
    autoDiscountAttemptedRef.current = true;
    return onClearAppliedDiscount(slot);
  };

  const handleClearAllDiscounts = async () => {
    autoDiscountAttemptedRef.current = true;
    const cleared = await onClearAppliedDiscount();
    if (cleared) setDiscountCodeInput('');
  };

  const hasApplied = Boolean(appliedProductDiscountInstrumentId || appliedShippingDiscountInstrumentId || appliedDiscountCode || selectedRewardVoucherId);
  const candidates = isSignedIn && !isRewardVouchersLoading ? rewardVouchers.filter(voucher =>
    (!voucher.expiresAt || Date.parse(voucher.expiresAt) > voucherTime) &&
    (hasPhysicalBooks || (voucher.effectType !== 'free_shipping' && voucher.effectType !== 'book_format_price')) &&
    (!voucher.minimumOrderAmountUsd || quotedSubtotalUsd === undefined || quotedSubtotalUsd >= voucher.minimumOrderAmountUsd)
  ) : [];
  // Advertise only a face-value ceiling. Actual savings always come from the order quote.
  const fixedCeiling = candidates.reduce((highest, voucher) => {
    if (voucher.effectType !== 'fixed_amount' || quotedSubtotalUsd === undefined) return highest;
    const faceValue = Number(voucher.effectConfig?.amount_usd);
    return Number.isFinite(faceValue) ? Math.max(highest, Math.min(faceValue, quotedSubtotalUsd)) : highest;
  }, 0);
  let badge: string | null = null;
  if (hasApplied && appliedSavingsUsd && appliedSavingsUsd > 0) {
    badge = t('checkout.voucherSaved', { amount: formatCurrencyAmount(appliedSavingsUsd, currency) });
  } else if (!hasApplied && candidates.length > 0) {
    badge = fixedCeiling > 0
      ? t('checkout.voucherValueHint', { amount: formatCurrencyAmount(fixedCeiling, currency) })
      : t('checkout.voucherAvailable');
  }

  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50/60">
      <button
        type="button"
        onClick={onToggleOpen}
        aria-expanded={isOpen}
        aria-controls={isOpen ? 'checkout-discount-options' : undefined}
        className="flex w-full items-start gap-2 rounded-2xl px-3 py-3 text-left transition hover:bg-amber-100/40 focus-visible:outline-2 focus-visible:outline-amber-600 sm:gap-3 sm:px-4"
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-amber-100 text-amber-700 sm:size-9">
          <Ticket aria-hidden="true" className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-slate-900">{t('checkout.discountSectionTitle')}</span>
          <span className="mt-0.5 block break-words text-xs leading-snug text-slate-600">
            {hasApplied && discountSummaryLabel ? discountSummaryLabel :
              candidates.length ? t('checkout.discountWithVouchers') : t('checkout.discountCodePlaceholder')}
          </span>
        </span>
        {badge && <span className={`max-w-[38%] rounded-full border px-2 py-0.5 text-center text-xs font-semibold tabular-nums ${hasApplied
          ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-100/60 text-amber-800'}`}>{badge}</span>}
        <ChevronDown aria-hidden="true"
          className={`mt-1 h-4 w-4 shrink-0 text-slate-500 transition-transform motion-reduce:transition-none ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>
      {isOpen ? (
        <div id="checkout-discount-options" className="space-y-2 px-3 pb-3 sm:px-4">
          <div>
            <div className="flex gap-2">
              <input
                type="text"
                aria-label={t('checkout.discountCode')}
                value={discountCodeInput}
                onChange={(event) => {
                  autoDiscountAttemptedRef.current = true;
                  setDiscountError('');
                  setDiscountCodeInput(event.target.value.toUpperCase());
                }}
                placeholder={t('checkout.discountCodePlaceholder')}
                className="h-10 min-w-0 flex-1 rounded-xl border border-gray-200 bg-white px-3 text-base font-semibold tracking-wide text-gray-900 transition placeholder:font-normal placeholder:tracking-normal placeholder:text-gray-400 focus:border-amber-400 focus:outline-none"
              />
              <Button
                type="button"
                variant="outline"
                className="glass-action-btn glass-action-btn--amber h-10 shrink-0 rounded-xl px-3 text-sm font-bold text-amber-700 sm:px-5"
                disabled={isApplyingDiscount || !discountCodeInput.trim()}
                onClick={() => void handleApplyCode()}
              >
                {isApplyingDiscount ? t('common.loading') : t('checkout.applyCode')}
              </Button>
            </div>
            {(appliedProductCode && (discountTotalUsd > 0 || offerUnavailable)) || (appliedShippingCode && (shippingDiscountTotalUsd > 0 || offerUnavailable)) ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {appliedProductCode && (discountTotalUsd > 0 || offerUnavailable) ? (
                  <AppliedDiscountTag label={appliedProductCode} amount={discountTotalUsd > 0 ? formattedDiscount : undefined}
                    removeLabel={`${t('checkout.removeCode')} ${appliedProductCode}`}
                    onRemove={() => void removeSlot('product_discount')}
                    disabled={!canApply || isApplyingDiscount} />
                ) : null}
                {appliedShippingCode && (shippingDiscountTotalUsd > 0 || offerUnavailable) ? (
                  <AppliedDiscountTag label={appliedShippingCode} amount={shippingDiscountTotalUsd > 0 ? formattedShippingDiscount : undefined}
                    removeLabel={`${t('checkout.removeCode')} ${appliedShippingCode}`}
                    onRemove={() => void removeSlot('shipping_discount')}
                    disabled={!canApply || isApplyingDiscount} />
                ) : null}
              </div>
            ) : null}
          </div>

          {isSignedIn ? (
            <div>
              {isRewardVouchersLoading ? (
                <div className="text-xs text-gray-400">{t('common.loading')}</div>
              ) : rewardVouchers.length > 0 ? (
                <>
                  <div className="flex gap-2">
                    <div className="relative min-w-0 flex-1">
                      <select
                        aria-label={t('checkout.rewardVouchersTitle')}
                        value={selectedRewardVoucherId ?? ''}
                        disabled={!canApply || isApplyingDiscount || !orderId}
                        onChange={(event) => void handleVoucherChange(event.target.value)}
                        className="h-10 w-full appearance-none truncate rounded-xl border border-gray-200 bg-white pl-3 pr-9 text-sm font-semibold text-gray-900 transition focus:border-amber-400 focus:outline-none disabled:opacity-60"
                      >
                        <option value="">{t('checkout.voucherSelectPlaceholder')}</option>
                        {rewardVouchers.map((voucher) => (
                          <option key={voucher.instrumentId} value={voucher.instrumentId} disabled={!candidates.includes(voucher)}>
                            {voucher.name}{voucher.label ? ` - ${voucher.label}` : ''}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                    </div>
                    {selectedRewardVoucherId ? (
                      <button
                        type="button"
                        aria-label={t('checkout.removeCode')}
                        onClick={() => void handleClearAllDiscounts()}
                        disabled={!canApply || isApplyingDiscount}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-gray-200 text-gray-500 transition hover:border-red-200 hover:text-red-500 disabled:opacity-50"
                      >
                        <X aria-hidden="true" className="h-4 w-4" />
                      </button>
                    ) : null}
                  </div>
                  {selectedRewardVoucherId && selectedRewardVoucherName ? (
                    <div className="mt-2 flex">
                      <AppliedDiscountTag
                        label={selectedRewardVoucherName}
                        amount={selectedRewardVoucherId === appliedProductDiscountInstrumentId && discountTotalUsd > 0
                          ? formattedDiscount
                          : selectedRewardVoucherId === appliedShippingDiscountInstrumentId && shippingDiscountTotalUsd > 0
                            ? formattedShippingDiscount
                            : undefined}
                      />
                    </div>
                  ) : null}
                </>
              ) : (
                <div className="rounded-xl border border-dashed border-gray-200 bg-gray-50/80 px-3 py-2 text-xs text-gray-500">
                  {t('checkout.rewardVouchersEmpty')}
                </div>
              )}
            </div>
          ) : onVoucherSignIn ? (
            <button type="button" onClick={onVoucherSignIn}
              className="text-xs font-medium text-amber-800 underline underline-offset-2">
              {t('checkout.signInForVouchers')}
            </button>
          ) : null}

          {discountError ? <p role="alert" className="text-xs font-medium text-red-500">{discountError}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

export const DiscountSection = memo(DiscountSectionComponent);
