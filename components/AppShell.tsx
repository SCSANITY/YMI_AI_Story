'use client'

import React, { Suspense, useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import { useSelectedLayoutSegments } from 'next/navigation'
import { GlobalProvider, useGlobalContext } from '@/contexts/GlobalContext'
import { Navbar } from '@/components/Navbar'
import { layoutSegmentsToPathname } from '@/lib/app-pathname'
import { getTranslatedInternalNavigationHref } from '@/lib/browser-translation'
import {
  CUSTOMIZE_ACCESS_BLOCKED_EVENT,
  DEFAULT_CUSTOMIZE_ACCESS_MESSAGE,
} from '@/lib/customize-access'

const LoginModal = dynamic(() => import('@/components/LoginModal').then((module) => module.LoginModal), {
  ssr: false,
  loading: () => null,
})

const CookieConsentBanner = dynamic(
  () => import('@/components/CookieConsentBanner').then((module) => module.CookieConsentBanner),
  { ssr: true },
)

const ConsentGatedTagAdapter = dynamic(
  () => import('@/components/tracking/ConsentGatedTagAdapter').then(
    (module) => module.ConsentGatedTagAdapter,
  ),
  {
    ssr: false,
    loading: () => null,
  },
)

const CustomizeAccessBlockedModal = dynamic(
  () => import('@/components/CustomizeAccessBlockedModal').then((module) => module.CustomizeAccessBlockedModal),
  {
    ssr: false,
    loading: () => null,
  },
)

function LoginModalGate({ enabled }: { enabled: boolean }) {
  const { isLoginModalOpen } = useGlobalContext()

  if (!enabled || !isLoginModalOpen) return null
  return <LoginModal />
}

function CustomizeAccessBlockedModalGate({ enabled }: { enabled: boolean }) {
  const [initialMessage, setInitialMessage] = useState(DEFAULT_CUSTOMIZE_ACCESS_MESSAGE)
  const [shouldMountModal, setShouldMountModal] = useState(false)

  useEffect(() => {
    if (!enabled) return

    const handleOpen = (event: Event) => {
      const customEvent = event as CustomEvent<{ message?: string }>
      const nextMessage = String(customEvent.detail?.message ?? '').trim()
      setInitialMessage(nextMessage || DEFAULT_CUSTOMIZE_ACCESS_MESSAGE)
      setShouldMountModal(true)
    }

    window.addEventListener(CUSTOMIZE_ACCESS_BLOCKED_EVENT, handleOpen as EventListener)
    return () => window.removeEventListener(CUSTOMIZE_ACCESS_BLOCKED_EVENT, handleOpen as EventListener)
  }, [enabled])

  if (!enabled || !shouldMountModal) return null
  return <CustomizeAccessBlockedModal initialMessage={initialMessage} initiallyOpen />
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = layoutSegmentsToPathname(useSelectedLayoutSegments())
  const isMaintenanceRoute = pathname.startsWith('/maintenance')
  const isPersonalizeRoute = pathname.startsWith('/personalize/')
  const isAdminRoute = pathname.startsWith('/admin')
  const isPasswordRecoveryRoute = pathname === '/reset-password'
  const isTrackingFrameRoute = pathname === '/tracking/meta-frame'
  const isGiftBoxRoute = pathname === '/christmas-gift'
  const showGlobalNav = !isMaintenanceRoute && !isPersonalizeRoute && !isAdminRoute && !isPasswordRecoveryRoute

  const isHomePage = pathname === '/'

  useEffect(() => {
    if (isTrackingFrameRoute || isGiftBoxRoute) return

    const handleTranslatedNavigation = (event: MouseEvent) => {
      const href = getTranslatedInternalNavigationHref(event)
      if (!href) return

      event.preventDefault()
      event.stopPropagation()
      window.location.assign(href)
    }

    document.addEventListener('click', handleTranslatedNavigation, true)
    return () => document.removeEventListener('click', handleTranslatedNavigation, true)
  }, [isTrackingFrameRoute, isGiftBoxRoute])

  // The upgrade page handles a book-specific email credential before any tracking can run.
  if (isTrackingFrameRoute || isGiftBoxRoute || /^\/orders\/[^/]+\/upgrade$/.test(pathname)) return <>{children}</>

  return (
    <GlobalProvider suspendAuthSync={isPasswordRecoveryRoute}>
      {showGlobalNav ? <Navbar /> : null}
      <LoginModalGate enabled={!isMaintenanceRoute && !isAdminRoute} />
      {/* Home page: no pt-16. Hero fills the full viewport and manages its own spacing. */}
      <div className={showGlobalNav && !isHomePage ? 'pt-16' : undefined}>{children}</div>
      {!isMaintenanceRoute && !isAdminRoute ? <CookieConsentBanner /> : null}
      {!isMaintenanceRoute && !isAdminRoute ? (
        <Suspense fallback={null}>
          <ConsentGatedTagAdapter />
        </Suspense>
      ) : null}
      <CustomizeAccessBlockedModalGate enabled={!isMaintenanceRoute && !isAdminRoute} />
    </GlobalProvider>
  )
}
