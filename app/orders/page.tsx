'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { LogIn, Package, UserPlus } from 'lucide-react';
import { useGlobalContext } from '@/contexts/GlobalContext';
import { Button } from '@/components/Button';
import { useI18n } from '@/lib/useI18n';
import {
  isFinishedOrderStatus,
  normalizeOrderStatus,
} from '@/lib/order-status';
import { resolveOrdersPageState } from '@/lib/orders-page-state';
import { OrderTabs } from './OrderTabs';
import { acknowledgeOrderMaterialNotices } from './material-notice-reads';
import { OrdersList } from './OrdersList';
import type { OrderSummary, OrderTab } from './ordersTypes';

type PendingOrderAction = {
  orderId: string;
  action: 'open' | 'continue' | 'delete';
} | null;

const getOrderTab = ({ order_status: status, book_progress: bookProgress, pdf_order_stage }: OrderSummary): OrderTab => {
  if (pdf_order_stage) return pdf_order_stage === 'pdf_ready' ? 'finished' : 'shipping';
  const normalized = normalizeOrderStatus(status)
  if (normalized === 'unpaid') return 'unpaid';
  if (normalized === 'paid' && bookProgress === 'pdf_ready') return 'finished';
  if (isFinishedOrderStatus(normalized)) return 'finished';
  return 'shipping';
};

