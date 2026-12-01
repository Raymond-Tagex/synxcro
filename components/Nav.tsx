"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

export type NavItem = { href: string; label: string; ready: boolean };
/** A category in the menu. `label: null` is a plain list with no heading (Dashboard, and the account links). */
export type NavGroup = { label: string | null; items: NavItem[] };

const matches = (href: string, path: string) => (href === "/app" ? path === "/app" : path === href || path.startsWith(href + "/"));

export function Nav({ groups }: { groups: NavGroup[] }) {
  const path = usePathname();
  // The closest match only: on /app/costing/reports, "BOM reports" is lit, not "Costing" as well.
  const best = groups.flatMap((g) => g.items).filter((i) => matches(i.href, path)).sort((a, b) => b.href.length - a.href.length)[0]?.href;
  const isActive = (href: string, _path: string) => href === best;
  const current = groups.find((g) => g.label && g.items.some((i) => isActive(i.href, path)))?.label ?? null;
  // One category open at a time, as in the Tagex apps: the one holding the page you are on, until you open another.
  const [open, setOpen] = useState<string | null>(current);
  useEffect(() => setOpen(current), [current]);

  const link = (item: NavItem) => {
    const active = isActive(item.href, path);
    return (
      <Link key={item.href} href={item.href} className={active ? "active" : undefined} aria-current={active ? "page" : undefined}>
        {item.label}
        {!item.ready && <span className="soon">Soon</span>}
      </Link>
    );
  };

  return (
    <nav className="nav" aria-label="Modules">
      {groups.map((g, n) => {
        if (!g.label) return <div key={n} className="nav-plain">{g.items.map(link)}</div>;
        const expanded = open === g.label;
        const id = `nav-${g.label.toLowerCase().replace(/\W+/g, "-")}`;
        return (
          <div key={g.label} className={`nav-group${current === g.label ? " has-current" : ""}`} role="group" aria-label={g.label}>
            <button type="button" className="nav-cat" aria-expanded={expanded} aria-controls={id} onClick={() => setOpen(expanded ? null : g.label)}>
              {g.label}
              <span className="caret" aria-hidden="true">{expanded ? "▴" : "▾"}</span>
            </button>
            <div id={id} className="nav-pages" hidden={!expanded}>
              {g.items.map(link)}
            </div>
          </div>
        );
      })}
    </nav>
  );
}
