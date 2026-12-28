import { useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "../../auth/AuthContext";
import { initials } from "../../lib/txns";
import {
  IconDashboard, IconSearch, IconCreditCard, IconReserves, IconLent, IconChit, IconEvents, IconInsights, IconCategories, IconExport, IconSettings, IconProfile, IconAdmin, IconMenu, IconPlus,
  IconChevL, IconChevR, IconSms,
} from "../ui/Icons";

const NAV_CTA = { path: "/record", label: "Record Expense", Icon: IconPlus };
const NAV_MAIN = [
  { path: "/dashboard",  label: "Dashboard",      Icon: IconDashboard },
  { path: "/transactions/search", label: "Search", Icon: IconSearch },
  { path: "/subscriptions", label: "Subscriptions", Icon: IconCreditCard },
  { path: "/reserves",   label: "Reserves",       Icon: IconReserves },
  { path: "/lents",      label: "Lent",            Icon: IconLent },
  { path: "/chits",      label: "Chit funds",      Icon: IconChit },
  { path: "/events",     label: "Events",          Icon: IconEvents },
  { path: "/insights",   label: "Insights",         Icon: IconInsights },
  { path: "/categories", label: "Map Categories",  Icon: IconCategories },
];
const NAV_TOOLS = [
  { path: "/sms-drafts", label: "SMS Drafts", Icon: IconSms },
  { path: "/export",   label: "Import / Export", Icon: IconExport },
  { path: "/settings", label: "Settings",         Icon: IconSettings },
  { path: "/profile",  label: "Profile",          Icon: IconProfile },
];
const NAV_ADMIN = { path: "/admin", label: "Admin", Icon: IconAdmin };

interface Props {
  children: React.ReactNode;
}

export function AppShell({ children }: Props) {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [navOpen, setNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const toggleLabel = collapsed ? "Expand sidebar" : "Collapse sidebar";
  const navTools = profile?.is_admin ? [...NAV_TOOLS, NAV_ADMIN] : NAV_TOOLS;

  const userInitials = profile
    ? initials(profile.display_name || profile.email.split("@")[0])
    : "?";

  function go(path: string) {
    if (!window.dispatchEvent(new Event("events:before-navigate", { cancelable: true }))) return;
    navigate(path);
    setNavOpen(false);
  }

  return (
    <div className="shell">
      {/* mobile scrim */}
      <div
        className={"scrim" + (navOpen ? " show" : "")}
        onClick={() => setNavOpen(false)}
      />

      {/* sidebar */}
      <aside className={"sidebar" + (navOpen ? " open" : "") + (collapsed ? " collapsed" : "")}>
        <div className="side-brand">
          <div className="logo-word">pennywise</div>
          <button
            type="button"
            className="sidebar-toggle"
            aria-label={toggleLabel}
            title={toggleLabel}
            aria-expanded={!collapsed}
            aria-controls="sidebar-nav"
            onClick={() => setCollapsed(value => !value)}
          >
            {collapsed ? <IconChevR /> : <IconChevL />}
          </button>
        </div>

        <nav id="sidebar-nav" className="nav">
          <button
            className={"nav-cta" + (pathname.startsWith(NAV_CTA.path) ? " active" : "")}
            title={collapsed ? NAV_CTA.label : undefined}
            aria-label={NAV_CTA.label}
            onClick={() => go(NAV_CTA.path)}
          >
            <NAV_CTA.Icon size={16} /> <span>{NAV_CTA.label}</span>
          </button>
          {NAV_MAIN.map(({ path, label, Icon }) => (
            <button
              key={path}
              aria-label={label}
              title={collapsed ? label : undefined}
              className={"nav-item" + (pathname.startsWith(path) ? " active" : "")}
              onClick={() => go(path)}
            >
              <Icon /> <span>{label}</span>
            </button>
          ))}
          <div className="nav-label">Tools</div>
          {navTools.map(({ path, label, Icon }) => (
            <button
              key={path}
              aria-label={label}
              title={collapsed ? label : undefined}
              className={"nav-item" + (pathname.startsWith(path) ? " active" : "")}
              onClick={() => go(path)}
            >
              <Icon /> <span>{label}</span>
            </button>
          ))}
        </nav>

        <div className="side-user" title={collapsed ? "Profile" : undefined} onClick={() => go("/profile")}>
          <div className="avatar">{userInitials}</div>
          <div className="side-user-text">
            <div className="nm">{profile?.display_name || profile?.email.split("@")[0] || "—"}</div>
            <div className="em">{profile?.email || ""}</div>
          </div>
        </div>
      </aside>

      {/* main */}
      <main className="main">
        <div className="topbar">
          <button
            className="hamburger"
            onClick={() => setNavOpen(true)}
            aria-label="Menu"
          >
            <IconMenu size={18} />
          </button>
          <div className="logo-word" style={{ fontSize: 16 }}>pennywise</div>
        </div>

        {children}
      </main>
    </div>
  );
}
