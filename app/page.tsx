
import type { Metadata } from 'next';
import { HomePosterBanner } from '@/components/HomePosterBanner';
import { HomeStoryProcess } from '@/components/HomeStoryProcess';
import { Hero } from '@/components/Hero';
import Link from 'next/link';
import styles from './home.module.css';
import { FaqList } from '@/components/FaqList';
import { featuredFaqs } from '@/lib/book-faqs';
import { Footer } from '@/components/Footer';
import { HomeBookCategories } from '@/components/HomeBookCategories';
import { HomeBooksHashRedirect } from '@/components/HomeBooksHashRedirect';
import { getPublishedHomepageBanners } from '@/lib/homepage-banners';
import { getMultiBookOfferRule } from '@/lib/multi-book-offer';
import { LaunchOfferBanner } from '@/components/LaunchOfferBanner';
import { publicPageMetadata } from '@/lib/seo';
import { HOME_SEARCH_TITLE } from '@/lib/search-copy';

export const revalidate = 300;

export const metadata: Metadata = publicPageMetadata({
  title: HOME_SEARCH_TITLE,
  absoluteTitle: HOME_SEARCH_TITLE,
  description: 'Create a personalised storybook starring your child. Preview their illustrated adventure and choose Signature Voice to hear it told in your voice.',
  path: '/',
});

export default async function HomePage() {
  const [banners, multiBookRule] = await Promise.all([
    getPublishedHomepageBanners(),
    // If the rule is unavailable, the banner still shows the shipping offer.
    getMultiBookOfferRule().catch(() => null),
  ]);

  return (
    <>
      <HomeBooksHashRedirect />
      <LaunchOfferBanner rule={multiBookRule} />
      <Hero />
      <HomeBookCategories boysBanner={banners.after_for_boys} />
      <HomeStoryProcess />
      <section aria-labelledby="home-faq-title" className={`${styles.featuredFaq} mx-auto max-w-2xl px-5 py-8 sm:px-6 sm:py-10`}>
        <h2 id="home-faq-title" className="font-title text-2xl sm:text-[1.75rem]">Frequently Asked Questions</h2>
        <p className="mb-3 mt-1 text-[13px] leading-5 text-neutral-900/65">Every special story begins with a little curiosity.</p>
        <FaqList items={featuredFaqs} compact />
        <Link href="/faqs" className="mt-3 inline-block py-1 text-sm font-medium text-amber-800 underline underline-offset-4">View all FAQs</Link>
      </section>
      <HomePosterBanner banner={banners.after_in_discount} />
      <Footer />
    </>
  );
}
