"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/**
 * Keep checkout out of the Work Orders workspace. The existing Parts Station
 * route and every server authorization still enforce their original policy.
 */
export default function PartsStationNavLink() {
  const pathname = usePathname() ?? "";
  if (/^\/(?:maintenance\/)?work-orders(?:\/|$)/.test(pathname)) return null;
  return <Link href="/maintenance/checkout" className="site-link">Checkout</Link>;
}
