import Link from 'next/link'
import { Footer } from '@/components/Footer'
import { FaqList } from '@/components/FaqList'
import { faqSections, quickAnswers } from '@/lib/book-faqs'
import { publicPageMetadata } from '@/lib/seo'

export const metadata = publicPageMetadata({
  title: 'Frequently asked questions', path: '/faqs',
  description: 'Find answers about personalising a book, previewing a story, recording your voice, delivery and order support.',
})

export default function FaqPage() {
  return <>
    <main className="mx-auto max-w-3xl px-6 pb-16 pt-28">
      <h1 className="font-title text-4xl sm:text-5xl">Frequently asked questions</h1>
      <ul className="mt-6 list-disc space-y-2 pl-5 text-slate-700">{quickAnswers.map(answer => <li key={answer}>{answer}</li>)}</ul>
      {faqSections.map(section => <section key={section.title} className="mt-10">
        <h2 className="mb-3 font-title text-2xl">{section.title}</h2>
        <FaqList items={section.items} />
      </section>)}
      <nav aria-label="Further help" className="mt-8 flex flex-wrap gap-5 text-amber-800 underline underline-offset-4">
        <Link href="/shipping-policy">Shipping policy</Link><Link href="/refund-policy">Refund policy</Link><Link href="/support">Contact us</Link>
      </nav>
    </main>
    <Footer />
  </>
}
