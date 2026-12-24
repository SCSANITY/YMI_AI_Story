'use client'

import { OrderMaterialsSummary } from '@/components/orders/OrderMaterialsSummary'
import { UpgradeEntry } from './upgrade/UpgradeEntry'
import { Download, MapPin } from 'lucide-react'
import OrderCoverImage from '@/components/OrderCoverImage'
import { formatPaidAmount } from '@/lib/order-upgrade-payment'
import { formatMajorCurrencyValue } from '@/lib/locale-pricing'
import type { OrderDetail, OrderItem } from './orderDetailTypes'
import { PdfOnlyBadge, SignatureVoiceBadge, SignatureVoiceEditionNotice } from '@/components/SignatureVoiceEditionNotice'
import { isSignatureVoicePackage } from '@/lib/signature-voice'

type OrderDetailPanelsProps = {
  items: OrderItem[]
  order: OrderDetail
  stripeSessionId?: string | null
  t: (key: string, params?: Record<string, string | number | null | undefined>) => string
}

export function OrderDetailPanels({ items, order, stripeSessionId, t }: OrderDetailPanelsProps) {
  const address = order.shipping_address ?? {}
  const hasSignatureVoice = items.some((item) => item.upgrade || isSignatureVoicePackage(item.package_type))

  return (
    <div className="grid md:grid-cols-[1.5fr_1fr] gap-5">
      <div className="glass-panel rounded-3xl p-5 md:p-6 space-y-4">
        <h2 className="text-sm font-bold text-gray-900">{t('orderDetail.items')}</h2>
        <div className="space-y-4">
          {items.map((item) => (
            <div key={item.cart_item_id} className="flex items-center gap-4">
              <span data-cover-slot="" className="relative block size-16 shrink-0 overflow-hidden rounded-xl bg-gray-100 shadow-md shadow-black/10">
                <OrderCoverImage
                  creationCover={!order.gift_checkout && item.package_type !== 'softcover' && !!item.preview_cover_url}
                  cartItemId={item.cart_item_id}
                  orderId={order.order_id}
                  stripeSessionId={stripeSessionId}
                  src={item.preview_cover_url ?? item.cover_url ?? null}
                  status={item.preview_cover_status ?? item.cover_status}
                  alt={item.template_name || 'Order item'}
                  sizes="64px"
                  className="h-full w-full"
                  imageClassName="object-cover"
                />
              </span>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-gray-900 leading-snug">
                  {item.template_name || t('common.personalizedStorybook')}
                </div>
                <div className="text-xs text-slate-400 mt-0.5">{t('orderDetail.qty')} {item.quantity}</div>
                {item.package_type === 'softcover' && <span className="mt-2 inline-block rounded-full bg-amber-50 px-2 py-1 text-xs font-medium">Softcover</span>}
                {item.package_type === 'digital' && <PdfOnlyBadge />}
                {item.upgrade && <p className="mt-1 text-xs text-slate-600">{t('orderDetail.voiceUpgrade')} · {formatPaidAmount(item.upgrade)}</p>}
                {item.upgrade || isSignatureVoicePackage(item.package_type) ? <SignatureVoiceBadge className="mt-2" /> : null}
                {item.upgrade && !item.pdf_published && <p className="mt-1 text-xs text-slate-600">{t('orderDetail.voicePreparing')}</p>}
                {order.progress && !item.final_pdf_url && !(item.upgrade && !item.pdf_published) && (
                  <p className="mt-1 text-xs text-slate-600">{t(item.pdf_published
                    ? 'orderDetail.pdfDownloadUnavailable' : 'orderDetail.pdfInPreparation')}</p>
                )}
                {order.progress && item.product_type === 'physical' && item.pdf_published && (
                  <p className="mt-1 text-xs text-slate-600">{t(item.print_released
                    ? 'orderDetail.releasedForPrint' : 'orderDetail.proofReady')}</p>
                )}
                {item.final_song_url && <a href={item.final_song_url} className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
                  <Download aria-hidden="true" className="h-3.5 w-3.5" />Download Christmas song
                </a>}
                {(item.final_pdf_url || order.upgrades?.[item.cart_item_id]) && (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {item.final_pdf_url && <a href={item.final_pdf_url}
                      className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 focus-visible:outline-2 focus-visible:outline-emerald-700">
                      <Download aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                      {t(item.upgrade && !item.pdf_published ? 'orderDetail.originalPdf' : 'orderDetail.downloadPdf')}<span className="sr-only"> — {item.template_name || t('common.personalizedStorybook')}</span>
                    </a>}
                    <UpgradeEntry entry={order.upgrades?.[item.cart_item_id]} />
                  </div>
                )}
              </div>
              <div className="text-sm font-bold text-gray-900 shrink-0">
                {formatMajorCurrencyValue(
                  Number(item.display_unit_price ?? item.price_at_purchase ?? 0),
                  item.display_currency ?? order.display_currency ?? 'USD'
                )}
              </div>
            </div>
          ))}
        </div>
        {!order.gift_checkout && !order.progress?.digitalOnly && <OrderMaterialsSummary materials={order.materials} shipment={order??undefined}/>}
        {hasSignatureVoice ? <SignatureVoiceEditionNotice variant="postPurchase" compact /> : null}
      </div>

      <div className="glass-panel rounded-3xl p-5 md:p-6 space-y-5">
        {!order.progress?.digitalOnly && <div>
          <div className="flex items-center gap-2 mb-3">
            <MapPin className="h-3.5 w-3.5 text-amber-500 shrink-0" />
            <p className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-400">{t('orderDetail.shipping')}</p>
          </div>
          <div className="text-sm text-gray-700 space-y-0.5 leading-relaxed">
            <div className="font-medium text-gray-900">{`${address.firstName ?? ''} ${address.lastName ?? ''}`.trim() || '-'}</div>
            {address.company ? <div>{address.company}</div> : null}
            <div>{[address.addressLine1, address.addressLine2, address.addressLine3].filter(Boolean).join(', ') || '-'}</div>
            <div>{[address.city, address.region, address.zip].filter(Boolean).join(' ') || '-'}</div>
            {address.country ? <div>{address.country}</div> : null}
            {address.phone ? <div>{address.phone}</div> : null}
          </div>
        </div>}

        <div className={order.progress?.digitalOnly ? 'space-y-2' : 'border-t border-white/60 pt-4 space-y-2'}>
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>{t('orderDetail.items')}</span>
            <span>{order.item_count ?? items.length}</span>
          </div>
          {order.paid_totals && <dl className="space-y-1 text-sm text-gray-700">
            <div className="flex justify-between gap-3"><dt>{t('orderDetail.originalPayment')}</dt><dd>{formatMajorCurrencyValue(Number(order.total),order.display_currency ?? 'USD')}</dd></div>
            {items.map(item => item.upgrade && <div key={item.cart_item_id} className="flex justify-between gap-3"><dt>{t('orderDetail.voiceUpgrade')} · {item.template_name}</dt><dd>{formatPaidAmount(item.upgrade)}</dd></div>)}
          </dl>}
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-gray-700">{t(order.paid_totals ? 'orderDetail.totalPaid' : 'common.total')}</span>
            <span className="text-lg font-bold text-amber-600">
              {order.paid_totals?.map(formatPaidAmount).join(' + ') || formatMajorCurrencyValue(Number(order.total ?? 0), order.display_currency ?? 'USD')}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
