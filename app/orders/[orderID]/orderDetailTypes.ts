import type { OrderMaterials } from '@/lib/order-materials'
import type { CheckoutCurrency } from '@/lib/locale-pricing'
import type { ShippingDetails } from '@/lib/order-shipping'
import type { OrderProgress } from '@/lib/order-progress'

export type OrderItem = {
  upgrade?: import('@/lib/order-upgrade-payment').PaidUpgrade | null
  cart_item_id: string
  final_song_url?: string | null
  final_pdf_url?: string | null
  product_type?: string | null
  pdf_published?: boolean
  print_released?: boolean
  creation_id: string
  package_type?: string | null
  quantity: number
  price_at_purchase?: number | null
  display_unit_price?: number | null
  display_currency?: CheckoutCurrency
  template_name?: string | null
  cover_url?: string | null
  preview_cover_url?: string | null
  cover_status?: 'ready' | 'pending' | 'unavailable'
  preview_cover_status?: 'ready' | 'pending' | 'unavailable'
}

export type OrderDetail = {
  upgrades?: Record<string, { href: string; deliveredAt: string; resume: boolean }>
  gift_checkout?: boolean
  progress?: OrderProgress | null
  materials?:OrderMaterials|null
  order_id: string
  display_id?: string | null
  order_status?: string | null
  shipped_at?:string|null
  created_at?: string | null
  email?: string | null
  cover_url?: string | null
  paid_totals?: import('@/lib/order-upgrade-payment').PaidAmount[]
  total?: number
  final_pdf_url?: string | null
  display_currency?: CheckoutCurrency
  item_count?: number
  shipping_address?: {
    firstName?: string
    lastName?: string
    addressLine1?: string
    addressLine2?: string
    addressLine3?: string
    company?: string
    phone?: string
    city?: string
    region?: string
    zip?: string
    country?: string
  } | null
  tracking_number?: string | null
  tracking_carrier?: string | null
  tracking_url?: string | null
  logistics_note?: string | null
  logistics_updated_at?: string | null
  shipping_details?: ShippingDetails | null
  items?: OrderItem[]
}
