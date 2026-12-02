import Link from 'next/link'
import { Footer } from '@/components/Footer'
import { ChevronDown } from 'lucide-react'
import { faqSections, quickAnswers } from '@/lib/book-faqs'
import { publicPageMetadata } from '@/lib/seo'

export const metadata = publicPageMetadata({
  title: 'Frequently asked questions', path: '/faqs',
  description: 'Find answers about personalising a book, previewing a story, recording your voice, delivery and order support.',
})

export default function FaqPage() {
  return <>
    <main className="mx-auto max-w-3xl px-4 pb-16 pt-28 sm:px-6">
      <article className="overflow-hidden rounded-3xl border border-black/10 bg-white/95 shadow-[0_18px_60px_rgba(0,0,0,.10)]">
        <header className="border-b border-black/10 px-5 py-4 sm:px-8">
          <h1 className="text-xl font-bold leading-snug text-gray-900 sm:text-2xl">FAQs</h1>
        </header>
        <div className="space-y-5 px-5 py-5 sm:px-8">
          <section className="rounded-2xl border border-amber-100/80 bg-amber-50/70 px-4 py-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.75)]">
            <h2 className="text-sm font-bold uppercase tracking-[0.08em] text-amber-700">Quick Answers</h2>
            <ul className="mt-3 space-y-2 text-sm leading-6 text-slate-700">
              {quickAnswers.map(answer => <li key={answer} className="flex gap-2">
                <span aria-hidden className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                {answer}
              </li>)}
            </ul>
          </section>
          {faqSections.map(section => <section key={section.title} className="space-y-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-gray-900">
              <span aria-hidden className={`h-2.5 w-2.5 rounded-full ${section.accentClassName}`} />
              {section.title}
            </h2>
            <div className="space-y-3">
              {section.items.map(item => <details key={item.question} name="book-faq" className="group overflow-hidden rounded-2xl border border-black/8 bg-white/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.75)] backdrop-blur-md">
                <summary className="flex w-full cursor-pointer list-none items-center justify-between gap-4 px-4 py-4 text-left text-sm font-semibold text-gray-900 focus-visible:outline-amber-700 [&::-webkit-details-marker]:hidden">
                  {item.question}
                  <ChevronDown aria-hidden className="h-4 w-4 shrink-0 text-gray-500 transition-transform duration-200 group-open:rotate-180" />
                </summary>
                <div className="space-y-3 border-t border-black/6 px-4 py-4 text-sm leading-relaxed text-gray-700">
                  <p>{item.answer}</p>
                  {item.bullets && <ul className="list-disc space-y-1 pl-5">
                    {item.bullets.map(bullet => <li key={bullet}>{bullet}</li>)}
                  </ul>}
                </div>
              </details>)}
            </div>
          </section>)}
        </div>
      </article>
      <nav aria-label="Further help" className="mt-8 flex flex-wrap gap-5 text-amber-800 underline underline-offset-4">
        <Link href="/shipping-policy">Shipping policy</Link><Link href="/refund-policy">Refund policy</Link><Link href="/support">Contact us</Link>
      </nav>
    </main>
    <Footer />
  </>
}
