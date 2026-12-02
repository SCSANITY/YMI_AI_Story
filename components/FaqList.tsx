import styles from './FaqList.module.css'
import { ChevronDown } from 'lucide-react'
import type { FaqItem } from '@/lib/book-faqs'

export function FaqList({ items, compact = false }: { items: FaqItem[]; compact?: boolean }) {
  return <div className={`divide-y divide-amber-100 border-y border-amber-100 ${compact ? styles.roundedType : ''}`}>
    {items.map(({ question, answer, bullets }) => (
      <details key={question} className="group">
        <summary className={`flex cursor-pointer list-none items-center justify-between gap-4 ${compact ? 'min-h-11 py-2 text-sm leading-5 font-medium' : 'py-4 font-semibold'} text-slate-900 focus-visible:outline-amber-700 [&::-webkit-details-marker]:hidden`}>
          {question}
          <ChevronDown aria-hidden className="size-4 shrink-0 text-amber-800 group-open:rotate-180" />
        </summary>
        <div className={`max-w-prose ${compact ? 'pb-3 text-[13px] leading-5 text-neutral-900/65' : 'pb-5 text-sm leading-6 text-slate-700'}`}>
          <p>{answer}</p>
          {bullets && <ul className="mt-2 list-disc pl-5">{bullets.map(bullet => <li key={bullet}>{bullet}</li>)}</ul>}
        </div>
      </details>
    ))}
  </div>
}
