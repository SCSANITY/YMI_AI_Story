'use client';

import { Suspense, useEffect, useMemo, useRef, useState, useCallback, useLayoutEffect } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronLeft, LoaderCircle } from 'lucide-react';
import { useGlobalContext } from '@/contexts/GlobalContext';
import { cartItemUnitPrice, hasCartItemPrice, CART_PRICE_LOAD_ERROR } from '@/lib/cart-price';
import { AddressFormSection } from './AddressFormSection';
import { CheckoutContactSection } from './CheckoutContactSection';
import { useRemovalConfirmation } from '@/components/cart/BookRemoval';
import type { PurchasePackageType } from '@/lib/purchase-configuration';
import { createCheckoutReturns } from '@/lib/checkout-returns';
import { requestBookRemoval } from '@/lib/book-removal';
import { CheckoutItemsSection } from './CheckoutItemsSection';
import { CheckoutSummaryPanel } from './CheckoutSummaryPanel';
import { CurrencyPicker } from './CurrencyPicker';
import { DiscountSection, type RewardVoucher } from './DiscountSection';
import { MobilePaymentBar, PaymentActions } from './PaymentActions';
import { useI18n } from '@/lib/useI18n';
import {
  CheckoutCurrency,
  convertUsdToCurrency,
  formatCurrencyAmount,
  formatMajorCurrencyValue,
  fromMinorUnit,
  toMinorUnit,
  toChargeCurrency,
} from '@/lib/locale-pricing';
import { fetchPublishedLegalContentSnapshot } from '@/lib/published-legal-content-client';
import type { PublishedLegalContentSnapshot } from '@/lib/published-legal-content-core';
import { canEnterCustomize } from '@/lib/customize-access-client';
import {
  countTrackingItems,
  emitYmiTrackingEvent,
  resolveTrackingFormat,
} from '@/lib/tracking-policy';
import { removeCheckoutPaymentResumeStep } from '@/lib/checkout-step-navigation';
import { recipientAddressIssue } from '@/lib/shipping-address';
import { checkoutShippingInput, useCheckoutShippingQuote, type RestoredShippingQuote } from './useCheckoutShippingQuote';
import {
  resolveCartItemPreviewCover,
  resolveCartItemPreviewCoverStatus,
} from '@/lib/cart-cover';
import { CheckoutLoadingShell } from './CheckoutLoadingShell';
import type { CheckoutQuote } from '@/lib/checkout-quote';
import { allocateBookGift } from '@/lib/book-gift-price';
import type { OrderDiscountSummary } from '@/lib/discounts';
import {
  capMultiBookOfferToHeadroom,
  computeMultiBookDiscountUsd,
  computeMultiBookSubtotalUsd,
  getMultiBookOfferBadgeLabel,
  normalizeMultiBookOfferRule,
  type MultiBookOfferRule,
} from '@/lib/multi-book-offer-core';
import {
  CheckoutReturnStateError, mergeRestoredFormWithDraft,
  restoreCheckoutOrder,
  type CheckoutAddressForm,
} from '@/lib/checkout-restoration';

const CheckoutPolicyModal = dynamic(
  () => import('./CheckoutPolicyModal').then((module) => module.CheckoutPolicyModal),
  { ssr: false, loading: () => null }
);

type CheckoutPolicyModal = 'shipping' | 'refund' | 'safety' | 'impact' | null;
const EMAIL_FORMAT_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function rememberDiscountCode(code: string | null) {
  try {
    if (code) window.localStorage.setItem('ymi_discount_code', code);
    else window.localStorage.removeItem('ymi_discount_code');
  } catch {
    // Optional browser caching must not turn a successful server save into an error.
  }
}

