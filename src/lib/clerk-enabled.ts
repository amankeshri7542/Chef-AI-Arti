/**
 * Clerk is required everywhere except a non-production build that has no
 * publishable key (e.g. a Vercel preview without Preview env vars). In that
 * case the app runs a Clerk-less shell so /playground can be looked at.
 * Production with a missing key still fails loudly, as before.
 */
export const clerkEnabled =
  Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) ||
  process.env.VERCEL_ENV === 'production' ||
  process.env.NEXT_PUBLIC_VERCEL_ENV === 'production';
