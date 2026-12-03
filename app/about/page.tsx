import { storySteps } from '@/lib/story-steps'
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
      <section id="how-your-storybook-comes-to-life" className="mt-12 scroll-mt-28 border-t border-amber-200 pt-8">
        <h2 className="font-title text-3xl">How Your YMI Storybook Comes to Life</h2>
        <p className="mt-3 leading-7">From the first spark of imagination to a treasured book in your hands, every detail is crafted with care.</p>
        <p className="mt-2 text-sm text-stone-600">For personalised print editions.</p>
        <ol className="mt-6 space-y-6">{storySteps.map((step, i) => <li key={step.title} id={'story-step-' + (i + 1)} className="scroll-mt-28">
          <h3 className="font-title text-xl">{i + 1}. {step.title}</h3>
          <p className="mt-2 leading-7 text-slate-700">{step.text}</p>
        </li>)}</ol>
      </section>
    </main>
    <Footer />
  </>
}
