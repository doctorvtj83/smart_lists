"use client";

import type { ReactNode } from "react";
import { clearAllConversations, getDeviceStorage } from "@/lib/agent/history/deviceStore";
import { clearAllPendingPhotos, getDevicePhotoStore } from "@/lib/agent/photo/pendingPhoto";

type SignOutFormProps = {
  /** The Server Action that signs out; the session handling stays on the server. */
  action: () => Promise<void>;
  /** The submit control, styled by the caller. */
  children: ReactNode;
  className?: string;
};

/**
 * The sign-out form, used by both places that offer „Abmelden" (nav panel and Home).
 *
 * Why a client component: signing out must also discard the assistant's conversations stored on
 * this device at once (spec decision A4). The server cannot reach localStorage, so the form clears
 * it in onSubmit — which runs before the Server Action is posted — and then lets the action sign out.
 * The same goes for the photo store (IndexedDB, Slice 25), which keeps a photo whose answer is pending.
 * One component for both places, so neither can forget the clearing.
 */
export function SignOutForm({ action, children, className }: SignOutFormProps) {
  return (
    <form action={action} className={className} onSubmit={() => {
        clearAllConversations(getDeviceStorage());
        // Fire and forget: the form navigates right away, so the clearing cannot be awaited. The
        // photo hook's orphan rule (a stored photo without a pending message is deleted on the next
        // visit) is the backstop if the navigation wins the race.
        void clearAllPendingPhotos(getDevicePhotoStore());
      }}>
      {children}
    </form>
  );
}
