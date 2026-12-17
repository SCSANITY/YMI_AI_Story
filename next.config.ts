import type { NextConfig } from "next";

const supabaseImageHost = (() => {
  try {
    return process.env.NEXT_PUBLIC_SUPABASE_URL
      ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname
      : undefined;
  } catch {
    return undefined;
  }
})();

const vanityHost = process.env.SUPABASE_AUTH_VANITY_HOST;
let storageImageHosts = supabaseImageHost ? [supabaseImageHost] : [];
let sessionCookieName = '';
if (vanityHost) {
  const hostPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*\.supabase\.co$/;
  const original = /^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/.exec(process.env.SUPABASE_URL ?? '');
  if (!original || !hostPattern.test(vanityHost)) {
    throw new Error('Vanity builds require the original Supabase project URL and an exact vanity hostname');
  }
  const originalHost = `${original[1]}.supabase.co`;
  storageImageHosts = [originalHost, vanityHost];
  const publicOrigin = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '');
  if (publicOrigin !== `https://${originalHost}` && publicOrigin !== `https://${vanityHost}`) {
    throw new Error('Public Supabase URL must match the original or vanity HTTPS origin');
  }
  // Using the same cookie slot prevents rollback from reviving an earlier account on a shared browser.
  sessionCookieName = `sb-${original[1]}-auth-token`;
}

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_SUPABASE_SESSION_COOKIE_NAME: sessionCookieName },
  async headers() {
    const privateApiHeaders = [
      '/api/account/:path*',
      '/api/checkout/vouchers',
      '/api/community/:path*',
      '/api/creations/:path*',
      '/api/favourites',
      '/api/jobs/:path*',
      '/api/my-books/:path*',
      '/api/order-covers',
      '/api/orders/:path*',
      '/api/user/:path*',
      '/api/user-assets/:path*',
    ].map((source) => ({
      source,
      headers: [{ key: 'Cache-Control', value: 'private, no-store, max-age=0' }],
    }))

    return [
      {
        source: '/photo-preparation/a-v1-fa62bb8d/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        source: '/customize-product/v3/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        source: '/customize-product/v1/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        source: '/customize-product/v2/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      ...[
        '/hero-video-mobile-v1.mp4',
        '/hero-video-desktop-v1.mp4',
        '/hero-poster-v2.webp',
        '/hero-video-mobile-v2.mp4',
        '/hero-video-desktop-v2.mp4',
        '/hero-adventure-desktop-1080-control-v1.mp4',
        '/hero-adventure-desktop-1080-balanced-v1.mp4',
        '/hero-poster-v3.webp',
        '/hero-adventure-poster-1080-balanced-v1.webp',
      ].map((source) => ({
        source,
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      })),
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: "base-uri 'self'; frame-ancestors 'self'; object-src 'none'" },
          { key: 'Permissions-Policy', value: 'camera=(), geolocation=(), microphone=(self)' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        ],
      },
      ...privateApiHeaders,
      {
        source: '/cart-reminders/unsubscribe',
        headers: [
          { key: 'Cache-Control', value: 'no-store' },
          { key: 'Content-Security-Policy', value: "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
    ]
  },
  images: {
    remotePatterns: storageImageHosts.flatMap((hostname) => [
      { protocol: 'https' as const, hostname, pathname: '/storage/v1/object/public/**' },
      { protocol: 'https' as const, hostname, pathname: '/storage/v1/object/sign/**' },
    ]),
  },
};

export default nextConfig;
