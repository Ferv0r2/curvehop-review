"use client";

import NextLink, { useLinkStatus } from "next/link";
import { useState, useTransition, type ComponentProps } from "react";
import { useRouter } from "next/navigation";
import { publicNavigationHref } from "@/lib/navigation-provenance";
import { createPortal } from "react-dom";

function PendingNavigation({ contextualPending = false }: { contextualPending?: boolean }) {
  const { pending } = useLinkStatus();
  // Keep the existing article visible while the server answers. A portal keeps
  // the indicator fixed even when the clicked card has a CSS transform.
  return pending || contextualPending ? createPortal(
    <div className="route-pending" data-route-pending role="status">
      <span className="route-pending-label">페이지를 불러오고 있어요</span>
    </div>,
    document.body,
  ) : null;
}

/** Full prefetch on intent, not for every company/job entering the viewport. */
export default function NavigationLink({ children, href, prefetch, onNavigate, onMouseEnter, onFocus, onTouchStart, ...props }: ComponentProps<typeof NextLink>) {
  const [intent, setIntent] = useState(false);
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const publicHref = typeof href === 'string' ? publicNavigationHref(href) : href;
  const contextual = publicHref !== href;
  return <NextLink
    {...props}
    href={publicHref}
    // Do not prefetch the clean page and then fetch the contextual page again.
    prefetch={contextual ? false : prefetch ?? intent}
    onNavigate={event => {
      let cancelled = false;
      onNavigate?.({ preventDefault() { cancelled = true; event.preventDefault(); } });
      if (cancelled || !contextual || typeof href !== 'string') return;
      event.preventDefault();
      startTransition(() => {
        const options = { scroll: props.scroll, transitionTypes: props.transitionTypes };
        if (props.replace) router.replace(href, options);
        else router.push(href, options);
      });
    }}
    onMouseEnter={event => { onMouseEnter?.(event); if (!event.defaultPrevented) setIntent(true); }}
    onFocus={event => { onFocus?.(event); if (!event.defaultPrevented) setIntent(true); }}
    onTouchStart={event => { onTouchStart?.(event); if (!event.defaultPrevented) setIntent(true); }}
  >
    {children}
    <PendingNavigation contextualPending={pending} />
  </NextLink>;
}
