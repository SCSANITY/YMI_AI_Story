'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useState } from 'react'
import { ArrowRight, Minus, Plus } from 'lucide-react'
import { storySteps } from '@/lib/story-steps'

import poster1 from '../public/story-process/1.webp'
import poster2 from '../public/story-process/2.webp'
import poster3 from '../public/story-process/3.webp'
import poster4 from '../public/story-process/4.webp'
import poster5 from '../public/story-process/5.webp'
import poster6 from '../public/story-process/6.webp'

const posters = [poster1, poster2, poster3, poster4, poster5, poster6]

export function HomeStoryProcess() {
  const [selected, selectStep] = useState(0)
  const [expanded, setExpanded] = useState<number | null>(0)

  function toggleStep(index: number) {
    selectStep(index)
    setExpanded(current => current === index ? null : index)
  }

  return (
    <section id="crafted-with-care" aria-labelledby="story-process-title" className="scroll-mt-24 bg-[#fbf5eb] px-6 py-12 text-[#392c25] md:px-12 md:py-20">
      <div className="mx-auto grid max-w-5xl items-center gap-x-16 gap-y-6 md:grid-cols-[1fr_1.08fr]">
        <header className="md:col-start-1 md:row-start-1">
          <h2 id="story-process-title" className="font-title text-3xl leading-tight md:text-5xl">Your Story,<br />Crafted with Care</h2>
          <p className="mt-3 text-base text-stone-700">Six little steps to something truly personal.</p>
          <p className="mt-1 text-sm text-stone-600">For personalised print editions.</p>
        </header>
        <figure className="mx-auto w-full max-w-xs rotate-[-1deg] bg-white p-2 shadow-[0_9px_26px_#5a40251c] md:col-start-2 md:row-span-2 md:row-start-1 md:max-w-none md:p-3">
          <Image src={posters[selected]} alt={storySteps[selected].title} width={660} height={660} sizes="(min-width: 768px) 470px, 300px" className="aspect-square w-full" />
        </figure>
        <div className="md:col-start-1">
          <ol className="border-t border-[#d9cdbd]">
            {storySteps.map((step, i) => (
              <li key={step.label} className="border-b border-[#d9cdbd]">
                <h3>
                  <button type="button" aria-expanded={i === expanded} aria-controls={'process-detail-' + i} onClick={() => toggleStep(i)} className="flex min-h-11 w-full items-center gap-4 py-2 text-left hover:text-amber-800 focus-visible:outline-2 focus-visible:outline-amber-700">
                    <span aria-hidden="true" className="text-xs tabular-nums text-stone-500">0{i + 1}</span>
                    <span className="grow font-medium">{step.label}</span>
                    {i === expanded ? <Minus size={15} /> : <Plus size={15} />}
                  </button>
                </h3>
                <p id={'process-detail-' + i} hidden={i !== expanded} className="pb-4 pl-8 text-sm leading-relaxed text-stone-600">{step.text}</p>
              </li>
            ))}
          </ol>
          <Link href="/about#how-your-storybook-comes-to-life" className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-amber-800 hover:underline">See how we make your book <ArrowRight size={15} /></Link>
        </div>
      </div>
    </section>
  )
}
