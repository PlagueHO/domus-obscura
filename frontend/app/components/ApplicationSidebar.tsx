import { useEffect, useId, useState, type ReactNode } from "react";
import { Button } from "./ui";
import { Icon, type IconName } from "./Media";

const musicLinks: { href: string; label: string; icon: IconName; section: string }[] = [
  { href: "#/", label: "Download", icon: "download", section: "" },
  { href: "#/library", label: "Library", icon: "folder", section: "library" },
  { href: "#/recovery", label: "Recovery", icon: "refresh", section: "recovery" },
  { href: "#/library-scans", label: "Library scans", icon: "scan", section: "library-scans" },
  { href: "#/artist-photos", label: "Artist photos", icon: "image", section: "artist-photos" },
  { href: "#/inbox", label: "Decisions", icon: "inbox", section: "inbox" },
];
const downloadSections = ["", "search", "artist", "album", "request"];

const narrow = () => globalThis.matchMedia?.("(max-width: 700px)");

/** Phone widths start with the icon rail so that the page keeps its width. */
export function useSidebarCollapsed() {
  const [collapsed, setCollapsed] = useState(() => narrow()?.matches ?? false);
  useEffect(() => {
    const query = narrow();
    const follow = () => setCollapsed(query.matches);
    query.addEventListener("change", follow);
    return () => query.removeEventListener("change", follow);
  }, []);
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
  const section = route.split("?")[0]?.split("/")[1] ?? "";
  // Each sidebar needs its own name, or two sidebars on one page would close each other.
  const groupName = useId();
  const isCurrent = (link: (typeof musicLinks)[number]) =>
    link.section ? section === link.section : downloadSections.includes(section);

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
          {musicLinks.map((link) => (
            <SidebarLink key={link.href} {...link} current={isCurrent(link)} />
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
        <SidebarLink
          href="#/components"
          label="Component library"
          icon="inbox"
          current={section === "components"}
        />
        <a
          className={`side-link ${settingsOpen ? "selected" : ""}`}
          href="#/settings"
          aria-label="System settings"
          title="System settings"
          aria-haspopup="dialog"
          aria-current={settingsOpen ? "page" : undefined}
        >
          <Icon name="settings" />
          <span>System settings</span>
        </a>
        <Button
          variant="ghost"
          className={`side-link ${accountOpen ? "selected" : ""}`}
          aria-label="Account"
          title="Account"
          aria-expanded={accountOpen}
          onClick={onAccountToggle}
        >
          <Icon name="account" />
          <span>Account</span>
        </Button>
      </div>
    </aside>
  );
}
