'use client';

import { useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { Button } from '@/components/Button';
import { formatDisplayCurrency } from '@/lib/locale-pricing';
import type { DisplayCurrency } from '@/types';

type CartSummaryPanelProps = {
  hasPhysical: boolean;
  busy: boolean;
  subtotal: number;
  selectedTotal: number;
  selectedItemsCount: number;
  displayCurrency: DisplayCurrency;
  t: (key: string, params?: Record<string, string | number | null | undefined>) => string;
  onCheckout: () => Promise<boolean>;
};

export function CartSummaryPanel({
  hasPhysical,
  busy,
  subtotal,
  selectedTotal,
  selectedItemsCount,
  displayCurrency,
  t,
  onCheckout,
}: CartSummaryPanelProps) {
  const hasSelection = selectedItemsCount > 0;
  const [isCheckingOut, setIsCheckingOut] = useState(false);

  const handleCheckout = async () => {
    if (!hasSelection || isCheckingOut || busy) return;
    setIsCheckingOut(true);
    try { await onCheckout(); } finally { setIsCheckingOut(false); }
  };

  return (
    <div className="glass-panel rounded-2xl p-6 h-fit">
      <h3 className="text-lg font-bold text-gray-900 mb-4">{t('cart.summary')}</h3>
      <div className="space-y-2 text-sm text-gray-600">
        <div className="flex items-center justify-between">
          <span>{t('cart.cartTotal')}</span>
          <span className="text-gray-900 font-semibold">{formatDisplayCurrency(subtotal, displayCurrency)}</span>
        </div>
        <div className="flex items-center justify-between">
          <span>{t('cart.selected')}</span>
          <span className="text-gray-900 font-semibold">{formatDisplayCurrency(selectedTotal, displayCurrency)}</span>
        </div>
        <div className="flex items-center justify-between">
          <span>{hasPhysical ? t('checkout.shippingDetails') : 'Delivery'}</span>
          <span className="text-gray-900 font-semibold">{hasPhysical ? 'At checkout' : 'PDF by email'}</span>
        </div>
        <div className="border-t border-gray-100 pt-3 flex items-center justify-between text-base">
          <span className="font-bold text-gray-900">{t('common.total')}</span>
          <span className="font-bold text-gray-900">{formatDisplayCurrency(hasSelection ? selectedTotal : subtotal, displayCurrency)}</span>
        </div>
      </div>
      <p className="mt-4 text-xs text-slate-600">{hasPhysical ? 'Dedication is optional. Add a message now or review it from your order page.' : 'No shipping address is needed for PDF-only orders.'}</p>
      <Button
        size="lg"
        className="mt-6 w-full rounded-full"
        style={isCheckingOut ? {opacity: 1, color: '#622f09', background: 'linear-gradient(110deg,#ffe3a8,#ffcc88)', cursor:'progress'} : undefined}
        onClick={handleCheckout}
        disabled={!hasSelection || isCheckingOut || busy}
      >
        {isCheckingOut ? (
          <Loader2 className="h-5 w-5 mr-2 animate-spin" />
        ) : (
          <Sparkles className="h-5 w-5 mr-2" />
        )}
        {isCheckingOut ? 'Confirming formats…' : t('cart.checkoutSelected')}
      </Button>
      <p className="text-xs text-gray-500 mt-3">{t('cart.selectHint')}</p>
      <p className="text-xs text-gray-500 mt-2">{t('cart.verifyHint')}</p>
    </div>
  );
}
