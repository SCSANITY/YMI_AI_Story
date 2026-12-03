'use client'

import React, { useEffect, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { Facebook, Instagram, Mail, MapPin, Music2, X } from 'lucide-react'
import type { LegalSection, LegalTextItem } from '@/lib/footer-legal-content'
import { openCookieSettings } from '@/lib/cookie-consent'
import { fetchPublishedLegalContentSnapshot } from '@/lib/published-legal-content-client'
import type { PublishedLegalContentSnapshot } from '@/lib/published-legal-content-core'
import { useI18n } from '@/lib/useI18n'
import { NewsletterSignup } from '@/components/footer/NewsletterSignup'
import dynamic from 'next/dynamic'

const PolicyDialog = dynamic(() => import('@/components/legal/PolicyDialog').then(component => component.PolicyDialog), { ssr: false })

type LegalModalType = 'privacy' | 'shipping' | 'refund' | 'safety' | 'impact' | null

export const Footer: React.FC = () => {
  const { t } = useI18n()
  const [openLegalModal, setOpenLegalModal] = useState<LegalModalType>(null)
  const [isTikTokComingSoonOpen, setIsTikTokComingSoonOpen] = useState(false)
  const [publishedLegalContent, setPublishedLegalContent] =
    useState<PublishedLegalContentSnapshot | null>(null)
  const [legalContentError, setLegalContentError] = useState<string | null>(null)


  useEffect(() => {
    if (!isTikTokComingSoonOpen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsTikTokComingSoonOpen(false)
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isTikTokComingSoonOpen])

  const legalContent = publishedLegalContent?.footerContent ?? null

  useEffect(() => {
    if (!openLegalModal) return
    const controller = new AbortController()
    let active = true

    fetchPublishedLegalContentSnapshot(controller.signal)
      .then((content) => {
        if (!active) return
        setLegalContentError(null)
        setPublishedLegalContent(content)
      })
      .catch((error) => {
        if (!active || controller.signal.aborted) return
        setLegalContentError(
          error instanceof Error ? error.message : 'Policy content is unavailable',
        )
      })
    return () => {
      active = false
      controller.abort()
    }
  }, [openLegalModal])

  const modalTitles = {
    privacy: t('footer.legalTitlePrivacy'),
    shipping: t('footer.legalTitleShipping'),
    refund: t('footer.legalTitleRefund'),
    safety: t('footer.legalTitleSafety'),
    impact: t('footer.legalTitleImpact'),
  }

  const renderTextItem = (item: LegalTextItem, key: string, className = '') => (
    <p key={key} className={className}>
      {item.label ? <span className="font-semibold">{item.label}</span> : null}
      {item.label ? ' ' : null}
      {item.href ? (
        <a
          href={item.href}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-amber-700 underline decoration-amber-300 underline-offset-2 hover:text-amber-800"
        >
          {item.text}
        </a>
      ) : item.text}
    </p>
  )

  const renderLegalSections = (sections: LegalSection[]) =>
    sections.map((section, sectionIndex) => (
      <section key={`${section.title || 'section'}-${sectionIndex}`}>
        {section.title ? (
          <h3 className="mb-2 text-base font-semibold text-gray-900">{section.title}</h3>
        ) : null}
        {section.paragraphs?.map((item, paragraphIndex) =>
          renderTextItem(
            item,
            `p-${sectionIndex}-${paragraphIndex}`,
            paragraphIndex < (section.paragraphs?.length ?? 0) - 1 ? 'mb-2' : ''
          )
        )}
        {section.bullets ? (
          <ul className="list-disc space-y-1 pl-5">
            {section.bullets.map((item, bulletIndex) => (
              <li key={`b-${sectionIndex}-${bulletIndex}`}>
                {item.label ? <span className="font-semibold">{item.label}</span> : null}
                {item.label ? ' ' : null}
                {item.href ? (
                  <a
                    href={item.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-amber-700 underline decoration-amber-300 underline-offset-2 hover:text-amber-800"
                  >
                    {item.text}
                  </a>
                ) : item.text}
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    ))

  return (
    <>
      <footer className="mt-0 border-t border-amber-100/60 bg-[rgba(255,250,244,1)]">
        <div className="container mx-auto px-4 py-12">
          <div className="grid gap-12 md:grid-cols-2 lg:grid-cols-4 lg:gap-16">
            <div className="space-y-5">
              <div className="flex items-center">
                <Image
                  src="/logo.webp"
                  alt="YMI Story"
                  width={512}
                  height={436}
                  sizes="47px"
                  className="h-10 w-auto"
                />
              </div>
              <p className="whitespace-pre-line text-sm leading-relaxed text-gray-600">
                {t('footer.aboutDescription')}
              </p>
              <div className="flex items-center gap-3 text-amber-500">
                <a
                  className="rounded-full bg-amber-50 p-2 transition hover:bg-amber-100 hover:text-amber-600"
                  href="https://www.facebook.com/profile.php?id=61587283844755&locale=zh_CN"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Facebook"
                >
                  <Facebook className="h-4 w-4" />
                </a>
                <a
                  className="rounded-full bg-amber-50 p-2 transition hover:bg-amber-100 hover:text-amber-600"
                  href="https://www.instagram.com/ymi.story/"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Instagram"
                >
                  <Instagram className="h-4 w-4" />
                </a>
                <button
                  type="button"
                  className="rounded-full bg-amber-50 p-2 transition hover:bg-amber-100 hover:text-amber-600"
                  onClick={() => setIsTikTokComingSoonOpen(true)}
                  aria-label="TikTok"
                >
                  <Music2 className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="space-y-4 text-sm">
              <h3 className="text-base font-semibold text-gray-900">{t('footer.aboutTitle')}</h3>
              <ul className="space-y-2 text-gray-600">
                <li>
                  <Link href="/support" className="hover:text-amber-600">
                    {t('footer.contactUs')}
                  </Link>
                </li>
                <li>
                  <Link href="/faqs" className="hover:text-amber-600">
                    {t('footer.faq')}
                  </Link>
                </li>
                <li>
                  <Link href="/about" className="hover:text-amber-600">
                    {t('footer.ourStory')}
                  </Link>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setOpenLegalModal('impact')}
                    className="hover:text-amber-600"
                  >
                    {t('footer.impactProgram')}
                  </button>
                </li>
                <li>
                  <Link href="/books" className="hover:text-amber-600">
                    {t('navbar.books')}
                  </Link>
                </li>
                <li>
                  <Link href="/community" className="hover:text-amber-600">
                    {t('footer.blog')}
                  </Link>
                </li>
              </ul>
              <address id="brand-address" className="flex max-w-56 items-start gap-2 border-t border-stone-200 pt-4 text-xs not-italic leading-relaxed text-stone-600">
                <MapPin size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-amber-800" />
                <span><strong className="mb-1 block font-medium text-stone-800">A Hong Kong-based brand</strong>
                  16/F, Nathan Centre<br />508 Nathan Road<br />Kowloon, Hong Kong
                </span>
              </address>
            </div>

            <div className="space-y-4 text-sm">
              <h3 className="text-base font-semibold text-gray-900">{t('footer.customerArea')}</h3>
              <ul className="space-y-2 text-gray-600">
                <li>
                  <Link href="/account" className="hover:text-amber-600">
                    {t('footer.myAccount')}
                  </Link>
                </li>
                <li>
                  <Link href="/orders" className="hover:text-amber-600">
                    {t('footer.orders')}
                  </Link>
                </li>
                <li>
                  <Link href="/terms" className="hover:text-amber-600">
                    {t('footer.terms')}
                  </Link>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setOpenLegalModal('shipping')}
                    className="hover:text-amber-600"
                  >
                    {t('footer.shippingPolicy')}
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setOpenLegalModal('refund')}
                    className="hover:text-amber-600"
                  >
                    {t('footer.refundPolicy')}
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setOpenLegalModal('safety')}
                    className="hover:text-amber-600"
                  >
                    {t('footer.safetyNotice')}
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setOpenLegalModal('privacy')}
                    className="hover:text-amber-600"
                  >
                    {t('footer.privacy')}
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={openCookieSettings}
                    className="hover:text-amber-600"
                  >
                    {t('footer.cookieSettings')}
                  </button>
                </li>
                <li>
                  <Link href="/privacy/email-preferences" prefetch={false} className="hover:text-amber-600">
                    {t('footer.emailPreferences')}
                  </Link>
                </li>
              </ul>
            </div>

            <div className="space-y-4 text-sm">
              <h3 className="text-base font-semibold text-gray-900">{t('footer.subscribeTitle')}</h3>
              <p className="text-gray-600">{t('footer.subscribeDescription')}</p>
              <NewsletterSignup t={t} />
              <div className="flex flex-wrap items-center gap-2 pt-2 text-gray-600">
                <span className="rounded-md border border-gray-200 px-2 py-1 text-xs">AMEX</span>
                <span className="rounded-md border border-gray-200 px-2 py-1 text-xs">Klarna</span>
                <span className="rounded-md border border-gray-200 px-2 py-1 text-xs">PayPal</span>
                <span className="rounded-md border border-gray-200 px-2 py-1 text-xs">Visa</span>
                <span className="rounded-md border border-gray-200 px-2 py-1 text-xs">Mastercard</span>
              </div>
              <div className="flex items-center gap-3 text-xs text-gray-500">
                <a
                  href="mailto:admin@ymistory.com"
                  className="flex items-center gap-1 transition hover:text-amber-600"
                  aria-label="Email admin@ymistory.com"
                >
                  <Mail className="h-3 w-3" /> admin@ymistory.com
                </a>
              </div>
            </div>
          </div>
        </div>

        <div className="border-t border-amber-100/60">
          <div className="container mx-auto flex flex-col items-center justify-center gap-2 px-4 py-4 text-sm text-gray-600 sm:flex-row">
            <span>{t('footer.copyright')}</span>
          </div>
        </div>
      </footer>

      {isTikTokComingSoonOpen ? (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 sm:p-6">
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-slate-950/35 backdrop-blur-[3px]"
            onClick={() => setIsTikTokComingSoonOpen(false)}
          />

          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="tiktok-coming-soon-title"
            className="relative z-10 w-full max-w-sm overflow-hidden rounded-[28px] border border-white/60 bg-white/72 p-6 text-center shadow-[0_30px_80px_rgba(15,23,42,0.22),inset_0_1px_0_rgba(255,255,255,0.92)] backdrop-blur-3xl backdrop-saturate-[180%]"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-gradient-to-b from-white/45 via-transparent to-amber-50/35"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-16 left-1/2 h-36 w-52 -translate-x-1/2 rounded-full bg-amber-200/50 blur-3xl"
            />

            <button
              type="button"
              onClick={() => setIsTikTokComingSoonOpen(false)}
              className="absolute right-4 top-4 z-20 flex h-8 w-8 items-center justify-center rounded-full border border-white/65 bg-white/52 text-slate-400 transition hover:bg-white/80 hover:text-slate-600"
              aria-label={t('common.close')}
            >
              <X className="h-4 w-4" />
            </button>

            <div className="relative z-10 mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-white/75 bg-gradient-to-br from-amber-100 to-orange-100 text-amber-600 shadow-[0_12px_28px_rgba(251,146,60,0.18)]">
              <Music2 className="h-6 w-6" />
            </div>
            <h2 id="tiktok-coming-soon-title" className="relative z-10 mt-4 text-xl font-bold text-slate-900">
              TikTok Coming Soon
            </h2>
            <p className="relative z-10 mt-2 text-sm leading-6 text-slate-500">
              Our TikTok channel is being prepared. Follow us on Facebook or Instagram for now.
            </p>
            <button
              type="button"
              onClick={() => setIsTikTokComingSoonOpen(false)}
              className="relative z-10 mt-6 inline-flex h-11 w-full items-center justify-center rounded-full bg-gradient-to-r from-amber-500 to-orange-500 px-5 text-sm font-bold text-white shadow-[0_12px_30px_rgba(251,146,60,0.30)] transition hover:-translate-y-0.5 hover:shadow-[0_16px_36px_rgba(251,146,60,0.38)]"
            >
              Got it
            </button>
          </div>
        </div>
      ) : null}

      {openLegalModal ? (
        <PolicyDialog title={modalTitles[openLegalModal]} effectiveDate={publishedLegalContent?.footerEffectiveDates[openLegalModal] ?? ''} t={t} onClose={() => setOpenLegalModal(null)}>
          {!legalContent && legalContentError ? (
            <div className="rounded-2xl border border-rose-100/80 bg-white/45 px-4 py-5 text-sm text-gray-600">
              Policy content could not be loaded. Close this window and try again.
            </div>
          ) : !legalContent ? (
            <div className="rounded-2xl border border-amber-100/80 bg-white/45 px-4 py-5 text-sm text-gray-500">
              Loading policy...
            </div>
          ) : (
            renderLegalSections(legalContent[openLegalModal])
          )}
        </PolicyDialog>
      ) : null}
    </>
  )
}
