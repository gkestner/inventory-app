"use client";

import { usePathname } from "next/navigation";

import { useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

function subscribe() { return () => undefined; }
const clientReady = () => true;
const serverReady = () => false;

export default function ResponsiveSidebar({ children }: { children: ReactNode }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();
  const [expandedPath, setExpandedPath] = useState<string | null>(null);
  const expanded = expandedPath !== null && expandedPath === pathname;
  const enhanced = useSyncExternalStore(subscribe, clientReady, serverReady);

  return (
    <div className="admin-sidebar-disclosure" data-enhanced={enhanced} data-expanded={expanded} onKeyDown={(event) => {
      if (event.key !== "Escape" || !expanded || !button.current?.getClientRects().length) return;
      setExpandedPath(null);
      button.current.focus();
    }}>
      <button ref={button} type="button" className="site-link admin-sidebar-toggle"
        aria-expanded={expanded} aria-controls={id} onClick={() => setExpandedPath(expanded ? null : pathname)}>
        {expanded ? "Hide pinned pages" : "Show pinned pages"}
      </button>
      <div id={id} className="admin-sidebar-panel">{children}</div>
    </div>
  );
}
