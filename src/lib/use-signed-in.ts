'use client';

import { useUser } from '@clerk/nextjs';
import { clerkEnabled } from './clerk-enabled';

function useClerkSignedIn(): boolean | undefined {
  return useUser().isSignedIn;
}

function useNoClerk(): boolean | undefined {
  return false;
}

/** `useUser().isSignedIn`, or false in a Clerk-less preview (see clerk-enabled.ts). */
export const useIsSignedIn = clerkEnabled ? useClerkSignedIn : useNoClerk;
