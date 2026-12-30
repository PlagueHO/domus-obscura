import { useEffect, useId, useState, type ReactNode } from "react";
import { Button } from "./ui";
import { Icon, type IconName } from "./Media";

type NavLink = { href: string; label: string; icon: IconName; section: string };

const musicLinks: NavLink[] = [
  { href: "#/", label: "Download", icon: "download", section: "" },
  { href: "#/library", label: "Library", icon: "folder", section: "library" },
];
/** Occasional tasks. The phone bottom bar keeps them behind Manage. */
const manageLinks: NavLink[] = [
  { href: "#/recovery", label: "Recovery", icon: "refresh", section: "recovery" },
  { href: "#/library-scans", label: "Library scans", icon: "scan", section: "library-scans" },
  { href: "#/artist-photos", label: "Artist photos", icon: "image", section: "artist-photos" },
  { href: "#/inbox", label: "Decisions", icon: "inbox", section: "inbox" },
];
const downloadSections = ["", "search", "artist", "album", "request"];
const sectionOf = (route: string) => route.split("?")[0]?.split("/")[1] ?? "";
const isCurrent = (link: NavLink, section: string) =>
  link.section ? section === link.section : downloadSections.includes(section);

const narrowQuery = () => globalThis.matchMedia?.("(max-width: 700px)");

/** Phone widths use the bottom bar in place of the sidebar. */
export function useNarrow() {
  const [narrow, setNarrow] = useState(() => narrowQuery()?.matches ?? false);
  useEffect(() => {
    const query = narrowQuery();
    const follow = () => setNarrow(query.matches);
    query.addEventListener("change", follow);
    return () => query.removeEventListener("change", follow);
  }, []);
  return narrow;
}

export function useSidebarCollapsed() {
  const [collapsed, setCollapsed] = useState(false);
  return [collapsed, () => setCollapsed((value) => !value)] as const;
}

function SidebarLink({
  href,
  label,
  icon,
  current,
}: {
  href: string;
  label: string;
  icon: IconName;
  current: boolean;
}) {
  return (
    <a
      href={href}
      className={`side-link ${current ? "selected" : ""}`}
      aria-label={label}
      title={label}
      aria-current={current ? "page" : undefined}
    >
      <Icon name={icon} />
      <span>{label}</span>
    </a>
  );
}

/** Groups that share one details name open one at a time, with no script. */
function SidebarGroup({
  name,
  label,
  icon,
  tone,
  open,
  children,
}: {
  name: string;
  label: string;
  icon: IconName;
  tone: "music" | "tv" | "movies";
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details className="sidebar-group" data-tone={tone} name={name} open={open}>
      <summary className="side-link" aria-label={label} title={label}>
        <Icon name={icon} />
        <span>{label}</span>
        <span className="sidebar-chevron" aria-hidden="true">
          <Icon name="chevron-down" />
        </span>
      </summary>
      <div className="sidebar-group-items">{children}</div>
    </details>
  );
}

function ComingLater() {
  return (
    <p className="side-link sidebar-note" title="Coming later">
      <Icon name="clock" />
      <span>Coming later</span>
    </p>
  );
}

export function ApplicationSidebar({
  route,
  settingsOpen,
  accountOpen,
  onAccountToggle,
  collapsed,
  onToggleCollapse,
}: {
  route: string;
  settingsOpen: boolean;
  accountOpen: boolean;
  onAccountToggle: () => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
}) {
  const section = sectionOf(route);
  // Each sidebar needs its own name, or two sidebars on one page would close each other.
  const groupName = useId();

  return (
    <aside className="sidebar application-sidebar" data-collapsed={collapsed}>
      <div className="sidebar-top">
        <Button
          variant="ghost"
          className="sidebar-control sidebar-collapse"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          onClick={onToggleCollapse}
        >
          <Icon name="collapse" />
          <span>Collapse sidebar</span>
        </Button>
      </div>
      <nav className="sidebar-navigation" aria-label="Media navigation">
        <SidebarGroup name={groupName} label="Music" icon="music" tone="music" open>
          {[...musicLinks, ...manageLinks].map((link) => (
            <SidebarLink key={link.href} {...link} current={isCurrent(link, section)} />
          ))}
        </SidebarGroup>
        <SidebarGroup name={groupName} label="TV shows" icon="tv" tone="tv">
          <ComingLater />
        </SidebarGroup>
        <SidebarGroup name={groupName} label="Movies" icon="movies" tone="movies">
          <ComingLater />
        </SidebarGroup>
      </nav>
      <div className="sidebar-utilities">
        <SidebarLink
          href="#/diagnostics"
          label="Diagnostics"
          icon="scan"
          current={section === "diagnostics"}
        />
        <SettingsLink label="System settings" open={settingsOpen} />
        <AccountButton open={accountOpen} onToggle={onAccountToggle} />
      </div>
    </aside>
  );
}

function SettingsLink({ label, open }: { label: string; open: boolean }) {
  return (
    <a
      className={`side-link ${open ? "selected" : ""}`}
      href="#/settings"
      aria-label="System settings"
      title="System settings"
      aria-haspopup="dialog"
      aria-current={open ? "page" : undefined}
    >
      <Icon name="settings" />
      <span>{label}</span>
    </a>
  );
}

function AccountButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <Button
      variant="ghost"
      className={`side-link ${open ? "selected" : ""}`}
      aria-label="Account"
      title="Account"
      aria-expanded={open}
      onClick={onToggle}
    >
      <Icon name="account" />
      <span>Account</span>
    </Button>
  );
}

export function BottomBar({
  route,
  settingsOpen,
  accountOpen,
  onAccountToggle,
}: {
  route: string;
  settingsOpen: boolean;
  accountOpen: boolean;
  onAccountToggle: () => void;
}) {
  const section = sectionOf(route);
  const menuId = useId();
  const more: NavLink[] = [
    ...manageLinks,
    { href: "#/diagnostics", label: "Diagnostics", icon: "scan", section: "diagnostics" },
  ];
  const managing = more.some((link) => isCurrent(link, section));

  return (
    <nav className="bottom-bar" aria-label="Media navigation">
      {musicLinks.map((link) => (
        <SidebarLink key={link.href} {...link} current={isCurrent(link, section)} />
      ))}
      <Button
        variant="ghost"
        className={`side-link ${managing ? "selected" : ""}`}
        aria-label="Manage"
        title="Manage"
        popoverTarget={menuId}
      >
        <Icon name="edit" />
        <span>Manage</span>
      </Button>
      {/* The key closes the menu after a link changes the page. */}
      <div key={route} id={menuId} className="bottom-menu" popover="auto">
        {more.map((link) => (
          <SidebarLink key={link.href} {...link} current={isCurrent(link, section)} />
        ))}
      </div>
      <SettingsLink label="Settings" open={settingsOpen} />
      <AccountButton open={accountOpen} onToggle={onAccountToggle} />
    </nav>
  );
}
