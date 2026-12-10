import { notFound } from 'next/navigation'
import { isUuid } from '@/lib/validators'
import { UpgradeReview } from './UpgradeReview'

export const metadata = {
  title: 'Hardcover + Voice | YMI Story',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
} as const

export default async function UpgradePage({ params }: { params: Promise<{ orderID: string }> }) {
  const { orderID } = await params
  if (!isUuid(orderID)) notFound()
  return <UpgradeReview key={orderID} orderId={orderID} />
}
