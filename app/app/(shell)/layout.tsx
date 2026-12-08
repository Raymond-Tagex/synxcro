import Link from "next/link";
import { Nav, type NavGroup, type NavItem } from "@/components/Nav";
import { Wordmark } from "@/components/Wordmark";
import { MODULES, getContext } from "@/lib/company";
import { signOut } from "@/app/login/actions";
import { SubmitButton } from "@/components/SubmitButton";

/** The subscription warning: last 7 days, grace, then read-only. Always words, never colour alone. */
function BillingBanner({ ctx }: { ctx: Awaited<ReturnType<typeof getContext>> }) {
  const b = ctx.billing;
  if (!["due_soon", "grace", "read_only"].includes(b.phase)) return null;
  const what = b.inTrial ? "The free period" : "The subscription";
  const text =
    b.phase === "due_soon"
      ? `${what} ends ${b.daysLeft === 0 ? "today" : `in ${b.daysLeft} day${b.daysLeft === 1 ? "" : "s"} (${b.endsOn})`}.`
      : b.phase === "grace"
        ? `${what} ended on ${b.endsOn}. SYNxCRO turns read-only on ${b.readOnlyFrom} unless it is paid.`
        : `SYNxCRO is read-only: ${b.inTrial ? "the free period" : "the subscription"} ended${b.endsOn ? ` on ${b.endsOn}` : ""}. You can view, print and export; nothing can be added or changed until it is paid.`;
  return (
    <p className={`notice${b.phase === "due_soon" ? "" : " error"}`} role="status" style={{ marginBottom: 16 }}>
      <strong>{b.phase === "due_soon" ? "Payment due soon" : b.phase === "grace" ? "Payment overdue" : "Read-only"}.</strong> {text}{" "}
      {ctx.billingAdmin ? <Link href="/app/billing">Pay now</Link> : "Ask your owner or Admin to pay."}
    </p>
  );
}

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
        ...page(ctx.billingAdmin, "/app/billing", "Billing"),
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
        <p className="appversion" title={`Commit ${process.env.NEXT_PUBLIC_APP_COMMIT}, built ${process.env.NEXT_PUBLIC_APP_BUILT}`}>
          Version {process.env.NEXT_PUBLIC_APP_VERSION} · {process.env.NEXT_PUBLIC_APP_COMMIT} · {process.env.NEXT_PUBLIC_APP_BUILT}
        </p>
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
      <main className="main on-light">
        <BillingBanner ctx={ctx} />
        {children}
      </main>
    </div>
  );
}