function CheckoutPageContent() {
  const router = useRouter();
  const { t } = useI18n();
  const searchParams = useSearchParams();
  const {
    user,
    cart,
    cartFormats,
    checkoutItems,
    checkoutLoadError,
    openLoginModal,
    prepareCheckout,
    addToCheckout,
    hydrateCheckoutItems,
    reconcileCartItemPrices,
    registerCheckoutRemoval,
    removeFromCheckout,
    checkoutEmail,
    setCheckoutEmail,
    updateCheckoutQuantity,
    displayCurrency,
    setDisplayCurrency,
    isAuthResolved,
    customerMergeFailed,
    retryCustomerMerge,
  } = useGlobalContext();

  // Identity decisions must only trust the session after Supabase has resolved
  // it; before that, `user` may be a stale local cache entry.
  const sessionUser = isAuthResolved ? user : null;

  const [bookTools, setBookTools] = useState<HTMLDivElement | null>(null);
  // Keep the confirmed rows in GlobalContext until the server has detached them.
  const returns = useRef<ReturnType<typeof createCheckoutReturns> | null>(null);
  const [returnIds, setReturnIds] = useState<string[]>([]);
  const returning = returnIds.length > 0;
  const expediteQuote = useRef(false);
  const [rechecking, setRechecking] = useState(false);
  const [returnError, setReturnError] = useState('');
  const [continuation, setContinuation] = useState<{ selection: string; estimate: string; visit: number; orderId: string | null } | null>(null);
  const stopContinuation = useCallback(() => setContinuation(null), []);
  // Only edits initiated here may be projected. History/Cart entry still waits
  // for any previous visit's writes before restoring or binding the order.
  const [formatEdits, setFormatEdits] = useState<ReadonlySet<string>>(() => new Set());
  const changingFormat = formatEdits.size > 0;
  const selectedItems = useMemo(() => returnIds.length
    ? checkoutItems.filter(row => !returnIds.includes(row.id)) : checkoutItems, [checkoutItems, returnIds]);
  const items = changingFormat ? selectedItems.map(row =>
    formatEdits.has(row.id) ? cartFormats.display(row) : row) : selectedItems;
  const remainingCartItems = returning ? [] : cart.filter(item => !checkoutItems.some(current => current.id === item.id));
  const isMultiOrderCheckout = items.length > 1;
  const priceLoadError = checkoutLoadError || (items.some(item => !hasCartItemPrice(item)) ? CART_PRICE_LOAD_ERROR : null);
  const total = useMemo(
    () => priceLoadError ? 0 : items.reduce((sum, item) => sum + cartItemUnitPrice(item) * (item.quantity ?? 1), 0),
    [items, priceLoadError]
  );
  const isCheckoutPriceReady = items.length > 0 && !priceLoadError;

  const [restoredOrder, setRestoredOrder] = useState<{ key: string; error: string | null; originalPdf?: boolean; originalEdition?: boolean; closed?: 'paid' | 'closed' } | null>(null);
  const [restoreAttempt, setRestoreAttempt] = useState(0);

  // WEB-UIUX-001/34: while the customer merge is incomplete (failed or
  // deferred), checkout reads keep working through the anon-cookie fallback
  // but ownership-sensitive writes would 403. A persistent banner carries the
  // retry entry; every mutation handler below goes through guardMergeHealthy.
  const mergeBannerRef = useRef<HTMLDivElement | null>(null);
  const [isMergeRetrying, setIsMergeRetrying] = useState(false);
  const pendingPaymentAfterMergeRef = useRef(false);
  const handlePlaceOrderRef = useRef<() => void>(() => {});

  const focusMergeBanner = useCallback(() => {
    mergeBannerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, []);

  const handleMergeRetry = useCallback(async (): Promise<boolean> => {
    setIsMergeRetrying(true);
    try {
      const ok = await retryCustomerMerge();
      if (ok) {
        // customerId is unchanged in the deferred case, so the restore cannot
        // rely on restoreKey turning over; bump the explicit restore version.
        setRestoreAttempt((attempt) => attempt + 1);
      } else {
        pendingPaymentAfterMergeRef.current = false;
      }
      return ok;
    } finally {
      setIsMergeRetrying(false);
    }
  }, [retryCustomerMerge]);

  const guardMergeHealthy = useCallback((): boolean => {
    if (!customerMergeFailed) return true;
    focusMergeBanner();
    return false;
  }, [customerMergeFailed, focusMergeBanner]);

  // Quantity changes mutate local state and PATCH the server; while the merge
  // is incomplete both would diverge from the still-anon order rows, so the
  // handler is gated too (zero request, zero local change).
  const quantityQueue = useRef(Promise.resolve());
  const pendingQuantities = useRef(0);
  const [isUpdatingQuantity, setIsUpdatingQuantity] = useState(false);
  const handleQuantityChange = useCallback((itemId: string, quantity: number) => {
    if (!guardMergeHealthy() || updatingItemsRef.current || isPlacingOrderRef.current) return;
    if (returns.current?.has(itemId)) return;
    stopContinuation();
    pendingQuantities.current += 1;
    setIsUpdatingQuantity(true);
    quantityQueue.current = quantityQueue.current.then(async () => {
      // The quantity PATCH checks the *saved* edition, not the closure from
      // before the format change. Do not race that write or retry stale rows.
      if (changingFormat && !await cartFormats.flush(checkoutItems)) return;
      const saved = changingFormat
        ? await updateCheckoutQuantity(itemId, quantity, items.find(row => row.id === itemId)?.personalization?.bookType)
        : await updateCheckoutQuantity(itemId, quantity);
      if (saved === false) {
        setFormError(t('checkout.quantitySaveError'));
      }
    }).finally(() => {
      pendingQuantities.current -= 1;
      if (pendingQuantities.current === 0) {
        setQuoteRevision(revision => revision + 1);
        setIsUpdatingQuantity(false);
      }
    });
  }, [guardMergeHealthy, t, updateCheckoutQuantity, stopContinuation, cartFormats, changingFormat, checkoutItems, items]);

  // Focus/visibility return heals a deferred merge once the Stripe session has
  // settled; manual banner Retry, payment-inline retry and these listeners all
  // share the single in-flight retry inside GlobalContext.
  useEffect(() => {
    if (!customerMergeFailed || typeof document === 'undefined') return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') void handleMergeRetry();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [customerMergeFailed, handleMergeRetry]);
  const [orderId, setOrderId] = useState<string | null>(null);
  const selectedCurrency = toChargeCurrency(displayCurrency);
  const [appliedDiscountCode, setAppliedDiscountCode] = useState<string | null>(null);
  const [selectedRewardVoucherId, setSelectedRewardVoucherId] = useState<string | null>(null);
  const [selectedRewardVoucherName, setSelectedRewardVoucherName] = useState<string | null>(null);
  const [productDiscount, setProductDiscount] = useState<OrderDiscountSummary['productDiscount']>(null);
  // The existing return transaction releases both discount instruments.
  const bookGift = returning ? undefined : productDiscount?.bookPrice;
  const excludesMultiBook = !returning && Boolean(bookGift || productDiscount?.exclusive);
  const [discountAmountUsd, setDiscountAmountUsd] = useState(0);
  const [quoteRevision, setQuoteRevision] = useState(0);
  const [shippingDiscountAmountUsd, setShippingDiscountAmountUsd] = useState(0);
  const [appliedProductDiscountInstrumentId, setAppliedProductDiscountInstrumentId] = useState<string | null>(null);
  const [appliedShippingDiscountInstrumentId, setAppliedShippingDiscountInstrumentId] = useState<string | null>(null);
  // Code string per discount slot, so a product code AND a shipping code can both show as chips.
  const [appliedProductCode, setAppliedProductCode] = useState<string | null>(null);
  const [appliedShippingCode, setAppliedShippingCode] = useState<string | null>(null);
  const [discountError, setDiscountError] = useState('');
  const [isPaymentOffersOpen, setIsPaymentOffersOpen] = useState(false);
  const [openPolicyModal, setOpenPolicyModal] = useState<CheckoutPolicyModal>(null);
  const [publishedLegalContent, setPublishedLegalContent] =
    useState<PublishedLegalContentSnapshot | null>(null);
  const [policyContentError, setPolicyContentError] = useState<string | null>(null);
  const [isApplyingDiscount, setIsApplyingDiscount] = useState(false);
  const [voucherInventory, setVoucherInventory] = useState<{ customerId: string; vouchers: RewardVoucher[] } | null>(null);
  const rewardVouchers = voucherInventory && voucherInventory.customerId === sessionUser?.customerId ? voucherInventory.vouchers : [];
  const [isRewardVouchersLoading, setIsRewardVouchersLoading] = useState(false);
  const [formError, setFormError] = useState('');
  const [checkoutStarted, setCheckoutStarted] = useState(false);
  const checkoutInitRef = useRef<Promise<string | null> | null>(null);
  const [paymentResumeDismissed, setPaymentResumeDismissed] = useState(false);
  const [saveAddress, setSaveAddress] = useState(false);
  const [reviewAttempted, setReviewAttempted] = useState(false);
  const [booksExpanded, setBooksExpanded] = useState(true);
  const emailEditedRef = useRef(false);
  const [isUpdatingItems, setIsUpdatingItems] = useState(false);
  const updatingItemsRef = useRef(false);
  const trackedCheckoutOrderIdsRef = useRef<Set<string>>(new Set());
  const isPlacingOrderRef = useRef<symbol | null>(null);
  const [isPlacingOrder, setIsPlacingOrder] = useState(false);
  const stripeCheckoutEnabled = Boolean(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY);
  const resolveCheckoutItemCoverUrl = resolveCartItemPreviewCover;
  const resolveCheckoutItemCoverStatus = resolveCartItemPreviewCoverStatus;

  useEffect(() => {
    if (!openPolicyModal) return;
    const controller = new AbortController();
    let active = true;

    fetchPublishedLegalContentSnapshot(controller.signal)
      .then((content) => {
        if (!active) return;
        setPolicyContentError(null);
        setPublishedLegalContent(content);
      })
      .catch((error) => {
        if (!active || controller.signal.aborted) return;
        setPolicyContentError(
          error instanceof Error ? error.message : 'Policy content is unavailable'
        );
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [openPolicyModal]);

  // Multi-book offer: display-only client recalculation; the session route is
  // authoritative. Client uses the same effective-amount cap as the server.
  const [multiBookRule, setMultiBookRule] = useState<MultiBookOfferRule | null>(null);
  useEffect(() => {
    let active = true;
    fetch('/api/multi-book-offer', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (active) setMultiBookRule(normalizeMultiBookOfferRule(data)); })
      .catch(() => { if (active) setMultiBookRule(null); });
    return () => { active = false; };
  }, []);
  const multiBookItems = useMemo(
    () => items.map((item) => ({ quantity: item.quantity, unitPriceUsd: cartItemUnitPrice(item) })),
    [items]
  );
  const multiBookSubtotalUsd = useMemo(() => computeMultiBookSubtotalUsd(multiBookItems), [multiBookItems]);
  const [restoredShippingQuote, setRestoredShippingQuote] = useState<RestoredShippingQuote | null>(null);
  const [isCheckoutDraftHydrated, setIsCheckoutDraftHydrated] = useState(false);
  const [form, setForm] = useState<CheckoutAddressForm>({
    firstName: '',
    lastName: '',
    email: checkoutEmail || '',
    country: '',
    shippingRegionKey: '',
    shippingDestinationLabel: '',
    region: '',
    city: '',
    addressLine1: '',
    addressLine2: '',
    addressLine3: '',
    zip: '',
    phone: '',
    company: '',
    recipientEmail: '',
    vatNumber: '',
    eoriNumber: '',
    iossNumber: '',
  });
  const checkoutContactEmail = form.email.trim();
  const selectedIdsFromQuery = useMemo(() => {
    const raw = searchParams?.get('ids');
    if (!raw) return [];
    return raw
      .split(',')
      .map(value => value.trim())
      .filter(value => value.length > 0);
  }, [searchParams]);

  const queryOrderId = useMemo(() => {
    const raw = searchParams?.get('orderId');
    return raw && raw.trim().length > 0 ? raw.trim() : null;
  }, [searchParams]);
  const queryStep = useMemo(() => {
    const raw = searchParams?.get('step');
    return raw && raw.trim().length > 0 ? raw.trim() : null;
  }, [searchParams]);
  const restoreKey = queryOrderId ? `${queryOrderId}:${user?.customerId ?? 'anon'}:${restoreAttempt}` : null;
  // Format saves belong to the cart. Adding another book belongs only
  // to this visit, shopper and order, even when Next reuses the page.
  const checkoutVisit = useRef(0);
  const leavingCheckout = useRef(false);
  const selectedKey = selectedIdsFromQuery.join(',');
  const reselected = useRef(false);
  // restoreKey follows external orders. The initial /orders/start receipt
  // merely binds this visit and must not cancel a return already on screen.
  const removalScope = useMemo(() => ({ cartFormats, restoreKey, customerId: sessionUser?.customerId }),
    [cartFormats, restoreKey, sessionUser?.customerId]);
  const lastScope = useRef(removalScope);
  const { confirmRemoval, removalDialog, finish: finishConfirmation } = useRemovalConfirmation('return', removalScope);
  const lastSelection = useRef(selectedKey);
  const ownSelections = useRef<string[]>([]);
  const endVisit = useCallback(() => {
    checkoutVisit.current += 1;
    ownSelections.current = [];
    setFormatEdits(new Set());
    checkoutInitRef.current = null;
    stopContinuation();
    if (isPlacingOrderRef.current) {
      isPlacingOrderRef.current = null;
      setIsPlacingOrder(false);
    }
    if (returns.current) {
      returns.current.stop();
      returns.current = null;
      setReturnIds([]);
      setRechecking(false);
    }
    finishConfirmation(false);
  }, [finishConfirmation, stopContinuation]);
  useLayoutEffect(() => {
    window.addEventListener('pagehide', endVisit);
    return () => {
      window.removeEventListener('pagehide', endVisit);
      checkoutVisit.current += 1;
      checkoutInitRef.current = null;
      returns.current?.stop();
    };
  }, [endVisit]);
  useLayoutEffect(() => {
    if (lastSelection.current !== selectedKey) reselected.current = true;
    if (lastScope.current !== removalScope) {
      lastScope.current = removalScope;
      lastSelection.current = selectedKey;
      endVisit();
      return;
    }
    if (lastSelection.current === selectedKey) return;
    lastSelection.current = selectedKey;
    // Next may coalesce replaceState updates for several confirmed batches.
    const index = ownSelections.current.indexOf(selectedKey);
    if (index === -1) endVisit();
    else ownSelections.current.splice(0, index + 1);
  }, [selectedKey, removalScope, endVisit]);

  const isOrderRestoring = Boolean(restoreKey && restoredOrder?.key !== restoreKey);
  const orderRestoreError = restoredOrder?.key === restoreKey ? restoredOrder?.error : null;
  const closedOrderState = restoredOrder?.key === restoreKey ? restoredOrder?.closed : null;
  // History can enter Checkout without CartPage's flush. Wait for the
  // relevant order before restoring, quoting, or creating its checkout.
  const waitingLine = [...items, ...cart].find(line =>
    (items.includes(line) || selectedIdsFromQuery.includes(line.id) ||
      (queryOrderId && line.orderId === queryOrderId)) && !formatEdits.has(line.id) && cartFormats.blocked(line.id));
  const formatError = waitingLine && cartFormats.issue(waitingLine.id)?.message;
  const waitingForFormat = !!waitingLine;
  const checkoutStateReady = !waitingForFormat && !isOrderRestoring && !orderRestoreError && !closedOrderState;

  const originalPdf = Boolean(restoreKey && restoredOrder?.key === restoreKey && restoredOrder.originalPdf);
  const digitalOnly = originalPdf || (items.length > 0 && items.every(item => item.personalization?.bookType === 'digital'));
  const originalEdition = Boolean(restoreKey && restoredOrder?.key === restoreKey && restoredOrder.originalEdition);
  const isPaymentReturn = queryStep === 'payment' && !paymentResumeDismissed;
  const { shippingQuote, selectShippingMethod, retryShippingQuote } = useCheckoutShippingQuote(
    form, !digitalOnly && checkoutStateReady && isCheckoutDraftHydrated && items.length > 0, restoredShippingQuote, t,
  );
  const selectedShippingOption = useMemo(() => {
    if (digitalOnly || shippingQuote.status !== 'available') return null;
    return (
      shippingQuote.options.find((option) => option.methodCode === shippingQuote.selectedMethod) ??
      shippingQuote.options[0] ??
      null
    );
  }, [digitalOnly, shippingQuote.options, shippingQuote.selectedMethod, shippingQuote.status]);
  const shippingAmountUsd = selectedShippingOption ? selectedShippingOption.amountUsd : 0;
  const incomingDiscountCode = useMemo(() => {
    const raw = searchParams?.get('ref');
    return raw && raw.trim().length > 0 ? raw.trim().toUpperCase() : '';
  }, [searchParams]);
  const shippingAddressPayload = useMemo(() => ({
    firstName: form.firstName.trim(),
    lastName: form.lastName.trim(),
    email: form.email.trim(),
    country: form.country.trim().toUpperCase(),
    shippingRegionKey: form.shippingRegionKey.trim(),
    shippingDestinationLabel: form.shippingDestinationLabel.trim(),
    region: form.region.trim(),
    city: form.city.trim(),
    addressLine1: form.addressLine1.trim(),
    addressLine2: form.addressLine2.trim(),
    addressLine3: form.addressLine3.trim(),
    zip: form.zip.trim(),
    phone: form.phone.trim(),
    company: form.company.trim(),
    recipientEmail: form.recipientEmail.trim(),
    vatNumber: form.vatNumber.trim(),
    eoriNumber: form.eoriNumber.trim(),
    iossNumber: form.iossNumber.trim(),
  }), [form]);

  const checkoutShippingContext = useMemo(() => {
    return {
      shippingAddress: digitalOnly ? undefined : shippingAddressPayload,
      shippingAmountUsd,
      shippingMethod: selectedShippingOption?.methodCode ?? null,
      shippingZoneCode: String(selectedShippingOption?.snapshot?.zoneCode ?? ''),
      shippingRateSnapshot: selectedShippingOption?.snapshot ?? null,
    };
  }, [digitalOnly, selectedShippingOption, shippingAddressPayload, shippingAmountUsd]);

  const addressIssue = digitalOnly ? null : recipientAddressIssue(shippingAddressPayload);
  const contactIssue = EMAIL_FORMAT_PATTERN.test(checkoutContactEmail) ? null : 'email';
  const invalidField = contactIssue ?? addressIssue;
  const canUseShippingQuote = digitalOnly || (shippingQuote.status === 'available' && Boolean(selectedShippingOption));

  const paymentBusy = isPlacingOrder || isApplyingDiscount || isUpdatingItems || isUpdatingQuantity;
  let discountBlockMessage = '';
  if (!orderId || !checkoutStateReady || paymentBusy || returning || changingFormat || continuation) discountBlockMessage = t('checkout.orderNotReadyError');
  else if (contactIssue) discountBlockMessage = t('checkout.emailInvalidError');
  else if (!canUseShippingQuote) {
    if (shippingQuote.status === 'loading') discountBlockMessage = t('checkout.discountShippingLoading');
    else if (shippingQuote.status === 'error' || shippingQuote.status === 'unavailable') {
      discountBlockMessage = shippingQuote.message || t('checkout.shippingUnavailable');
    } else discountBlockMessage = t('checkout.discountShippingNeeded');
  }

  const expectedBooks = useMemo(() => items.map(item => ({
    id: item.id, quantity: item.quantity ?? 1, format: item.personalization?.bookType,
  })), [items])

  const quoteRequest = useMemo(() => {
    if (!checkoutStateReady || !isCheckoutDraftHydrated || !isCheckoutPriceReady || !orderId ||
      !canUseShippingQuote || returning || changingFormat || isApplyingDiscount || isUpdatingQuantity || isUpdatingItems || customerMergeFailed || invalidField) return null;
    return {
      orderId,
      email: checkoutContactEmail,
      customerId: sessionUser?.customerId ?? null,
      expectedBooks,
      currency: selectedCurrency,
      shippingAddress: digitalOnly ? undefined : shippingAddressPayload,
      shippingMethod: selectedShippingOption?.methodCode,
    };
  }, [checkoutStateReady, isCheckoutDraftHydrated, isCheckoutPriceReady, returning, changingFormat, orderId, canUseShippingQuote, isApplyingDiscount, isUpdatingQuantity, isUpdatingItems, invalidField,
    customerMergeFailed, checkoutContactEmail, sessionUser?.customerId, selectedCurrency,
    expectedBooks, digitalOnly, shippingAddressPayload, selectedShippingOption?.methodCode]);
  const quoteKey = quoteRequest
    ? JSON.stringify([quoteRequest, quoteRevision, shippingAmountUsd, items.map(item => [item.id, item.quantity, cartItemUnitPrice(item)])])
    : null;
  const [quoteState, setQuoteState] = useState<{
    key: string;
    quote?: CheckoutQuote;
    error?: 'offer' | 'unavailable';
    changed?: boolean;
  } | null>(null);
  const visibleQuote = quoteState?.key === quoteKey ? quoteState : null;
  const paymentQuote = visibleQuote?.quote;
  const quoteKeyRef = useRef(quoteKey);
  useLayoutEffect(() => { quoteKeyRef.current = quoteKey; }, [quoteKey]);

  useEffect(() => {
    if (!quoteKey || !quoteRequest) return;
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => {
      fetch('/api/checkout/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        cache: 'no-store',
        body: JSON.stringify(quoteRequest),
        signal: controller.signal,
      }).then(async response => {
        const data = await response.json();
        if (!active) return;
        setRechecking(false);
        if (response.ok && data?.quote?.currency === quoteRequest.currency && Number.isSafeInteger(data.quote.totalMinor)) {
          setQuoteState({ key: quoteKey, quote: data.quote });
        } else {
          if (data?.code === 'checkout_offer_unavailable') setIsPaymentOffersOpen(true);
          setQuoteState({ key: quoteKey, error: data?.code === 'checkout_offer_unavailable' ? 'offer' : 'unavailable' });
        }
      }).catch(() => {
        if (active) {
          setRechecking(false);
          setQuoteState({ key: quoteKey, error: 'unavailable' });
        }
      });
    }, expediteQuote.current ? 0 : 250);
    expediteQuote.current = false;
    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [quoteKey, quoteRequest]);

  const displayedSubtotalUsd = paymentQuote?.subtotalUsd ?? total;
  const displayedShippingAmountUsd = paymentQuote?.shippingAmountUsd ?? shippingAmountUsd;
  const displayedShippingSnapshot = paymentQuote
    ? { originalShippingAmountUsd: paymentQuote.originalShippingAmountUsd }
    : selectedShippingOption?.snapshot;
  const displayedDeliveryQuote = paymentQuote
    ? {
        ...shippingQuote,
        options: shippingQuote.options.map(option => option.methodCode === shippingQuote.selectedMethod
          ? { ...option, amountUsd: paymentQuote.shippingAmountUsd, snapshot: displayedShippingSnapshot ?? null }
          : option),
      }
    : shippingQuote;
  const giftAllocation = bookGift && allocateBookGift(items.map(item => ({
    id: item.id, quantity: item.quantity ?? 1, unitPriceUsd: cartItemUnitPrice(item),
    bookFormat: item.personalization?.bookType,
  })), bookGift);
  const discardPriorSavings = returning || changingFormat || rechecking || visibleQuote?.error === 'offer';
  const discountTotalUsd = paymentQuote?.productDiscountUsd ?? giftAllocation?.savingsUsd ??
    (discardPriorSavings ? 0 : Math.min(total, Math.max(0, discountAmountUsd)));

  const multiBookDiscountUsd = useMemo(
    () => paymentQuote?.multiBookDiscountUsd ?? (excludesMultiBook ? 0 : capMultiBookOfferToHeadroom(
      computeMultiBookDiscountUsd(multiBookItems, multiBookRule),
      multiBookSubtotalUsd,
      discountTotalUsd
    )),
    [multiBookItems, multiBookRule, multiBookSubtotalUsd, discountTotalUsd, paymentQuote, excludesMultiBook]
  );
  const multiBookBadgeLabel = useMemo(() => getMultiBookOfferBadgeLabel(multiBookRule), [multiBookRule]);
  const formattedMultiBookDiscount = useMemo(
    () => formatCurrencyAmount(multiBookDiscountUsd, selectedCurrency),
    [multiBookDiscountUsd, selectedCurrency]
  );

  const discountedTotalUsd = useMemo(
    () => Math.max(0, total - discountTotalUsd - multiBookDiscountUsd),
    [discountTotalUsd, multiBookDiscountUsd, total]
  );
  const formattedSubtotal = useMemo(() => formatCurrencyAmount(displayedSubtotalUsd, selectedCurrency), [selectedCurrency, displayedSubtotalUsd]);
  const formattedDiscount = useMemo(
    () => formatCurrencyAmount(discountTotalUsd, selectedCurrency),
    [discountTotalUsd, selectedCurrency]
  );
  const shippingDiscountTotalUsd = useMemo(
    () => paymentQuote?.shippingDiscountUsd ?? (discardPriorSavings ? 0 : Math.min(shippingAmountUsd, Math.max(0, shippingDiscountAmountUsd))),
    [shippingAmountUsd, shippingDiscountAmountUsd, paymentQuote, discardPriorSavings]
  );
  const netShippingAmountUsd = useMemo(
    () => Math.max(0, displayedShippingAmountUsd - shippingDiscountTotalUsd),
    [displayedShippingAmountUsd, shippingDiscountTotalUsd]
  );
  const orderTotalUsd = useMemo(
    () => discountedTotalUsd + netShippingAmountUsd,
    [discountedTotalUsd, netShippingAmountUsd]
  );
  const formattedShipping = useMemo(
    () => formatCurrencyAmount(displayedShippingAmountUsd, selectedCurrency),
    [selectedCurrency, displayedShippingAmountUsd]
  );
  const formattedShippingDiscount = useMemo(
    () => formatCurrencyAmount(shippingDiscountTotalUsd, selectedCurrency),
    [selectedCurrency, shippingDiscountTotalUsd]
  );
  const formattedTotal = useMemo(
    () => paymentQuote
      ? formatMajorCurrencyValue(fromMinorUnit(paymentQuote.totalMinor, paymentQuote.currency), paymentQuote.currency)
      : formatCurrencyAmount(orderTotalUsd, selectedCurrency),
    [orderTotalUsd, selectedCurrency, paymentQuote]
  );
  const discountSummaryLabel = useMemo(() => {
    const lines: string[] = [];
    if (discountTotalUsd > 0) {
      lines.push(`${appliedProductCode || selectedRewardVoucherName || 'YMI'} · -${formattedDiscount}`);
    }
    if (multiBookDiscountUsd > 0) {
      lines.push(`${t('checkout.multiBookOffer')} · -${formattedMultiBookDiscount}`);
    }
    if (shippingDiscountTotalUsd > 0) {
      lines.push(`${appliedShippingCode || selectedRewardVoucherName || 'Free shipping'} · -${formattedShippingDiscount}`);
    }
    return lines.join(' + ');
  }, [
    appliedProductCode,
    appliedShippingCode,
    discountTotalUsd,
    formattedDiscount,
    formattedMultiBookDiscount,
    formattedShippingDiscount,
    multiBookDiscountUsd,
    selectedRewardVoucherName,
    shippingDiscountTotalUsd,
    t,
  ]);

  const handleCurrencyChange = useCallback((currency: CheckoutCurrency) => {
    stopContinuation();
    setDisplayCurrency(currency);
    setQuoteRevision(revision => revision + 1);
  }, [setDisplayCurrency, stopContinuation]);

  const primaryCheckoutItem = useMemo(() => (items.length === 1 ? items[0] : null), [items]);
  const checkoutSourceTarget = useMemo(() => {
    if (!primaryCheckoutItem?.bookID) {
      return {
        href: '/cart',
        label: isMultiOrderCheckout ? t('checkout.backToCart') : t('common.back'),
        creationId: null as string | null,
        previewJobId: null as string | null,
        coverUrl: null as string | null,
      };
    }

    if (originalEdition) {
      return {
        href: `/personalize/${encodeURIComponent(primaryCheckoutItem.bookID)}`,
        label: t('checkout.backToStory'),
        creationId: null, previewJobId: null, coverUrl: null,
      };
    }

    const creationId = primaryCheckoutItem.creationId ?? primaryCheckoutItem.personalization?.creationId ?? null;
    const previewJobId = primaryCheckoutItem.personalization?.previewJobId ?? null;

    if (!creationId && !previewJobId) {
      return {
        href: '/cart',
        label: isMultiOrderCheckout ? t('checkout.backToCart') : t('common.back'),
        creationId: null as string | null,
        previewJobId: null as string | null,
        coverUrl: null as string | null,
      };
    }

    const params = new URLSearchParams({ view: 'preview' });
    if (creationId) params.set('creationId', creationId);
    if (previewJobId) params.set('jobId', previewJobId);

    return {
      href: `/personalize/${primaryCheckoutItem.bookID}?${params.toString()}`,
      label: t('checkout.backToPreview'),
      creationId,
      previewJobId,
      coverUrl: resolveCheckoutItemCoverUrl(primaryCheckoutItem),
    };
  }, [originalEdition, isMultiOrderCheckout, primaryCheckoutItem, resolveCheckoutItemCoverUrl, t]);

  useEffect(() => {
    if (queryOrderId && queryOrderId !== orderId) {
      setOrderId(queryOrderId);
    }
  }, [queryOrderId, orderId]);

  // The page is the single owner of the browser checkout draft: it hydrates
  // once on a fresh checkout and persists updates from both visible sections.
  useEffect(() => {
    // A pending order restore owns the form until it resolves; persisting the
    // untouched default form now would destroy the shopper's saved draft.
    if (queryOrderId) return;
    try {
      const raw = window.localStorage.getItem('ymi_checkout_form');
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        setForm(prev => Object.fromEntries(Object.entries(prev).map(([key, value]) =>
          [key, typeof parsed[key] === 'string' && parsed[key] ? parsed[key] : value]
        )) as CheckoutAddressForm);
      }
    } catch {
      // Missing/malformed/blocked storage never prevents checkout.
    }
    setIsCheckoutDraftHydrated(true);
  }, [queryOrderId]);

  useEffect(() => {
    if (!isCheckoutDraftHydrated || typeof window === 'undefined') return;
    try {
      // Tax identifiers are only kept in the active form or an explicitly saved address.
      window.localStorage.setItem('ymi_checkout_form', JSON.stringify({
        ...form,
        vatNumber: '',
        eoriNumber: '',
        iossNumber: '',
      }));
    } catch {
      // Checkout continues when private browsing blocks local storage.
    }
  }, [form, isCheckoutDraftHydrated]);

  useEffect(() => {
    if (!checkoutStateReady || !isCheckoutDraftHydrated || emailEditedRef.current) return;
    const suggestedEmail = checkoutEmail.trim() || sessionUser?.email?.trim();
    if (suggestedEmail) setForm(current => current.email ? current : { ...current, email: suggestedEmail });
  }, [checkoutEmail, sessionUser?.email, checkoutStateReady, isCheckoutDraftHydrated]);

  useEffect(() => {
    if (!isAuthResolved || !checkoutStateReady || !isCheckoutDraftHydrated || queryOrderId || sessionUser || checkoutEmail || form.email || emailEditedRef.current) return;
    const controller = new AbortController();
    fetch('/api/guest/preview-email', { cache: 'no-store', signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(data => {
        if (!controller.signal.aborted && !emailEditedRef.current && data?.guest && typeof data.email === 'string') {
          setForm(current => current.email ? current : { ...current, email: data.email });
        }
      }).catch(() => {});
    return () => controller.abort();
  }, [isAuthResolved, checkoutStateReady, isCheckoutDraftHydrated, queryOrderId, sessionUser, checkoutEmail, form.email]);

  const applyDiscountSummary = useCallback((summary: OrderDiscountSummary) => {
    setQuoteRevision(revision => revision + 1);
    setDiscountAmountUsd(summary.productDiscountAmountUsd);
    setShippingDiscountAmountUsd(summary.shippingDiscountAmountUsd);
    setAppliedProductDiscountInstrumentId(summary.productDiscountInstrumentId);
    setAppliedShippingDiscountInstrumentId(summary.shippingDiscountInstrumentId);
    setProductDiscount(summary.productDiscount);
    setAppliedProductCode(summary.productDiscount?.label ?? null);
    setAppliedShippingCode(summary.shippingDiscount?.label ?? null);
    setAppliedDiscountCode(summary.productDiscount?.code ?? summary.shippingDiscount?.code ?? null);
    const voucher = [summary.shippingDiscount, summary.productDiscount].find(slot => slot?.instrumentType === 'voucher');
    setSelectedRewardVoucherId(voucher?.instrumentId ?? null);
    setSelectedRewardVoucherName(voucher?.label ?? null);
  }, []);

  useEffect(() => {
    if (waitingForFormat || !queryOrderId || !restoreKey || !isAuthResolved) return;
    let cancelled = false;
    const controller = new AbortController();
    // Capture the browser draft before the restore starts. The effect is keyed
    // by restoreKey (orderId + customerId + attempt), so order switches and
    // retries always re-capture; a late response is dropped by `cancelled`
    // before it can touch the next order's form.
    let draftSnapshot: Partial<CheckoutAddressForm> | null = null;
    try {
      const rawDraft = window.localStorage.getItem('ymi_checkout_form');
      const parsedDraft = rawDraft ? JSON.parse(rawDraft) : null;
      if (parsedDraft && typeof parsedDraft === 'object' && !Array.isArray(parsedDraft)) {
        draftSnapshot = parsedDraft as Partial<CheckoutAddressForm>;
      }
    } catch {
      // Missing/malformed/blocked storage never prevents checkout restore.
    }
    const options = { credentials: 'include' as const, cache: 'no-store' as const, signal: controller.signal };
    const itemsResponsePromise = fetch(`/api/cart?orderId=${encodeURIComponent(queryOrderId)}&status=ordered`, options).catch(() => null);
    fetch(`/api/orders/${encodeURIComponent(queryOrderId)}`, options)
      .then(async (orderResponse) => {
        if (!orderResponse.ok) throw new Error('Unable to restore checkout. Please try again.');
        const data = await orderResponse.json();
        if (!data?.order || data.order.order_id !== queryOrderId) {
          throw new Error('Unable to restore checkout. Please try again.');
        }
        // A paid/closed order does not need ordered cart rows or discount DTOs.
        // Do not disguise its known state as a retryable cart-read failure.
        const restored = restoreCheckoutOrder(data.order);
        const itemsResponse = await itemsResponsePromise;
        if (!itemsResponse?.ok) throw new Error('Unable to restore checkout. Please try again.');
        const cartData = await itemsResponse.json();
        if (!Array.isArray(cartData?.items) || !cartData.items.length) throw new Error('Unable to restore checkout. Please try again.');
        return { ...restored, rows: cartData.items, originalEdition: cartData.originalEdition === true || cartData.originalPdf === true, originalPdf: cartData.originalPdf === true };
      })
      .then(({ form: address, quote, discounts, rows, originalEdition, originalPdf }) => {
        if (cancelled) return;
        hydrateCheckoutItems(rows);
        const restoredForm = mergeRestoredFormWithDraft(address, draftSnapshot);
        setForm(restoredForm);
        emailEditedRef.current = false;
        // The restored order becomes the draft baseline; only now may the
        // persistence effect resume writing to the browser draft.
        setIsCheckoutDraftHydrated(true);
        // A restored rate belongs to the order address, not a draft-refilled destination.
        setRestoredShippingQuote(quote.status === 'available'
          ? { key: JSON.stringify(checkoutShippingInput(address)), quote }
          : null);
        setCheckoutEmail(address.email);
        applyDiscountSummary(discounts);
        setFormError('');
        setDiscountError('');
        setPaymentResumeDismissed(false);
        setRestoredOrder({ key: restoreKey, error: null, originalEdition, originalPdf });
      })
      .catch((error) => {
        if (cancelled) return;
        controller.abort();
        setRestoredOrder(error instanceof CheckoutReturnStateError
          ? { key: restoreKey, error: null, closed: error.outcome }
          : { key: restoreKey, error: 'Unable to restore checkout. Please try again.' });
      });
    return () => { cancelled = true; controller.abort(); };
  }, [waitingForFormat, queryOrderId, restoreKey, isAuthResolved, setCheckoutEmail, hydrateCheckoutItems, applyDiscountSummary]);

  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      isPlacingOrderRef.current = null;
      setIsPlacingOrder(false);
      // bfcache restores React too; explicitly reload the saved order once.
      setPaymentResumeDismissed(false);
      setRestoreAttempt(attempt => attempt + 1);
    };
    window.addEventListener('pageshow', handlePageShow);
    return () => window.removeEventListener('pageshow', handlePageShow);
  }, []);

  useEffect(() => {
    const customerId = sessionUser?.customerId;
    if (!customerId) {
      setVoucherInventory(null);
      setSelectedRewardVoucherId(null);
      return;
    }

    let cancelled = false;
    setIsRewardVouchersLoading(true);

    fetch('/api/checkout/vouchers', {
      credentials: 'include',
      cache: 'no-store',
    })
      .then((res) => (res.ok ? res.json() : { active: [] }))
      .then((data) => {
        if (cancelled) return;
        setVoucherInventory({ customerId, vouchers: Array.isArray(data?.active) ? data.active : [] });
      })
      .catch(() => {
        if (cancelled) return;
        setVoucherInventory(null);
      })
      .finally(() => {
        if (cancelled) return;
        setIsRewardVouchersLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sessionUser?.customerId]);

  useEffect(() => {
    if (leavingCheckout.current || waitingForFormat || queryOrderId) return;
    if (checkoutItems.length > 0) return;
    if (selectedIdsFromQuery.length === 0) return;
    const selected = cart.filter(item => selectedIdsFromQuery.includes(item.id));
    if (selected.length > 0) {
      prepareCheckout(selected);
      return;
    }

    const url = sessionUser?.customerId
      ? `/api/cart?ids=${encodeURIComponent(selectedIdsFromQuery.join(','))}&customerId=${sessionUser.customerId}`
      : `/api/cart?ids=${encodeURIComponent(selectedIdsFromQuery.join(','))}`;

    let cancelled = false;
    fetch(url, { credentials: 'include' })
      .then((res) => {
        if (!res.ok) throw new Error(CART_PRICE_LOAD_ERROR);
        return res.json();
      })
      .then((data) => {
        if (!Array.isArray(data?.items)) throw new Error(CART_PRICE_LOAD_ERROR);
        const items = data.items;
        if (cancelled || !items.length) return;
        hydrateCheckoutItems(items);
      })
      .catch(() => { if (!cancelled) hydrateCheckoutItems(null); });
    return () => { cancelled = true; };
  }, [waitingForFormat, queryOrderId, checkoutItems.length, cart, prepareCheckout, selectedIdsFromQuery, sessionUser?.customerId, hydrateCheckoutItems]);

  const handleFormChange = useCallback((patch: Partial<CheckoutAddressForm>) => {
    stopContinuation();
    if ('email' in patch) emailEditedRef.current = true;
    if (['country', 'shippingRegionKey', 'shippingDestinationLabel', 'region', 'city', 'zip', 'addressLine1'].some(key => key in patch)) setRestoredShippingQuote(null);
    setForm(current => ({ ...current, ...patch }));
    setQuoteRevision(revision => revision + 1);
    setFormError('');
  }, [stopContinuation]);

  const handleShippingMethodChange = (method: Parameters<typeof selectShippingMethod>[0]) => {
    stopContinuation();
    selectShippingMethod(method);
    setQuoteRevision(revision => revision + 1);
    setFormError('');
  };

  const goBackToAddress = useCallback(() => {
    const nextHref = removeCheckoutPaymentResumeStep({
      pathname: window.location.pathname,
      search: window.location.search,
      hash: window.location.hash,
    });
    if (nextHref) window.history.replaceState(window.history.state, '', nextHref);
    setPaymentResumeDismissed(true);
    setFormError('');
    focusCheckoutSection(digitalOnly ? 'checkout-contact' : 'checkout-address');
  }, [digitalOnly]);

  const reviewOrder = () => focusCheckoutSection('checkout-order-summary');

  const focusInvalidField = () => {
    if (!invalidField) return;
    setReviewAttempted(true);
    const field = invalidField === 'name' ? 'lastName' : invalidField;
    window.requestAnimationFrame(() => document.getElementById(`checkout-${field}`)?.focus());
  };

  const goBackToSource = useCallback(() => {
    if (
      checkoutSourceTarget.creationId &&
      typeof window !== 'undefined'
    ) {
      try {
        window.sessionStorage.setItem(
          `ymi_preview_${checkoutSourceTarget.creationId}`,
          JSON.stringify({
            coverUrl: checkoutSourceTarget.coverUrl,
            jobId: checkoutSourceTarget.previewJobId,
          })
        );
      } catch {
        // Ignore cache write failures and continue navigation.
      }
    }
    void (async () => {
      const allowed = await canEnterCustomize();
      if (!allowed) return;
      router.push(checkoutSourceTarget.href);
    })();
  }, [checkoutSourceTarget, router]);

  const applyDiscountCode = useCallback(async (rawCode: string) => {
    if (!guardMergeHealthy()) return false;
    if (!orderId || discountBlockMessage) {
      setDiscountError(discountBlockMessage || t('checkout.orderNotReadyError'));
      return false;
    }

    const code = rawCode.trim().toUpperCase();
    if (!code) return false;
    setDiscountError('');
    setIsApplyingDiscount(true);

    try {
      const response = await fetch('/api/checkout/apply-promo-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          orderId,
          code,
          customerId: sessionUser?.customerId ?? null,
          email: checkoutContactEmail.trim().toLowerCase() || null,
          ...(!digitalOnly && {
            shippingAmountUsd,
            shippingMethod: checkoutShippingContext.shippingMethod,
            shippingZoneCode: checkoutShippingContext.shippingZoneCode,
            shippingRateSnapshot: checkoutShippingContext.shippingRateSnapshot,
          }),
        }),
      });

      const data = response.ok ? await response.json() : await response.json().catch(() => null);
      if (!response.ok || !data?.ok) {
        setDiscountError(data?.error || t('checkout.discountApplyError'));
        return false;
      }

      applyDiscountSummary(data);

      if (data.code) rememberDiscountCode(data.code);

      return true;
    } catch {
      setDiscountError(t('checkout.discountApplyError'));
      return false;
    } finally {
      setIsApplyingDiscount(false);
    }
  }, [applyDiscountSummary, digitalOnly, discountBlockMessage, checkoutContactEmail, checkoutShippingContext, orderId, shippingAmountUsd, t, sessionUser?.customerId, guardMergeHealthy]);

  const applyRewardVoucher = useCallback(async (instrumentId?: string) => {
    if (!guardMergeHealthy()) return false;
    if (!orderId || discountBlockMessage) {
      setDiscountError(discountBlockMessage || t('checkout.orderNotReadyError'));
      return false;
    }
    if (!sessionUser?.customerId) {
      setDiscountError(t('checkout.rewardVoucherAccountRequired'));
      return false;
    }

    setDiscountError('');
    setIsApplyingDiscount(true);

    try {
      const response = await fetch('/api/checkout/apply-voucher', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          orderId,
          instrumentId: instrumentId ?? '',
          ...(!digitalOnly && {
            shippingAmountUsd,
            shippingMethod: checkoutShippingContext.shippingMethod,
            shippingZoneCode: checkoutShippingContext.shippingZoneCode,
            shippingRateSnapshot: checkoutShippingContext.shippingRateSnapshot,
          }),
        }),
      });

      const data = response.ok ? await response.json() : await response.json().catch(() => null);
      if (!response.ok || !data?.ok) {
        setDiscountError(data?.error || t('checkout.discountApplyError'));
        return false;
      }

      applyDiscountSummary(data);

      rememberDiscountCode(null);

      return true;
    } catch {
      setDiscountError(t('checkout.discountApplyError'));
      return false;
    } finally {
      setIsApplyingDiscount(false);
    }
  }, [applyDiscountSummary, digitalOnly, discountBlockMessage, checkoutShippingContext, orderId, shippingAmountUsd, t, sessionUser?.customerId, guardMergeHealthy]);

  const clearAppliedDiscount = useCallback(async (stackingGroup?: 'product_discount' | 'shipping_discount') => {
    if (!guardMergeHealthy()) return false;
    if (!checkoutStateReady || isApplyingDiscount || returning || changingFormat || continuation || !orderId) return false;
    setDiscountError('');
    setIsApplyingDiscount(true);
    try {
      const response = await fetch('/api/checkout/remove-discount', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ orderId, stackingGroup: stackingGroup ?? null }),
      });
      const data = response.ok ? await response.json() : await response.json().catch(() => null);
      if (!response.ok || !data?.ok) {
        setDiscountError(data?.error || t('checkout.discountApplyError'));
        return false;
      }
      applyDiscountSummary(data);
      if (!data.productDiscountInstrumentId && !data.shippingDiscountInstrumentId) rememberDiscountCode(null);
      return true;
    } catch {
      setDiscountError(t('checkout.discountApplyError'));
      return false;
    } finally {
      setIsApplyingDiscount(false);
    }
  }, [applyDiscountSummary, checkoutStateReady, isApplyingDiscount, returning, changingFormat, continuation, orderId, t, guardMergeHealthy]);

  useEffect(() => {
    if (discountError || appliedDiscountCode || selectedRewardVoucherId || appliedProductDiscountInstrumentId || appliedShippingDiscountInstrumentId) {
      setIsPaymentOffersOpen(true);
    }
  }, [appliedDiscountCode, appliedProductDiscountInstrumentId, appliedShippingDiscountInstrumentId, selectedRewardVoucherId, discountError]);

  const startStripeHostedCheckout = async (mode: 'guest' | 'auth') => {
    if (!checkoutStateReady || isApplyingDiscount || !orderId || !paymentQuote || !quoteKey) {
      setFormError(t('checkout.orderNotReadyError'));
      isPlacingOrderRef.current = null;
      setIsPlacingOrder(false);
      return;
    }

    const visit = checkoutVisit.current;
    const { pathname, search } = window.location;
    const attempt = isPlacingOrderRef.current;
    const acceptResponse = () => {
      if (visit !== checkoutVisit.current || attempt !== isPlacingOrderRef.current) return false;
      if (pathname === window.location.pathname && search === window.location.search && quoteKeyRef.current === quoteKey) return true;
      // Back to address removes only ?step. Release this request's lock even
      // though the customer stayed on this order and the reply is obsolete.
      isPlacingOrderRef.current = null;
      setIsPlacingOrder(false);
      return false;
    };
    setIsPlacingOrder(true);
    setFormError('');
    const payload = {
      orderId,
      email: checkoutContactEmail,
      customerId: sessionUser?.customerId ?? null,
      isGuest: mode === 'guest',
      currency: paymentQuote.currency,
      expectedTotalMinor: paymentQuote.totalMinor,
      expectedQuote: paymentQuote,
      expectedBooks,
      shippingAddress: checkoutShippingContext.shippingAddress,
      shippingAmountUsd: checkoutShippingContext.shippingAmountUsd,
      shippingMethod: checkoutShippingContext.shippingMethod,
      shippingZoneCode: checkoutShippingContext.shippingZoneCode,
      shippingRateSnapshot: checkoutShippingContext.shippingRateSnapshot,
      billingAddress: null,
      items: items.map((item) => ({
        id: item.id,
        quantity: item.quantity ?? 1,
      })),
    };

    try {
      const response = await fetch('/api/checkout/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });

      const data = await response.json();
      if (!acceptResponse()) return;
      if (response.status === 409 && data?.code === 'checkout_offer_unavailable') {
        setQuoteState({ key: quoteKey, error: 'offer' });
        setIsPaymentOffersOpen(true);
        isPlacingOrderRef.current = null;
        setIsPlacingOrder(false);
        return;
      }
      if (response.status === 409 && data?.code === 'checkout_quote_changed' &&
        data.quote?.currency === paymentQuote.currency && Number.isSafeInteger(data.quote.totalMinor)) {
        setQuoteState({ key: quoteKey, quote: data.quote, changed: true });
        isPlacingOrderRef.current = null;
        setIsPlacingOrder(false);
        return;
      }
      if (!response.ok || !data?.url) {
        setFormError(data?.error || t('checkout.stripeStartError'));
        isPlacingOrderRef.current = null;
        setIsPlacingOrder(false);
        return;
      }
      if (saveAddress && !customerMergeFailed && !digitalOnly) {
        // The browser can finish this small, optional write while leaving for Stripe.
        void fetch('/api/user/addresses', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          keepalive: true,
          body: JSON.stringify({ customerId: payload.customerId, address: payload.shippingAddress }),
        }).catch(() => {});
      }
      setCheckoutEmail(payload.email);
      try {
        const recent = JSON.parse(window.localStorage.getItem('ymi_checkout_email_history') ?? '[]');
        const emails = Array.isArray(recent) ? recent.filter(email => typeof email === 'string' && email !== payload.email) : [];
        window.localStorage.setItem('ymi_checkout_email_history', JSON.stringify([payload.email, ...emails].slice(0, 6)));
      } catch {
        // History is optional.
      }
      // A normal browser Back (including a full reload) must know which unpaid
      // order to restore, even when the checkout originally started from ids.
      const returnUrl = new URL(window.location.href);
      returnUrl.searchParams.set('orderId', orderId);
      returnUrl.searchParams.set('step', 'payment');
      window.history.replaceState(window.history.state, '', returnUrl.pathname + returnUrl.search + returnUrl.hash);
      window.location.assign(data.url);
    } catch {
      if (!acceptResponse()) return;
      setFormError(t('checkout.stripeStartError'));
      isPlacingOrderRef.current = null;
      setIsPlacingOrder(false);
    }
  };

  const checkingTotal = rechecking && !visibleQuote && (returning || changingFormat || Boolean(quoteRequest));
  const canContinue = checkingTotal && checkoutStateReady && isCheckoutDraftHydrated && isCheckoutPriceReady &&
    (Boolean(orderId) || returning || changingFormat) && canUseShippingQuote && !invalidField && !customerMergeFailed && !paymentBusy && stripeCheckoutEnabled;
  // Exclude quoteRevision and the URL cleanup performed by commitRemoval. No other
  // change to the shopper, delivery details or line selection can inherit a click.
  const selection = JSON.stringify([restoreKey, sessionUser?.customerId, isAuthResolved, checkoutContactEmail,
    form, saveAddress, selectedCurrency, selectedShippingOption?.methodCode, expectedBooks, queryStep]);
  const amounts = JSON.stringify([selectedCurrency,
    paymentQuote?.totalMinor ?? toMinorUnit(convertUsdToCurrency(orderTotalUsd, selectedCurrency), selectedCurrency),
    ...[displayedSubtotalUsd, discountTotalUsd, shippingDiscountTotalUsd, multiBookDiscountUsd, displayedShippingAmountUsd,
      displayedShippingSnapshot?.originalShippingAmountUsd ?? displayedShippingAmountUsd].map(value => Math.round(Number(value) * 100)),
  ]);

  const handlePlaceOrder = () => {
    if (items.some(item => cartFormats.blocked(item.id) && !formatEdits.has(item.id))) return;
    if (!checkoutStateReady || isApplyingDiscount || pendingQuantities.current || updatingItemsRef.current || isPlacingOrderRef.current || isPlacingOrder) return;

    if (customerMergeFailed) {
      // Heal the account link before starting payment. On success the effect
      // below re-enters with fresh state, so no stale closure drives the
      // payment request; on failure the banner explains the pause.
      pendingPaymentAfterMergeRef.current = true;
      void handleMergeRetry();
      return;
    }

    const normalizedEmail = checkoutContactEmail.trim();
    if (!normalizedEmail) {
      setFormError(t('checkout.emailRequiredError'));
      return;
    }

    if (!EMAIL_FORMAT_PATTERN.test(normalizedEmail)) {
      setFormError(t('checkout.emailInvalidError'));
      return;
    }

    if (!canUseShippingQuote) {
      setFormError(shippingQuote.message || t('checkout.shippingUnavailable'));
      return;
    }

    if (canContinue) {
      setContinuation({ selection, estimate: amounts, orderId, visit: checkoutVisit.current });
      void returns.current?.flush();
      if (changingFormat) void cartFormats.flush(checkoutItems);
      return;
    }
    if (changingFormat || returns.current || addressIssue || !paymentQuote || quoteKeyRef.current !== quoteKey) return;

    const effectiveIdentityMode: 'guest' | 'auth' = sessionUser?.email ? 'auth' : 'guest';

    isPlacingOrderRef.current = Symbol('checkout payment');
    if (!stripeCheckoutEnabled) {
      setFormError(t('checkout.stripeStartError'));
      isPlacingOrderRef.current = null;
      return;
    }
    void startStripeHostedCheckout(effectiveIdentityMode);
  };

  // Keep a fresh-closure ref so the post-merge re-entry never runs stale state.
  useEffect(() => {
    handlePlaceOrderRef.current = handlePlaceOrder;
  });

  useEffect(() => {
    // Consume the pending payment intent only once the post-merge restore has
    // finished; otherwise handlePlaceOrder early-returns on checkoutStateReady
    // and the intent would be lost.
    if (customerMergeFailed || !checkoutStateReady || !paymentQuote || !pendingPaymentAfterMergeRef.current) return;
    pendingPaymentAfterMergeRef.current = false;
    handlePlaceOrderRef.current();
  }, [customerMergeFailed, checkoutStateReady, paymentQuote]);

  useEffect(() => {
    if (!continuation) return;
    if (continuation.visit !== checkoutVisit.current || continuation.selection !== selection ||
      (continuation.orderId && continuation.orderId !== orderId) ||
      customerMergeFailed || paymentBusy || !checkoutStateReady || openPolicyModal || (!canContinue && !paymentQuote)) {
      stopContinuation();
      return;
    }
    if (returning || !paymentQuote || !visibleQuote) return;
    stopContinuation();
    if (continuation.estimate !== amounts) {
      setQuoteState({ ...visibleQuote, changed: true });
      return;
    }
    handlePlaceOrderRef.current();
  }, [continuation, selection, amounts, orderId, returning, customerMergeFailed, paymentBusy,
    checkoutStateReady, openPolicyModal, canContinue, paymentQuote, visibleQuote, stopContinuation]);

  const startCheckoutForItems = useCallback(async (selected: typeof items, visit: number, targetOrder: string | null) => {
    if (!selected.length) return null;
    if (!guardMergeHealthy()) return null;
    const payload = {
      customerId: sessionUser?.customerId ?? null,
      orderId: targetOrder,
      selectionSource: targetOrder ? undefined : 'cart',
      email: checkoutContactEmail || null,
        items: selected.map(item => ({
          cartItemId: item.id,
          expectedFormat: item.personalization?.bookType,
          creationId: item.creationId ?? item.personalization?.creationId ?? null,
          quantity: item.quantity ?? 1,
        })),
      };

    const response = await fetch('/api/orders/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload),
    });
    if (visit !== checkoutVisit.current) return null;
    if (!response.ok) {
      if (response.status === 409) setFormError('Your books changed. Refresh your cart before continuing.');
      return null;
    }
    const data = await response.json();
    if (visit !== checkoutVisit.current) return null;
    const confirmedOrder = data?.orderId ?? targetOrder;
    if (typeof confirmedOrder !== 'string' || !confirmedOrder.trim() || (targetOrder && targetOrder !== confirmedOrder)) return null;
    if (data?.discounts) applyDiscountSummary(data.discounts);
    if (Array.isArray(data?.items)) {
      reconcileCartItemPrices(data.items, confirmedOrder);
    }
    if (!targetOrder) setOrderId(confirmedOrder);
    setCheckoutStarted(true);
    return confirmedOrder;
  }, [sessionUser?.customerId, checkoutContactEmail, reconcileCartItemPrices, guardMergeHealthy, applyDiscountSummary]);

  // History may still list a book removed in Cart, or omit an earlier addition.
  // After an in-place change, wait for the whole new selection in either direction.
  const selectionMismatch = selectedIdsFromQuery.length > 0 &&
    (checkoutItems.length !== selectedIdsFromQuery.length ||
      checkoutItems.some(item => !selectedIdsFromQuery.includes(item.id)));
  const initializeCheckout = useCallback(() => {
    if (reselected.current && selectionMismatch) return Promise.resolve(null);
    // The first effect and early edits share the original (unprojected) rows.
    if (checkoutInitRef.current) return checkoutInitRef.current;
    const visit = checkoutVisit.current;
    const receipt = startCheckoutForItems(checkoutItems, visit, null).catch(() => null).then(id => {
      if (visit !== checkoutVisit.current) return null;
      if (!id) {
        checkoutInitRef.current = null;
        setFormError(error => error || t('checkout.orderNotReadyError'));
      }
      return id;
    });
    checkoutInitRef.current = receipt;
    return receipt;
  }, [checkoutItems, startCheckoutForItems, selectionMismatch, t]);

  const replaceSelection = useCallback((rows: typeof checkoutItems) => {
    const url = new URL(window.location.href);
    const current = url.searchParams.get('ids');
    if (!current) return;
    const next = [...new Set(rows.map(item => item.id))].join(',');
    if (next === current) return;
    ownSelections.current.push(next);
    url.searchParams.set('ids', next);
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  }, []);

  const handleFormatChange = (item: typeof items[number], target: PurchasePackageType) => {
    if (!guardMergeHealthy() || !checkoutStateReady || originalEdition || !isAuthResolved ||
        isApplyingDiscount || isPlacingOrderRef.current || updatingItemsRef.current ||
        pendingQuantities.current || returns.current || leavingCheckout.current) return;
    const base = checkoutItems.find(row => row.id === item.id && row.creationId === item.creationId);
    if (!base) return;
    const visit = checkoutVisit.current;
    const current = () => visit === checkoutVisit.current;
    const saved = cartFormats.choose(base, target, { order: orderId ?? initializeCheckout(), current });
    if (!saved) return;

    stopContinuation();
    pendingPaymentAfterMergeRef.current = false;
    setFormError('');
    setReturnError('');
    setDiscountError('');
    setRechecking(true);
    setFormatEdits(ids => new Set(ids).add(item.id));
    // A format change retains the instruments, never the old savings.
    // Only the new server quote can confirm a coupon or shipping discount.
    setDiscountAmountUsd(0);
    setShippingDiscountAmountUsd(0);
    if (formatEdits.has(item.id)) return; // All picks for a line share one completion.
    void saved.then(ok => {
      if (!current()) return;
      if (!ok) {
        stopContinuation();
        const issue = cartFormats.issue(item.id);
        if (issue && !issue.reload) {
          setFormError(issue.message);
          setReturnError(issue.message);
          cartFormats.dismiss(item.id);
        }
      }
      expediteQuote.current = true;
      setQuoteRevision(revision => revision + 1);
      setFormatEdits(ids => {
        const next = new Set(ids);
        next.delete(item.id);
        return next;
      });
    });
  };

  const commitRemoval = useCallback((ids: string[], action: 'return' | 'remove', saved = ids) => {
    if (!ids.length) return;
    const remaining = checkoutItems.filter(item => !saved.includes(item.id));
    if (!remaining.length) {
      // The old ?ids= can render again before Next commits the replacement route.
      leavingCheckout.current = true;
    } else {
      replaceSelection(remaining);
    }
    for (const item of checkoutItems) {
      if (ids.includes(item.id)) removeFromCheckout(item.id, item, action);
    }
    if (!remaining.length) {
      router.replace('/cart');
      return;
    }
    setAppliedDiscountCode(null);
    setSelectedRewardVoucherId(null);
    setSelectedRewardVoucherName(null);
    setDiscountAmountUsd(0);
    setShippingDiscountAmountUsd(0);
    setAppliedProductDiscountInstrumentId(null);
    setAppliedShippingDiscountInstrumentId(null);
    setProductDiscount(null);
    setAppliedProductCode(null);
    setAppliedShippingCode(null);
    setDiscountError('');
  }, [checkoutItems, replaceSelection, removeFromCheckout, router]);

  const handleRemoveCheckoutItem = useCallback(async (itemId: string, action: 'return' | 'remove' = 'return') => {
    const removedItem = items.find(item => item.id === itemId);
    if (!removedItem || (changingFormat && action === 'remove') || !checkoutStateReady || isApplyingDiscount || (action === 'remove' && !orderId)) return false;
    if (!guardMergeHealthy() || updatingItemsRef.current || pendingQuantities.current || isPlacingOrderRef.current) return false;
    if (returns.current && (action === 'remove' || returns.current.has(itemId))) return false;
    const visit = checkoutVisit.current;
    const current = () => visit === checkoutVisit.current;
    const boundOrder = orderId ?? removedItem.orderId ?? null;
    const customerId = sessionUser?.customerId ?? null;
    stopContinuation();
    setFormError('');
    setReturnError('');
    if (action === 'return') {
      if (!returns.current) {
        returns.current = createCheckoutReturns(
          orderId ?? initializeCheckout(),
          async (ids, confirmedOrder) => {
            if (changingFormat && !await cartFormats.flush(checkoutItems)) return {status: 'cancelled'};
            if (!current()) return {status: 'cancelled'};
            return requestBookRemoval('return', ids, confirmedOrder, customerId, () => confirmRemoval('return', ids.length), current);
          },
          setReturnIds,
          (batch, saved) => commitRemoval(batch, 'return', saved),
          result => {
            if (!current()) return;
            returns.current = null;
            expediteQuote.current = true;
            setReturnIds([]);
            setQuoteRevision(revision => revision + 1);
            if (result.status !== 'saved') {
              stopContinuation();
              setRechecking(false);
              if (result.status === 'failed') {
                const message = result.error || t('checkout.removeItemError');
                setFormError(message);
                setReturnError(message);
              }
            }
          },
        );
      }
      setRechecking(true);
      return returns.current.add(itemId);
    }

    // A MiniCart deletion is still a separate, single-line operation.
    updatingItemsRef.current = true;
    setIsUpdatingItems(true);
    try {
      const result = await requestBookRemoval('remove', itemId, boundOrder, customerId, () => confirmRemoval('remove'), current);
      if (result.status === 'cancelled') return true;
      if (result.status === 'failed') {
        setFormError(result.error || t('checkout.removeItemError'));
        return false;
      }
      commitRemoval([itemId], 'remove');
      return true;
    } catch (error) {
      console.error('Checkout item removal failed:', error);
      if (current()) setFormError(t('checkout.removeItemError'));
      return false;
    } finally {
      updatingItemsRef.current = false;
      if (current()) setQuoteRevision(revision => revision + 1);
      setIsUpdatingItems(false);
    }
  }, [items, orderId, commitRemoval, t, sessionUser?.customerId, guardMergeHealthy,
    confirmRemoval, checkoutStateReady, isApplyingDiscount, initializeCheckout, stopContinuation, changingFormat, cartFormats, checkoutItems]);

  useLayoutEffect(() => registerCheckoutRemoval(id => {
    if (checkoutItems.some(item => item.id === id)) return handleRemoveCheckoutItem(id, 'remove');
    // Do not detach a line while its order is still being restored.
    if (isOrderRestoring || selectedIdsFromQuery.includes(id)) return Promise.resolve(false);
    return undefined;
  }), [registerCheckoutRemoval, checkoutItems, handleRemoveCheckoutItem, isOrderRestoring, selectedIdsFromQuery]);

  const handleAddFromCartItems = useCallback(async (selected: typeof items) => {
    if (returns.current) return false;
    stopContinuation();
    if (!selected.length) {
      return true;
    }
    if (!guardMergeHealthy() || updatingItemsRef.current || pendingQuantities.current || isPlacingOrderRef.current) return false;
    updatingItemsRef.current = true;
    setIsUpdatingItems(true);
    setFormError('');
    const visit = checkoutVisit.current;
    try {
      // An addition is incremental even when the first order is still starting.
      // Wait for both prerequisites and never send it as a new Cart selection.
      const [confirmed, boundOrder] = await Promise.all([cartFormats.flush(changingFormat ? [...checkoutItems, ...selected] : selected), orderId ?? initializeCheckout()]);
      if (visit !== checkoutVisit.current) return false;
      if (!confirmed || !boundOrder) {
        setFormError(t('checkout.addItemsError'));
        return false;
      }
      addToCheckout(selected);
      try {
        if (await startCheckoutForItems(selected, visit, boundOrder)) {
          if (visit !== checkoutVisit.current) return false;
          replaceSelection([...checkoutItems, ...selected]);
          return true;
        }
      } catch (error) {
        console.error('Checkout item addition failed:', error);
      }
      if (visit !== checkoutVisit.current) return false;
      selected.forEach(item => removeFromCheckout(item.id));
      setFormError(t('checkout.addItemsError'));
      return false;
    } finally {
      updatingItemsRef.current = false;
      setQuoteRevision(revision => revision + 1);
      setIsUpdatingItems(false);
    }
  }, [cartFormats, addToCheckout, removeFromCheckout, startCheckoutForItems, orderId, initializeCheckout,
    checkoutItems, changingFormat, replaceSelection, t, guardMergeHealthy, stopContinuation]);

  useEffect(() => {
    if (!checkoutStateReady || customerMergeFailed || !checkoutItems.length || checkoutStarted || leavingCheckout.current) return;
    if (orderId) {
      setCheckoutStarted(true);
      return;
    }
    void initializeCheckout();
  }, [checkoutStateReady, checkoutItems, checkoutStarted, orderId, initializeCheckout, customerMergeFailed, removalScope, selectedKey]);

  useEffect(() => {
    if (!checkoutStarted || !orderId || items.length === 0) return;
    if (trackedCheckoutOrderIdsRef.current.has(orderId)) return;

    const trackingItems = items.map((item) => ({
      quantity: item.quantity ?? 1,
      bookType: item.personalization?.bookType,
    }));
    const itemCount = countTrackingItems(trackingItems);
    const format = resolveTrackingFormat(trackingItems);
    const checkoutValue = convertUsdToCurrency(total, selectedCurrency);
    const hasCheckoutValue = Number.isFinite(checkoutValue) && checkoutValue >= 0;
    const payload = {
      ...(itemCount ? { item_count: itemCount } : {}),
      ...(format ? { format } : {}),
      ...(hasCheckoutValue ? { currency: selectedCurrency, value: checkoutValue } : {}),
    };

    trackedCheckoutOrderIdsRef.current.add(orderId);
    emitYmiTrackingEvent('begin_checkout', payload);
  }, [checkoutStarted, items, orderId, selectedCurrency, total]);

  const canPay = !waitingForFormat && (Boolean(paymentQuote) || customerMergeFailed || canContinue);
  const estimating = checkingTotal && canUseShippingQuote && isCheckoutPriceReady;
  const summaryPriceReady = isCheckoutPriceReady && (Boolean(paymentQuote) || estimating);
  const policyModalTitle =
    openPolicyModal === 'shipping'
      ? t('footer.legalTitleShipping')
      : openPolicyModal === 'refund'
      ? t('footer.legalTitleRefund')
      : openPolicyModal === 'safety'
      ? t('footer.legalTitleSafety')
      : openPolicyModal === 'impact'
      ? t('footer.legalTitleImpact')
      : '';
  const policyModalSections =
    openPolicyModal && publishedLegalContent
      ? publishedLegalContent.footerContent[openPolicyModal]
      : [];
  const policyModalEffectiveDate =
    openPolicyModal && publishedLegalContent
      ? publishedLegalContent.footerEffectiveDates[openPolicyModal]
      : '';

  const policyAgreementNotice = (
    <div className="mt-3 rounded-[18px] border border-slate-200/80 bg-white/70 px-4 py-3 text-xs leading-5 text-slate-600 shadow-[inset_0_1px_0_rgba(255,255,255,0.75)]">
      {t('checkout.policyAgreementPrefix')}{' '}
      <button
        type="button"
        onClick={() => setOpenPolicyModal('shipping')}
        className="font-semibold text-amber-700 underline decoration-amber-300 underline-offset-4 transition hover:text-orange-600"
      >
        {t('footer.shippingPolicy')}
      </button>{' '}
      {t('checkout.policyAgreementAnd')}{' '}
      <button
        type="button"
        onClick={() => setOpenPolicyModal('refund')}
        className="font-semibold text-amber-700 underline decoration-amber-300 underline-offset-4 transition hover:text-orange-600"
      >
        {t('footer.refundPolicy')}
      </button>
      ,{' '}
      <button
        type="button"
        onClick={() => setOpenPolicyModal('safety')}
        className="font-semibold text-amber-700 underline decoration-amber-300 underline-offset-4 transition hover:text-orange-600"
      >
        {t('footer.safetyNotice')}
      </button>
      {t('checkout.policyAgreementSuffix')}
    </div>
  );

  const lineError = formatError || (!isOrderRestoring && !orderRestoreError && !closedOrderState && priceLoadError);
  if (lineError) return (
    <div role="alert" className="mx-auto my-10 max-w-xl rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center text-rose-700">
      <p>{lineError}</p>
      <button type="button" className="mt-4 font-semibold underline" onClick={() => router.push('/cart')}>Back to cart</button>
    </div>
  );
  if (waitingForFormat || isOrderRestoring) return <CheckoutLoadingShell />;
  if (closedOrderState) return (
    <div role="status" className="mx-auto my-10 max-w-xl rounded-2xl border border-amber-200 bg-amber-50 p-6 text-center text-slate-700">
      <p>{closedOrderState === 'paid' ? 'This order has been paid.' : 'This checkout is closed.'}</p>
      <a className="mt-4 inline-block font-semibold underline" href={closedOrderState === 'paid' ? `/orders/${encodeURIComponent(queryOrderId ?? '')}` : '/cart'}>
        {closedOrderState === 'paid' ? 'View order' : t('checkout.backToCart')}
      </a>
    </div>
  );
  if (orderRestoreError) return (
    <div role="alert" className="mx-auto my-10 max-w-xl rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center text-rose-700">
      <p>{customerMergeFailed ? t('checkout.restoreAccountLinkFailed') : orderRestoreError}</p>
      <button
        type="button"
        className="mt-4 font-semibold underline disabled:opacity-60"
        disabled={isMergeRetrying}
        onClick={() => {
          // A merge-linked restore failure retries the merge first; only a
          // completed claim makes the customer-path restore succeed.
          if (customerMergeFailed) void handleMergeRetry();
          else setRestoreAttempt(attempt => attempt + 1);
        }}
      >{t('common.retry')}</button>
    </div>
  );


  return (
    <div className="mx-auto max-w-6xl px-3 pb-[calc(7rem+env(safe-area-inset-bottom))] pt-5 sm:px-5 min-[800px]:px-8 min-[800px]:py-8">
      {removalDialog}
      <button type="button" onClick={() => { stopContinuation(); return isPaymentReturn ? goBackToAddress() : goBackToSource(); }}
        className="mb-2 inline-flex min-h-10 items-center gap-1 text-sm font-semibold text-amber-800 hover:underline">
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        {isPaymentReturn ? t(digitalOnly ? 'checkout.backToContact' : 'checkout.backToAddress') : checkoutSourceTarget.label}
      </button>
      <h1 className="mb-4 font-title text-3xl font-bold text-slate-900 min-[800px]:text-4xl">{t('checkout.title')}</h1>

      {customerMergeFailed && (
        <div
          ref={mergeBannerRef}
          role="alert"
          className="mb-4 flex flex-col items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-center text-sm text-amber-800 sm:flex-row sm:justify-between sm:text-left"
        >
          <p>{t('checkout.accountLinkPaused')}</p>
          <button
            type="button"
            onClick={() => void handleMergeRetry()}
            disabled={isMergeRetrying}
            className="shrink-0 rounded-full border border-amber-300 bg-white px-4 py-1.5 font-semibold text-amber-800 transition hover:bg-amber-100 disabled:opacity-60"
          >
            {t('common.retry')}
          </button>
        </div>
      )}

      <div className="grid min-w-0 items-start gap-4 min-[800px]:grid-rows-[auto_1fr] min-[800px]:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] min-[800px]:gap-6">
        <section aria-labelledby="checkout-books-title" className="min-w-0 rounded-2xl border border-amber-100 bg-white/90 p-3 sm:p-4 min-[800px]:col-start-2 min-[800px]:row-start-1">
          <div className="flex items-center justify-between gap-3">
            <h2 id="checkout-books-title" className="font-title text-2xl font-bold text-slate-900">{t('checkout.booksTitle')}</h2>
            <div ref={setBookTools} className="hidden min-[800px]:block" />
            <button type="button" aria-expanded={booksExpanded} aria-controls="checkout-books"
              onClick={() => setBooksExpanded(value => !value)}
              className="min-h-10 shrink-0 px-2 text-sm font-semibold text-amber-800 min-[800px]:hidden">
              {t(booksExpanded ? 'checkout.hideBooks' : 'checkout.showBooks')}
            </button>
          </div>
          {returnError && returnError === formError && <p role="alert" className="text-sm text-rose-700">{returnError}</p>}
          <div id="checkout-books" className={booksExpanded || !items.length ? '' : 'hidden min-[800px]:block'}>
            {returning && !items.length ? (
              <div role="status" className="flex items-center justify-center gap-2 py-8 text-sm text-amber-900">
                <LoaderCircle size={18} className="motion-safe:animate-spin" aria-hidden="true" />
                {t('checkout.movingBooks')}
              </div>
            ) : <CheckoutItemsSection
              bookTools={bookTools}
              onFormat={handleFormatChange}
              formatSaving={id => formatEdits.has(id)}
              formatDisabled={paymentBusy || returning || !isAuthResolved || customerMergeFailed}
              giftItemId={giftAllocation?.selectedItemId}
              originalEdition={originalEdition}
              originalPdf={originalPdf}
              items={items}
              remainingCartItems={remainingCartItems}
              selectedCurrency={selectedCurrency}
              t={t}
              resolveCoverUrl={resolveCheckoutItemCoverUrl}
              resolveCoverStatus={resolveCheckoutItemCoverStatus}
              onQuantityChange={handleQuantityChange}
              onRemoveItem={handleRemoveCheckoutItem}
              onAddFromCartItems={handleAddFromCartItems}
            />}
          </div>
        </section>

        <div hidden={returning && !items.length} className="min-w-0 space-y-3 min-[800px]:col-start-1 min-[800px]:row-span-2 min-[800px]:row-start-1">
          <section id="checkout-contact" tabIndex={-1} className="space-y-3 rounded-2xl border border-amber-100 bg-white/90 p-3 sm:p-4">
            <CheckoutContactSection
              form={form}
              invalidField={reviewAttempted ? invalidField : null}
              userCustomerId={sessionUser?.customerId ?? null}
              isAuthResolved={isAuthResolved}
              t={t}
              onFormChange={handleFormChange}
            />
          </section>
          {!digitalOnly && <section id="checkout-address" tabIndex={-1}
            className="scroll-mt-24 space-y-3 rounded-2xl border border-amber-100 bg-white/90 p-3 sm:p-4">
            <AddressFormSection
              form={form}
              shippingQuote={displayedDeliveryQuote}
              selectedCurrency={selectedCurrency}
              userCustomerId={sessionUser?.customerId ?? null}
              saveAddress={saveAddress}
              isPlacingOrder={isPlacingOrder}
              addressIssue={addressIssue}
              showErrors={reviewAttempted}
              t={t}
              onFormChange={handleFormChange}
              onSaveAddressChange={value => { stopContinuation(); setSaveAddress(value); }}
              onShippingMethodChange={handleShippingMethodChange}
              onRetryShippingQuote={retryShippingQuote}
            />
          </section>}
        </div>

        <section id="checkout-order-summary" hidden={returning && !items.length} tabIndex={-1}
          className="min-w-0 scroll-mt-24 space-y-3 rounded-2xl border border-amber-100 bg-white/90 p-3 sm:p-4 min-[800px]:col-start-2 min-[800px]:row-start-2">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <h2 className="font-title text-2xl font-bold text-slate-900">{t('checkout.summaryTitle')}</h2>
            <CurrencyPicker
              selectedCurrency={selectedCurrency}
              selectedLabel={t('checkout.currencyLabel')}
              t={t}
              onChange={handleCurrencyChange}
            />
          </div>
          <DiscountSection
            isOpen={isPaymentOffersOpen}
            onToggleOpen={() => setIsPaymentOffersOpen((prev) => !prev)}
            t={t}
            isSignedIn={Boolean(sessionUser?.customerId)}
            orderId={orderId}
            canApply={!discountBlockMessage}
            onVoucherSignIn={isAuthResolved && !sessionUser?.customerId
              ? () => openLoginModal('login', checkoutContactEmail.trim() || undefined) : undefined}
            offerUnavailable={visibleQuote?.error === 'offer'}
            allowAutoApply={!queryOrderId}
            incomingDiscountCode={incomingDiscountCode}
            appliedDiscountCode={appliedDiscountCode}
            selectedRewardVoucherId={selectedRewardVoucherId}
            selectedRewardVoucherName={selectedRewardVoucherName}
            appliedProductDiscountInstrumentId={appliedProductDiscountInstrumentId}
            appliedShippingDiscountInstrumentId={appliedShippingDiscountInstrumentId}
            appliedProductCode={appliedProductCode}
            appliedShippingCode={appliedShippingCode}
            discountTotalUsd={discountTotalUsd}
            shippingDiscountTotalUsd={shippingDiscountTotalUsd}
            formattedDiscount={formattedDiscount}
            formattedShippingDiscount={formattedShippingDiscount}
            discountSummaryLabel={discountSummaryLabel}
            currency={selectedCurrency}
            quotedSubtotalUsd={paymentQuote?.subtotalUsd ?? total}
            hasPhysicalBooks={!digitalOnly}
            appliedSavingsUsd={paymentQuote ? paymentQuote.productDiscountUsd + paymentQuote.shippingDiscountUsd : undefined}
            isApplyingDiscount={isApplyingDiscount}
            discountError={discountError}
            setDiscountError={setDiscountError}
            rewardVouchers={rewardVouchers}
            isRewardVouchersLoading={isRewardVouchersLoading}
            onApplyDiscountCode={applyDiscountCode}
            onApplyRewardVoucher={applyRewardVoucher}
            onClearAppliedDiscount={clearAppliedDiscount}
          />
          <CheckoutSummaryPanel
            estimated={estimating}
            isPriceReady={summaryPriceReady}
            isSubtotalReady={isCheckoutPriceReady}
            showShipping={!digitalOnly}
            shippingStatus={shippingQuote.status}
            estimatedDelivery={selectedShippingOption?.estimatedDelivery}
            discountTotalUsd={discountTotalUsd}
            shippingDiscountTotalUsd={shippingDiscountTotalUsd}
            shippingAmountUsd={displayedShippingAmountUsd}
            shippingRateSnapshot={displayedShippingSnapshot}
            currency={selectedCurrency}
            formattedSubtotal={formattedSubtotal}
            formattedShipping={formattedShipping}
            formattedDiscount={formattedDiscount}
            formattedShippingDiscount={formattedShippingDiscount}
            multiBookDiscountTotalUsd={multiBookDiscountUsd}
            formattedMultiBookDiscount={formattedMultiBookDiscount}
            multiBookBadgeLabel={multiBookBadgeLabel}
            formattedTotal={formattedTotal}
            t={t}
          />
          {checkingTotal && items.length > 0 && (
            <div role="status" className="flex flex-wrap items-center gap-1.5 text-xs text-amber-900">
              <LoaderCircle size={15} className="motion-safe:animate-spin" aria-hidden="true" />
              {t(continuation ? 'checkout.checkBeforePayment' : canContinue ? 'checkout.checkAndContinue' : 'checkout.checkingTotal')}
              {continuation && <button type="button" onClick={stopContinuation}
                className="ml-auto whitespace-nowrap p-0.5 underline underline-offset-4">{t('checkout.stayHere')}</button>}
            </div>
          )}
          {visibleQuote?.changed ? (
            <p role="status" className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{t('checkout.quoteChanged')}</p>
          ) : null}
          {visibleQuote?.error ? (
            <div role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">
              <p>{t(visibleQuote.error === 'offer' ? 'checkout.quoteOfferUnavailable' : 'checkout.quoteUnavailable')}</p>
              <button type="button" className="mt-2 font-semibold underline" onClick={() => setQuoteRevision(revision => revision + 1)}>
                {t('common.retry')}
              </button>
            </div>
          ) : null}
          <PaymentActions
            contactEmail={checkoutContactEmail}
            accountEmail={sessionUser?.email ?? null}
            isSignedIn={Boolean(sessionUser?.customerId)}
            isPlacingOrder={paymentBusy || Boolean(continuation)}
            preparingPayment={Boolean(continuation)}
            canPay={canPay}
            stripeCheckoutEnabled={stripeCheckoutEnabled}
            formError={formError}
            policyAgreementNotice={policyAgreementNotice}
            t={t}
            onPlaceOrder={handlePlaceOrder}
            onReviewOrder={focusInvalidField}
            needsDetails={Boolean(invalidField) && !customerMergeFailed}
            onOpenImpactPolicy={() => setOpenPolicyModal('impact')}
          />
        </section>
      </div>

      <MobilePaymentBar
        visible={items.length > 0 && !openPolicyModal}
        isPriceReady={summaryPriceReady}
        estimated={estimating}
        totalLabel={formattedTotal}
        actionLabel={t('checkout.reviewAndPay')}
        disabled={isPlacingOrder}
        t={t}
        onClick={reviewOrder}
      />

      {openPolicyModal ? (
        <CheckoutPolicyModal
          title={policyModalTitle}
          sections={policyModalSections}
          effectiveDate={policyModalEffectiveDate}
          isLoading={!publishedLegalContent && !policyContentError}
          error={publishedLegalContent ? null : policyContentError}
          t={t}
          onClose={() => setOpenPolicyModal(null)}
        />
      ) : null}

    </div>
  );
}

function CheckoutPageFallback() {
  return <CheckoutLoadingShell />
}

function focusCheckoutSection(id: string) {
  const section = document.getElementById?.(id);
  section?.scrollIntoView({ block: 'start' });
  section?.focus({ preventScroll: true });
}

export default function CheckoutPage() {
  return (
    <Suspense fallback={<CheckoutPageFallback />}>
      <CheckoutPageContent />
    </Suspense>
  )
}
