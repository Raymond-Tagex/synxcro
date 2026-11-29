"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export type NavItem = { href: string; label: string; ready: boolean };

export function Nav({ items }: { items: NavItem[] }) {
  const path = usePathname();
  return (
    <nav className="nav" aria-label="Modules">
      {items.map((item) => {
        const active = item.href === "/app" ? path === "/app" : path.startsWith(item.href);
        return (
          <Link key={item.href} href={item.href} className={active ? "active" : undefined} aria-current={active ? "page" : undefined}>
            {item.label}
            {!item.ready && <span className="soon">Soon</span>}
          </Link>
        );
      })}
    </nav>
  );
}
