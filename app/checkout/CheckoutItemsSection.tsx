'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, LoaderCircle, ShoppingCart, X } from 'lucide-react';
import { CartFormat } from '@/components/cart/CartFormat';
import type { PurchasePackageType } from '@/lib/purchase-configuration';
import css from './CheckoutBookList.module.css';
import { CheckoutBookList } from './CheckoutBookList';
import { AnimatePresence, motion } from 'framer-motion';
import { Button } from '@/components/Button';
import OrderCoverImage from '@/components/OrderCoverImage';
import { hasPreviewArtwork } from '@/lib/creation-cover';
import type { CartItem } from '@/types';
import { CheckoutCurrency, formatCurrencyAmount } from '@/lib/locale-pricing';
import { resolveCartItemDisplayTitle } from '@/lib/personalized-book-title';
import { PdfOnlyBadge, SignatureVoiceBadge, SignatureVoiceEditionNotice } from '@/components/SignatureVoiceEditionNotice';
import { isSignatureVoicePackage } from '@/lib/signature-voice';
import { cartItemUnitPrice, hasCartItemPrice, CART_PRICE_LOAD_ERROR } from '@/lib/cart-price';

type CoverStatus = 'ready' | 'pending' | 'unavailable';

type CheckoutItemsSectionProps = {
  onFormat?: (item: CartItem, target: PurchasePackageType) => void;
  formatSaving?: (id: string) => boolean;
  formatDisabled?: boolean;
  bookTools?: HTMLElement | null;
  giftItemId?: string;
  originalEdition?: boolean;
  originalPdf?: boolean;
  items: CartItem[];
  remainingCartItems: CartItem[];
  selectedCurrency: CheckoutCurrency;
  t: (key: string, params?: Record<string, string | number | null | undefined>) => string;
  resolveCoverUrl: (item: CartItem) => string | null;
  resolveCoverStatus: (item: CartItem) => CoverStatus;
  onQuantityChange: (itemId: string, quantity: number) => void;
  onRemoveItem: (itemId: string) => Promise<boolean>;
  onAddFromCartItems: (items: CartItem[]) => Promise<boolean>;
};