function OrdersLoadingList() {
  return (
    <div className="space-y-4" aria-label="Loading orders">
      {Array.from({ length: 3 }).map((_, index) => (
        <div
          key={index}
          className="rounded-[22px] border border-white/70 bg-white/75 p-5 shadow-[0_18px_50px_rgba(15,23,42,0.08)]"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-3">
              <div className="h-4 w-40 animate-pulse rounded-full bg-gray-200" />
              <div className="h-3 w-56 max-w-full animate-pulse rounded-full bg-gray-100" />
              <div className="h-3 w-32 animate-pulse rounded-full bg-amber-100/80" />
            </div>
            <div className="flex gap-2">
              <div className="h-9 w-24 animate-pulse rounded-full bg-gray-100" />
              <div className="h-9 w-24 animate-pulse rounded-full bg-amber-100/80" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function OrdersPage() {
  const router = useRouter();
  const { t } = useI18n();
  const {
    user,
    refreshCart,
    isHydrated,
    isAuthResolved,
    checkoutEmail,
    openLoginModal,
  } = useGlobalContext();
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasLoadError, setHasLoadError] = useState(false);
  const [reloadAttempt, setReloadAttempt] = useState(0);
  const [loadedCustomerId, setLoadedCustomerId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<OrderTab>('shipping');
  const [pendingAction, setPendingAction] = useState<PendingOrderAction>(null);

  useEffect(() => {
    const refresh = () => setReloadAttempt(n => n + 1);
    const changed = (event: StorageEvent) => { if (event.key === 'ymi_materials_changed') refresh(); };
    const restored = (event: PageTransitionEvent) => { if (event.persisted) refresh(); };
    window.addEventListener('storage', changed);
    window.addEventListener('pageshow', restored);
    window.addEventListener('ymi-materials-changed', refresh);
    return () => {
      window.removeEventListener('storage', changed);
      window.removeEventListener('pageshow', restored);
      window.removeEventListener('ymi-materials-changed', refresh);
    };
  }, []);
  useEffect(() => {
    const customerId = user?.customerId;
    if (!isHydrated || !isAuthResolved || !customerId) return;

    let cancelled = false;
    setLoading(true);
    setHasLoadError(false);

    fetch('/api/orders?materials=1', {
      credentials: 'include',
      cache: 'no-store',
    })
      .then(async (res) => {
        if (!res.ok) throw new Error('orders_load_failed');
        const data = await res.json();
        if (!Array.isArray(data?.orders)) throw new Error('orders_response_invalid');
        return data;
      })
      .then((data) => {
        if (cancelled) return;
        setOrders(Array.isArray(data?.orders) ? data.orders : []);
      })
      .catch(() => {
        if (cancelled) return;
        setOrders([]);
        setHasLoadError(true);
      })
      .finally(() => {
        if (cancelled) return;
        setLoadedCustomerId(customerId);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isAuthResolved, isHydrated, user?.customerId, reloadAttempt]);

  useEffect(() => {
    const customerId = user?.customerId;
    if (!customerId || customerId !== loadedCustomerId || loading || hasLoadError) return;
    const controller = new AbortController();
    void acknowledgeOrderMaterialNotices(customerId, orders, controller.signal).catch(() => {
      if (!controller.signal.aborted) console.warn('[orders] Material notice acknowledgement unavailable');
    });
    return () => controller.abort();
  }, [user?.customerId, loadedCustomerId, orders, loading, hasLoadError]);

  const grouped = useMemo(() => {
    const shipping = orders.filter((order) => getOrderTab(order) === 'shipping');
    const unpaid = orders.filter((order) => getOrderTab(order) === 'unpaid');
    const finished = orders.filter((order) => getOrderTab(order) === 'finished');
    return { shipping, unpaid, finished };
  }, [orders]);

  const visibleOrders = grouped[activeTab];
  const pageState = resolveOrdersPageState({
    isHydrated,
    isAuthResolved,
    customerId: user?.customerId,
    loadedCustomerId,
    isLoading: loading,
    orderCount: orders.length,
    hasLoadError,
  });

  const handleAccountAction = (mode: 'login' | 'signup') => {
    openLoginModal(mode, checkoutEmail.trim() || undefined);
  };

  const handleDeletePending = async ({order_id: orderId, gift_checkout: gift}: OrderSummary) => {
    if (pendingAction) return;
    const confirmed = window.confirm(t(gift ? 'orders.cancelGiftConfirm' : 'orders.deletePendingConfirm'));
    if (!confirmed) return;

    setPendingAction({ orderId, action: 'delete' });
    try {
      const response = await fetch(`/api/orders/${encodeURIComponent(orderId)}`, {
        method: 'DELETE',
        credentials: 'include',
      });

      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || t('orders.deletePendingFailed'));
      }

      if (gift) {
        setReloadAttempt((attempt) => attempt + 1);
      } else {
        setOrders((prev) => prev.filter((order) => order.order_id !== orderId));
        await refreshCart();
      }
    } catch (error) {
      console.error('Pending order delete failed:', error);
      window.alert(error instanceof Error ? error.message : t('orders.deletePendingFailed'));
    } finally {
      setPendingAction(null);
    }
  };

  const handleOpenOrder = (orderId: string) => {
    if (pendingAction) return;
    setPendingAction({ orderId, action: 'open' });
    router.push(`/orders/${orderId}`);
  };

  const handleContinuePayment = (order: OrderSummary) => {
    if (pendingAction) return;
    setPendingAction({ orderId: order.order_id, action: 'continue' });
    const path = order.gift_checkout ? '/christmas-gift?resume=' : '/checkout?orderId=';
    router.push(path + encodeURIComponent(order.order_id));
  };

  return (
    <div className="page-surface min-h-screen">
    <div className="max-w-6xl mx-auto px-4 md:px-8 pt-24 pb-16">
      <div className="flex items-center gap-3 mb-8">
        <div className="w-10 h-10 rounded-full bg-amber-100 flex items-center justify-center">
          <Package className="h-5 w-5 text-amber-600" />
        </div>
        <div>
          <h1 className="text-2xl md:text-3xl font-title text-gray-900">{t('orders.title')}</h1>
          <p className="text-gray-500 text-sm">{t('orders.subtitle')}</p>
        </div>
      </div>

      {pageState === 'loading' ? (
        <OrdersLoadingList />
      ) : pageState === 'signed_out' ? (
        <div className="rounded-2xl border border-amber-200/70 bg-white/80 px-5 py-8 text-center shadow-sm sm:px-8">
          <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-full bg-amber-100">
            <LogIn className="h-6 w-6 text-amber-700" />
          </div>
          <h2 className="text-xl font-title text-gray-900 md:text-2xl">
            {t('orders.signedOutTitle')}
          </h2>
          <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-gray-600">
            {t('orders.signedOutDescription')}
          </p>
          <div className="mx-auto mt-6 flex max-w-md flex-col gap-3 sm:flex-row sm:justify-center">
            <Button
              size="lg"
              className="w-full gap-2 sm:w-auto"
              onClick={() => handleAccountAction('login')}
            >
              <LogIn className="h-4 w-4" />
              {t('orders.signIn')}
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="w-full gap-2 sm:w-auto"
              onClick={() => handleAccountAction('signup')}
            >
              <UserPlus className="h-4 w-4" />
              {t('orders.createAccount')}
            </Button>
          </div>
          <Button
            variant="ghost"
            className="mt-3"
            onClick={() => router.push('/')}
          >
            {t('common.browseBooks')}
          </Button>
        </div>
      ) : pageState === 'error' ? (
        <div role="alert" className="rounded-2xl border border-amber-200/70 bg-white/80 p-8 text-center">
          <h2 className="text-xl font-title text-gray-900 md:text-2xl">{t('orders.loadFailedTitle')}</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-gray-600">{t('orders.loadFailedDescription')}</p>
          <Button size="lg" className="mt-6 px-8" disabled={loading} onClick={() => setReloadAttempt((attempt) => attempt + 1)}>
            {t('orders.tryAgain')}
          </Button>
        </div>
      ) : pageState === 'empty' ? (
        <div className="rounded-2xl border border-dashed border-gray-200 bg-white/70 p-8 text-center">
          <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-full bg-amber-100">
            <Package className="h-6 w-6 text-amber-600" />
          </div>
          <h2 className="text-xl md:text-2xl font-title text-gray-900">{t('orders.emptyTitle')}</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-gray-600">{t('orders.emptyDescription')}</p>
          <Button size="lg" className="mt-6 px-8" onClick={() => router.push('/')}>
            {t('common.browseBooks')}
          </Button>
        </div>
      ) : (
        <>
          <OrderTabs
            activeTab={activeTab}
            counts={{
              shipping: grouped.shipping.length,
              unpaid: grouped.unpaid.length,
              finished: grouped.finished.length,
            }}
            t={t}
            onChange={setActiveTab}
          />

          <OrdersList
            orders={visibleOrders}
            pendingAction={pendingAction}
            t={t}
            onOpenOrder={handleOpenOrder}
            onContinuePayment={handleContinuePayment}
            onDeletePending={(orderId) => void handleDeletePending(orderId)}
          />
        </>
      )}
    </div>
    </div>
  );
}
