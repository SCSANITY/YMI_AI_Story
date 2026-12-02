import { Footer } from '@/components/Footer'
import { ReadingSections } from '@/components/legal/ReadingSections'
import { getPublishedLegalContentSnapshot } from '@/lib/published-legal-content'
import { publicPageMetadata } from '@/lib/seo'

export const metadata = publicPageMetadata({
  title: 'Our Story', path: '/about',
  description: 'Discover the story behind YMI Story and how personalised books bring families together through reading and familiar voices.',
})

export default async function AboutPage() {
  const { footerContent } = await getPublishedLegalContentSnapshot()
  return <>
    <main className="mx-auto max-w-3xl px-6 pb-16 pt-28">
      <h1 className="font-title text-4xl sm:text-5xl">Our Story</h1>
      <div className="mt-8 space-y-8 leading-7 text-slate-700 [&_h3]:font-title [&_h3]:text-2xl [&_p]:my-3">
        <ReadingSections sections={footerContent.ourStory} />
      </div>
    </main>
    <Footer />
  </>
}
