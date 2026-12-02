import Link from 'next/link'
import { ReadingSections } from '@/components/legal/ReadingSections'
import { getPublishedLegalContentSnapshot } from '@/lib/published-legal-content'

export default async function ImpactPage({ searchParams }: {
  searchParams: Promise<{ returnTo?: string }>
}) {
  const [{footerContent}, {returnTo}] = await Promise.all([getPublishedLegalContentSnapshot(), searchParams])
  const [intro, ...rest] = footerContent.impact
  const back = typeof returnTo === 'string' && /^\/(?!\/)/.test(returnTo) && !returnTo.includes('\\') ? returnTo : '/checkout'
  return <main className="page-surface min-h-screen px-5 py-12">
    <article className="glass-panel mx-auto max-w-3xl rounded-3xl p-7 md:p-12">
      <h1 className="font-title text-4xl">{intro.title}</h1>
      <div className="mt-5 space-y-7 leading-7 [&_p]:my-3 [&_h3]:font-semibold [&_ul]:list-disc [&_ul]:pl-6">
        <ReadingSections sections={[{...intro,title:undefined}, ...rest]} />
      </div>
      <Link className="glass-action-btn glass-action-btn--brand mt-8" href={back}>Back to Checkout</Link>
    </article>
  </main>
}
