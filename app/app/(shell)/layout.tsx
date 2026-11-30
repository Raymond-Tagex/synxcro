import Link from "next/link";
import { Nav } from "@/components/Nav";
import { Wordmark } from "@/components/Wordmark";
import { MODULES, getContext } from "@/lib/company";
import { signOut } from "@/app/login/actions";
import { SubmitButton } from "@/components/SubmitButton";

export default async function ShellLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getContext();
  const items = [
    { href: "/app", label: "Today", ready: true },
    ...MODULES.filter((m) => !m.area || ctx.can(m.area, "view")).map((m) => ({
      href: m.href,
      label: m.label,
      ready: m.ready && ctx.modules.includes(m.key),
    })),
    ...(ctx.can("requests", "view") ? [{ href: "/app/requests", label: "Stock requests", ready: true }] : []),
    ...(ctx.can("slips", "view") ? [{ href: "/app/picking", label: "Picking slips", ready: true }] : []),
    ...(ctx.can("stock", "view") ? [{ href: "/app/stock", label: "Stock list", ready: true }] : []),
    ...(ctx.can("clients", "view") ? [{ href: "/app/sites", label: "Clients & sites", ready: true }] : []),
    { href: "/app/team", label: "Team", ready: true },
    ...(ctx.canManageUsers ? [{ href: "/app/admin", label: "Admin", ready: true }] : []),
    { href: "/app/account", label: "My account", ready: true },
  ];
  return (
    <div className="shell">
      <aside className="side">
        <Link href="/app" className="brand">
          <img src="/mark.svg" alt="" width={32} height={32} />
          <Wordmark />
        </Link>
        <Nav items={items} />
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
