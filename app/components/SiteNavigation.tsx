"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { usePathname } from "next/navigation";

function subscribe() { return () => undefined; }
const clientReady = () => true;
const serverReady = () => false;

export default function SiteNavigation({
  label,
  brand,
  primary,
  children,
  variant = "default",
}: {
  label: string;
  brand: ReactNode;
  primary?: ReactNode;
  children: ReactNode;
  variant?: "default" | "admin" | "maintenance";
}) {
  const id = useId();
  const pathname = usePathname();
  const root = useRef<HTMLElement>(null);
  const mobileToggle = useRef<HTMLButtonElement>(null);
  // Keep every link visible before hydration; collapse only once the control works.
  const enhanced = useSyncExternalStore(subscribe, clientReady, serverReady);
  const [expandedPath, setExpandedPath] = useState<string | null>(null);
  const expanded = expandedPath !== null && expandedPath === pathname;

  useEffect(() => {
    const navigation = root.current;
    if (!navigation) return;
    for (const group of navigation.querySelectorAll<HTMLDetailsElement>(".site-nav-group")) {
      group.open = false;
      group.removeAttribute("data-current");
    }
    for (const anchor of navigation.querySelectorAll<HTMLAnchorElement>("a[href]")) {
      const href = anchor.getAttribute("href");
      const active = href?.startsWith("/") && href.split(/[?#]/)[0] === pathname;
      if (active) {
        anchor.setAttribute("aria-current", "page");
        anchor.closest(".site-nav-group")?.setAttribute("data-current", "");
      } else {
        anchor.removeAttribute("aria-current");
      }
    }
  }, [pathname]);

  useEffect(() => {
    const navigation = root.current;
    if (!navigation) return;

    function closeGroups() {
      for (const group of navigation?.querySelectorAll<HTMLDetailsElement>(".site-nav-group[open]") ?? []) {
        group.open = false;
      }
    }
    function onToggle(event: Event) {
      if (!(event.target instanceof HTMLDetailsElement)) return;
      const group = event.target;
      if (!group.matches(".site-nav-group") || !group.open) return;
      for (const other of navigation?.querySelectorAll<HTMLDetailsElement>(".site-nav-group[open]") ?? []) {
        if (other !== group) other.open = false;
      }
      const popover = group.querySelector<HTMLElement>(".site-nav-menu");
      if (popover) {
        popover.style.removeProperty("--site-menu-shift");
        // In the compact layout the menu is in normal flow. Desktop popovers are shifted away from screen edges.
        if (getComputedStyle(popover).position === "absolute") {
          const overflow = popover.getBoundingClientRect().right - document.documentElement.clientWidth + 12;
          if (overflow > 0) popover.style.setProperty("--site-menu-shift", `-${overflow}px`);
        }
      }
    }
    function onClick(event: MouseEvent) {
      if (!(event.target instanceof Element)) return;
      if (!navigation?.contains(event.target)) {
        closeGroups();
        return;
      }
      const link = event.target.closest("a[href]");
      if (link && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
        closeGroups();
        setExpandedPath(null);
      }
    }

    navigation.addEventListener("toggle", onToggle, true);
    document.addEventListener("click", onClick);
    window.addEventListener("resize", closeGroups);
    return () => {
      navigation.removeEventListener("toggle", onToggle, true);
      document.removeEventListener("click", onClick);
      window.removeEventListener("resize", closeGroups);
    };
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape") return;
    const group = event.target instanceof Element
      ? event.target.closest<HTMLDetailsElement>(".site-nav-group[open]")
      : null;
    if (group) {
      event.preventDefault();
      group.open = false;
      group.querySelector("summary")?.focus();
    } else if (expanded && mobileToggle.current?.getClientRects().length) {
      event.preventDefault();
      setExpandedPath(null);
      mobileToggle.current.focus();
    }
  }

  return (
    <nav
      aria-label={label}
      className={`site-nav-shell site-nav-${variant}`}
      data-enhanced={enhanced}
      data-expanded={expanded}
      ref={root}
      onKeyDown={onKeyDown}
    >
      <div className="site-nav-inner">
        <div className="site-nav-heading">
          {brand}
          <button ref={mobileToggle} type="button" className="site-link site-nav-toggle" aria-controls={id} aria-expanded={expanded}
            onClick={() => {
              if (expanded) for (const group of root.current?.querySelectorAll<HTMLDetailsElement>(".site-nav-group[open]") ?? []) group.open = false;
              setExpandedPath(expanded ? null : pathname);
            }}
          >
            {expanded ? "Close menu" : "More pages"}
          </button>
        </div>
        {primary ? <div className="site-nav-primary">{primary}</div> : null}
        <div className="site-nav-overflow" id={id}>{children}</div>
      </div>
    </nav>
  );
}
