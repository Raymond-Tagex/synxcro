import Link from "next/link";
import { Nav, type NavGroup, type NavItem } from "@/components/Nav";
import { Wordmark } from "@/components/Wordmark";
import { MODULES, getContext } from "@/lib/company";
import { signOut } from "@/app/login/actions";
import { SubmitButton } from "@/components/SubmitButton";

export default async function ShellLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getContext();
  // A module from MODULES, or nothing when the person's access level cannot view it.
  const mod = (key: (typeof MODULES)[number]["key"], label?: string): NavItem[] => {
    const m = MODULES.find((x) => x.key === key)!;
    if (m.area && !ctx.can(m.area, "view")) return [];
    return [{ href: m.href, label: label ?? m.label, ready: m.ready && ctx.modules.includes(m.key) }];
  };
  const page = (ok: boolean, href: string, label: string): NavItem[] => (ok ? [{ href, label, ready: true }] : []);

  // Grouped like the Tagex apps: Dashboard, then Stock in the order the paper runs (request, pick, deliver,
  // return) and the catalogue, then BOM, then Finance. A category left with no page for this person is not shown.
  const groups: NavGroup[] = [
    { label: null, items: [{ href: "/app", label: "Dashboard", ready: true }] },
    {
      label: "Operations",
      items: [...page(ctx.can("tickets", "view") || ctx.can("site_information", "view"), "/app/om", "O&M overview"), ...mod("schedule"), ...page(ctx.can("tickets", "view"), "/app/tickets", "Tickets"), ...mod("projects"), ...page(ctx.can("clients", "view"), "/app/sites", "Clients & sites"), ...mod("docs")],
    },
    {
      label: "Stock",
      items: [
        ...page(ctx.can("requests", "view"), "/app/requests", "Stock requests"),
        ...page(ctx.can("slips", "view"), "/app/picking", "Picking slips"),
        ...mod("deliver", "Deliveries"),
        ...page(ctx.can("returns", "view"), "/app/returns", "Returns"),
        ...page(ctx.can("stock", "view"), "/app/stock", "Catalogue"),
        ...page(ctx.can("slips", "view") || ctx.can("deliveries", "view"), "/app/reports", "Reports"),
      ],
    },
    {
      label: "BOM",
      items: [
        ...page(ctx.can("boms", "view"), "/app/bom", "BOMs"),
        ...page(ctx.can("suppliers", "view"), "/app/suppliers", "Suppliers"),
        ...mod("other-requests"),
      ],
    },
    { label: "Finance", items: [...page(ctx.can("costing", "view"), "/app/costing", "Costing"),
        ...page(ctx.can("costing", "view") && ctx.can("boms", "view"), "/app/costing/reports", "BOM reports"), ...mod("expenses")] },
    {
      label: null,
      items: [
        { href: "/app/team", label: "Team", ready: true },
        ...page(ctx.canManageUsers, "/app/admin", "Admin"),
        { href: "/app/account", label: "My account", ready: true },
      ],
    },
  ].filter((g) => g.items.length > 0);
  return (
    <div className="shell">
      <aside className="side">
        <Link href="/app" className="brand">
          <img src="/mark.svg" alt="" width={32} height={32} />
          <Wordmark />
        </Link>
        <Nav groups={groups} />
        <div className="who">
          <div style={{ color: "#EEF1EA", fontWeight: 600 }}>{ctx.companyName}</div>
          <div>{ctx.email}</div>
          <div>{ctx.roleLabel}{ctx.source === "tagex_iam" ? " · Tagex login" : ""}</div>
          <form action={signOut}>
            <SubmitButton className="" pendingText="Signing out…">Sign out</SubmitButton>
          </form>
        </div>
      </aside>
      <main className="main on-light">{children}</main>
    </div>
  );
}