export function CheckoutItemsSection({
  onFormat, formatSaving, formatDisabled,
  bookTools,
  giftItemId,
  originalPdf = false,
  originalEdition = originalPdf,
  items,
  remainingCartItems,
  selectedCurrency,
  t,
  resolveCoverUrl,
  resolveCoverStatus,
  onQuantityChange,
  onRemoveItem,
  onAddFromCartItems,
}: CheckoutItemsSectionProps) {
  const hasSignatureVoice = items.some(item => isSignatureVoicePackage(item.personalization?.bookType));
  const [isAddFromCartOpen, setIsAddFromCartOpen] = useState(false);
  const [addFromCartSelection, setAddFromCartSelection] = useState<string[]>([]);
  const [pendingAddItemIds, setPendingAddItemIds] = useState<string[]>([]);
  const [pendingRemovalItemIds, setPendingRemovalItemIds] = useState<string[]>([]);
  const addFromCartTriggerRef = useRef<HTMLButtonElement>(null);
  const addFromCartCloseRef = useRef<HTMLButtonElement>(null);
  const removingCheckoutItemIdsRef = useRef(new Set<string>());
  const isAddingFromCartRef = useRef(false);

  const closeAddFromCart = useCallback(() => {
    setIsAddFromCartOpen(false);
    setAddFromCartSelection([]);
    window.requestAnimationFrame(() => addFromCartTriggerRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!isAddFromCartOpen) return;
    const focusFrame = window.requestAnimationFrame(() => addFromCartCloseRef.current?.focus());
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      closeAddFromCart();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [closeAddFromCart, isAddFromCartOpen]);

  const toggleAddFromCart = (itemId: string) => {
    setAddFromCartSelection(prev =>
      prev.includes(itemId) ? prev.filter(id => id !== itemId) : [...prev, itemId]
    );
  };

  const handleRemoveItem = async (itemId: string) => {
    if (removingCheckoutItemIdsRef.current.has(itemId)) return;
    removingCheckoutItemIdsRef.current.add(itemId);
    setPendingRemovalItemIds(prev => [...prev, itemId]);
    try {
      await onRemoveItem(itemId);
    } finally {
      removingCheckoutItemIdsRef.current.delete(itemId);
      setPendingRemovalItemIds(prev => prev.filter(id => id !== itemId));
    }
  };

  const confirmAddFromCart = async () => {
    if (isAddingFromCartRef.current) return;

    const selected = remainingCartItems.filter(item => addFromCartSelection.includes(item.id));
    if (!selected.length) {
      closeAddFromCart();
      return;
    }

    isAddingFromCartRef.current = true;
    setPendingAddItemIds(selected.map(item => item.id));
    setIsAddFromCartOpen(false);
    setAddFromCartSelection([]);
    window.requestAnimationFrame(() => addFromCartTriggerRef.current?.focus());
    try {
      await onAddFromCartItems(selected);
    } finally {
      isAddingFromCartRef.current = false;
      setPendingAddItemIds([]);
    }
  };

  if ([...items, ...remainingCartItems].some(item => !hasCartItemPrice(item))) {
    return <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-rose-700">{CART_PRICE_LOAD_ERROR}</p>;
  }

  const addFromCartDialog = isAddFromCartOpen && typeof document !== 'undefined'
    ? createPortal(
        <div
          className="fixed inset-0 z-[180] grid min-h-dvh place-items-center bg-white/45 p-3 backdrop-blur-md sm:p-6"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) closeAddFromCart();
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-from-cart-title"
            className="flex max-h-[min(86dvh,680px)] w-full max-w-xl flex-col overflow-hidden rounded-[28px] border border-white/80 bg-white/94 shadow-[0_28px_90px_rgba(88,63,31,0.22)] ring-1 ring-amber-100/80 backdrop-blur-2xl"
          >
            <div className="flex items-center justify-between border-b border-amber-100/70 bg-gradient-to-r from-amber-50/95 via-orange-50/70 to-white/90 px-4 py-4 sm:px-5">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/85 text-amber-600 shadow-sm ring-1 ring-amber-100">
                  <ShoppingCart className="h-5 w-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h3 id="add-from-cart-title" className="truncate text-base font-bold text-gray-950 sm:text-lg">
                    {t('checkout.addFromCart')}
                  </h3>
                  <p className="mt-0.5 text-xs font-medium text-slate-500">
                    {remainingCartItems.length} {t(remainingCartItems.length === 1 ? 'cart.miniItem' : 'cart.miniItems')}
                  </p>
                </div>
              </div>
              <button
                ref={addFromCartCloseRef}
                type="button"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full text-slate-500 transition hover:bg-white hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                onClick={closeAddFromCart}
                aria-label={t('common.close')}
                title={t('common.close')}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 sm:p-4">
              {remainingCartItems.length === 0 ? (
                <p className="rounded-2xl border border-dashed border-amber-200 bg-amber-50/60 px-4 py-8 text-center text-sm text-slate-500">
                  {t('checkout.noBookSelected')}
                </p>
              ) : (
                <div className="space-y-2.5">
                  {remainingCartItems.map(item => {
                    const isSelected = addFromCartSelection.includes(item.id);
                    const quantity = item.quantity ?? 1;
                    const displayTitle = resolveCartItemDisplayTitle(item);
                    return (
                      <label
                        key={item.id}
                        className={`grid cursor-pointer grid-cols-[28px_56px_minmax(0,1fr)] items-center gap-3 rounded-2xl border p-3 transition sm:grid-cols-[28px_56px_minmax(0,1fr)_auto] ${
                          isSelected
                            ? 'border-amber-300 bg-amber-50/80 shadow-[0_10px_28px_rgba(217,119,6,0.12)] ring-1 ring-amber-200/70'
                            : 'border-slate-100 bg-white/85 shadow-sm hover:border-amber-200 hover:bg-amber-50/45'
                        }`}
                      >
                        <span className={`flex h-6 w-6 items-center justify-center rounded-md border transition ${
                          isSelected ? 'border-amber-500 bg-amber-500 text-white' : 'border-slate-300 bg-white text-transparent'
                        }`}>
                          <Check className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <input
                          type="checkbox"
                          className="sr-only"
                          checked={isSelected}
                          onChange={() => toggleAddFromCart(item.id)}
                        />
                        <OrderCoverImage
                          creationCover={hasPreviewArtwork(item.personalization?.previewJobId, item.personalization)}
                          cartItemId={item.id}
                          src={resolveCoverUrl(item)}
                          status={resolveCoverStatus(item)}
                          alt={displayTitle}
                          sizes="56px"
                          className="size-14 rounded-lg"
                          imageClassName="object-cover"
                        />
                        <div className="min-w-0">
                          <div className="line-clamp-2 text-sm font-semibold leading-5 text-gray-950">
                            {displayTitle}
                          </div>
                          <div className="mt-1 truncate text-xs text-slate-500">
                            {t('cart.heroLabel')}: {item.personalization?.childName || t('common.unknown')}
                          </div>
                          {item.personalization?.bookType === 'digital' && <PdfOnlyBadge />}
                          {isSignatureVoicePackage(item.personalization?.bookType) ? (
                            <SignatureVoiceBadge className="mt-2" />
                          ) : null}
                          <div className="mt-1 text-xs font-medium text-slate-500 sm:hidden">
                            {t('cart.miniQuantity', { quantity })} -{' '}
                            <span className="font-semibold text-slate-800">
                              {formatCurrencyAmount(cartItemUnitPrice(item) * quantity, selectedCurrency)}
                            </span>
                          </div>
                        </div>
                        <div className="hidden shrink-0 text-right sm:block">
                          <div className="text-sm font-semibold text-gray-950">
                            {formatCurrencyAmount(cartItemUnitPrice(item) * quantity, selectedCurrency)}
                          </div>
                          <div className="mt-1 text-xs text-slate-500">{t('cart.miniQuantity', { quantity })}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-amber-100/70 bg-amber-50/45 px-4 py-4 sm:flex-row sm:justify-end sm:px-5">
              <Button
                variant="ghost"
                className="glass-action-btn glass-action-btn--neutral h-10 w-full rounded-full px-5 text-sm font-semibold text-slate-700 sm:w-auto"
                onClick={closeAddFromCart}
              >
                {t('common.close')}
              </Button>
              <Button
                onClick={() => void confirmAddFromCart()}
                disabled={addFromCartSelection.length === 0}
                className="glass-action-btn glass-action-btn--brand h-10 w-full rounded-full px-5 text-sm font-semibold sm:w-auto"
              >
                {t('checkout.continue')}
              </Button>
            </div>
          </section>
        </div>,
        document.body
      )
    : null;

  return (
    <>
      <div className="mt-2">
        {items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-gray-200 bg-gray-50 px-4 py-6 text-center text-sm text-gray-500">
            {t('checkout.noBookSelected')}
          </div>
        ) : (
          <div className="space-y-3">
            <CheckoutBookList tools={bookTools}>
              <AnimatePresence initial={false} mode="popLayout">
                {items.map(item => {
                  const isPendingAddition = pendingAddItemIds.includes(item.id);
                  const busy = isPendingAddition || pendingRemovalItemIds.includes(item.id);
                  const displayTitle = resolveCartItemDisplayTitle(item);
                  return (
                    <motion.div
                      layout
                      key={item.id}
                      data-book-row
                      aria-busy={busy}
                      initial={{ opacity: 0, y: 10, scale: 0.985 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, x: -12, scale: 0.985 }}
                      transition={{ duration: 0.18, ease: 'easeOut', layout: { duration: 0.2 } }}
                      className="border-b border-amber-100 py-3 last:border-b-0"
                    >
                      <div className="grid grid-cols-[3.25rem_minmax(0,1fr)] items-start gap-3">
                        <OrderCoverImage
                          creationCover={!originalEdition && hasPreviewArtwork(item.personalization?.previewJobId, item.personalization)}
                          cartItemId={item.id}
                          src={resolveCoverUrl(item)}
                          status={resolveCoverStatus(item)}
                          alt={displayTitle}
                          sizes="52px"
                          className="size-[3.25rem] rounded-md"
                          imageClassName="object-contain"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
                            <h3 className="min-w-0 flex-[1_1_8rem] break-words text-sm font-semibold leading-snug text-slate-900">{displayTitle}</h3>
                            <span className="shrink-0 text-sm font-bold tabular-nums text-slate-900">
                              {formatCurrencyAmount(cartItemUnitPrice(item) * (item.quantity ?? 1), selectedCurrency)}
                            </span>
                          </div>
                          {onFormat && !originalEdition && item.creationId && item.personalization?.previewJobId && item.book.packagePricing ? (
                            <div className={css.format}>
                              <CartFormat item={item} currency={selectedCurrency}
                                busy={!!formatSaving?.(item.id)} disabled={busy || !!formatDisabled} onChange={onFormat} />
                              <span>{item.personalization?.language || t('language.en')}</span>
                            </div>
                          ) : <p className="mt-1 break-words text-xs text-slate-600">
                            {t(originalPdf ? 'checkout.originalPdf' : item.personalization?.bookType === 'digital' ? 'checkout.personalizedPdf' : isSignatureVoicePackage(item.personalization?.bookType) ? 'product.voiceEdition' : 'product.hardcover')}
                            {' · '}{item.personalization?.language || t('language.en')}
                          </p>}
                          {item.id === giftItemId && <p className="mt-1 text-xs font-medium text-amber-800">Gift card applied to one copy</p>}
                          {!originalEdition && <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                            <div className="inline-flex w-fit items-center rounded-lg border border-amber-100">
                              <button
                                type="button"
                                className="inline-flex h-10 w-9 items-center justify-center text-amber-800 hover:bg-amber-50"
                                onClick={() => onQuantityChange(item.id, Math.max(1, (item.quantity ?? 1) - 1))}
                                disabled={busy}
                                aria-label={t('checkout.decreaseQuantity')}
                              >
                                <span aria-hidden="true">−</span>
                              </button>
                              <input
                                type="number"
                                min={1}
                                aria-label={t('checkout.quantity')}
                                value={item.quantity ?? 1}
                                disabled={busy}
                                onChange={(event) => {
                                  const quantity = Number.parseInt(event.target.value, 10);
                                  onQuantityChange(item.id, Number.isNaN(quantity) ? 1 : quantity);
                                }}
                                className="h-10 w-8 appearance-none bg-transparent text-center text-base font-semibold text-slate-800"
                              />
                              <button
                                type="button"
                                className="inline-flex h-10 w-9 items-center justify-center text-amber-800 hover:bg-amber-50"
                                onClick={() => onQuantityChange(item.id, (item.quantity ?? 1) + 1)}
                                disabled={busy}
                                aria-label={t('checkout.increaseQuantity')}
                              >
                                <span aria-hidden="true">+</span>
                              </button>
                            </div>
                            <button type="button" className="min-h-10 text-xs font-semibold text-rose-700 hover:underline"
                              onClick={() => void handleRemoveItem(item.id)} disabled={busy}>
                              {t('common.remove')}
                            </button>
                            {busy ? (
                              <LoaderCircle className="h-4 w-4 animate-spin text-amber-600" aria-label={t('common.loading')} />
                            ) : null}
                          </div>}
                        </div>
                      </div>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </CheckoutBookList>
            {hasSignatureVoice ? (
              <SignatureVoiceEditionNotice variant="checkout" compact className="mt-3" />
            ) : null}
          </div>
        )}
        {!originalEdition && <div className="pt-4">
          <Button
            ref={addFromCartTriggerRef}
            variant="outline"
            className="glass-action-btn glass-action-btn--neutral h-11 w-full rounded-full px-5 text-sm font-semibold text-slate-700 md:h-12 md:text-base"
            disabled={remainingCartItems.length === 0 || pendingAddItemIds.length > 0 || pendingRemovalItemIds.length > 0}
            onClick={() => setIsAddFromCartOpen(true)}
          >
            {t('checkout.addFromCart')}
          </Button>
        </div>}
      </div>
      {addFromCartDialog}
    </>
  );
}
