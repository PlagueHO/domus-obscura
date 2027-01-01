import { useState, type ReactNode } from "react";
import type { Location } from "../src/generated/Location";
import type { LibrarySetup } from "../src/generated/LibrarySetup";
import type { RegisterSelectedLibraryFolder } from "../src/generated/RegisterSelectedLibraryFolder";
import { request } from "./api";
import { useCommand } from "./hooks";
import {
  Alert,
  Badge,
  Button,
  CompactTable,
  Empty,
  HoverPanel,
  IconBadge,
  SavedError,
  SettingsRow,
  StatusBadge,
  type Status,
  type Tone,
} from "./components/ui";
import { Icon, type IconName } from "./components/Media";

export function needsLibrarySetup(setup: LibrarySetup): boolean {
  return setup.primary_id === null || !setup.output_configured;
}

export function libraryRole(location: Location): string {
  return location.kind === "main" ? "Primary library" : "Backup library";
}

export function libraryFolder(location: Location): string {
  const path = location.display_path ?? location.root;
  if (path.startsWith("storage-root:")) return `Configured media folder (${path.slice(13)})`;
  if (path.startsWith("paired-media-root:")) return `Paired media folder (${path.slice(18)})`;
  return path.startsWith("\\\\?\\UNC\\")
    ? `\\\\${path.slice(8)}`
    : path.startsWith("\\\\?\\")
      ? path.slice(4)
      : path;
}

export function indexStatus(location: Location): string {
  switch (location.coverage) {
    case "complete":
      return "Last full scan completed";
    case "scanning":
      return "Scan in progress";
    case "incomplete":
      return "Last scan incomplete";
    default:
      return "Not yet scanned";
  }
}

const automaticScanLabels: Record<string, string> = {
  pending: "Pending",
  queued: "Queued",
  running: "In progress",
  waiting: "Waiting",
  failed: "Failed",
  interrupted: "Interrupted",
  complete: "Finished",
};

function coverageStatus(location: Location): Status {
  switch (location.coverage) {
    case "complete":
      return "complete";
    case "scanning":
      return "scanning";
    case "incomplete":
      return "attention";
    default:
      return "pending";
  }
}

function coverageLabel(location: Location): string {
  switch (location.coverage) {
    case "complete":
      return "Scanned";
    case "scanning":
      return "Scanning";
    case "incomplete":
      return "Incomplete";
    default:
      return "Not scanned";
  }
}

function scanIcon(location: Location): { label: string; tone: Tone; icon: IconName } {
  const automatic = location.automatic_scan;
  if (!location.native_identity)
    return { label: "Setup required", tone: "warning", icon: "warning" };
  if (location.coverage === "scanning") return { label: "Scanning", tone: "info", icon: "scan" };
  if (
    location.coverage === "incomplete" ||
    location.last_error ||
    automatic?.last_error ||
    ["failed", "interrupted"].includes(automatic?.state ?? "")
  )
    return { label: "Needs attention", tone: "warning", icon: "warning" };
  return location.coverage === "complete"
    ? { label: "Scanned", tone: "success", icon: "check" }
    : { label: "Not scanned", tone: "neutral", icon: "clock" };
}

export function LibraryFolderList({
  locations,
  details,
}: {
  locations: Location[];
  details?: (location: Location) => ReactNode;
}) {
  const primaryFirst = [...locations].sort(
    (a, b) => Number(b.kind === "main") - Number(a.kind === "main"),
  );
  return (
    <ul className="library-folder-list" aria-label="Libraries">
      {primaryFirst.map((location) => {
        const status = scanIcon(location);
        const automatic = location.automatic_scan;
        return (
          <li className="library-folder" key={location.id}>
            <IconBadge label={status.label} tone={status.tone}>
              <Icon name={status.icon} />
            </IconBadge>
            <div className="library-folder-main">
              <h3>{libraryRole(location)}</h3>
              <p className="library-folder-path" title={location.root}>
                {libraryFolder(location)}
              </p>
              <div className="library-folder-status muted">
                {details ? (
                  <HoverPanel label="Scan details" trigger={indexStatus(location)}>
                    {details(location)}
                  </HoverPanel>
                ) : (
                  <span>{indexStatus(location)}</span>
                )}
                {location.observed_at !== null &&
                  ` · ${new Date(location.observed_at * 1000).toLocaleString()}`}
                {location.scan_only && " · Scan only"}
              </div>
              <SavedError message={location.last_error} />
              {automatic && (automatic.state !== "complete" || automatic.last_error) && (
                <>
                  <p>
                    Automatic scan:{" "}
                    {automatic.state === "complete"
                      ? "Needs attention"
                      : (automaticScanLabels[automatic.state] ?? "Status unknown")}
                  </p>
                  {automatic.last_error ? (
                    <SavedError message={automatic.last_error} />
                  ) : automatic.state === "pending" ? (
                    <p className="muted">Waiting for a worker or scan submission.</p>
                  ) : null}
                  {(["failed", "interrupted"].includes(automatic.state) ||
                    automatic.last_error) && (
                    <p className="muted">
                      The folder remains active. Request a library scan to retry.
                    </p>
                  )}
                </>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function LibraryFolderTable({ label, locations }: { label: string; locations: Location[] }) {
  return (
    <CompactTable label={label} columns={["Folder", "Status"]}>
      {locations.map((location) => (
        <tr key={location.id}>
          <td>
            <div className="folder-table-location">
              <Icon name="folder" />
              <span className="library-folder-path">{libraryFolder(location)}</span>
            </div>
            <SavedError message={location.last_error} />
          </td>
          <td>
            {!location.native_identity && <Badge tone="warning">Setup required</Badge>}
            {location.scan_only && <Badge>Scan only</Badge>}
            <StatusBadge status={coverageStatus(location)}>{coverageLabel(location)}</StatusBadge>
          </td>
        </tr>
      ))}
    </CompactTable>
  );
}

export function LibraryFolderRegistration({
  setup,
  locations,
  disabled,
  onChanged,
  embedded = false,
}: {
  setup: LibrarySetup | undefined;
  locations: Location[];
  disabled: boolean;
  onChanged: () => void;
  embedded?: boolean;
}) {
  const available = setup?.folders.filter((folder) => folder.location_id === null) ?? [];
  const [selected, setSelected] = useState("");
  const [registered, setRegistered] = useState(false);
  const hasPrimary = locations.some((location) => location.kind === "main");
  const command = useCommand();
  const folder = available.find((item) => `${item.paired}:${item.root_id}` === selected);
  const busy = disabled || command.busy;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!folder || busy) return;
        void command.run(async () => {
          const body: RegisterSelectedLibraryFolder = {
            root_id: folder.root_id,
            paired: folder.paired,
            kind: hasPrimary ? "backup" : "main",
          };
          await request<Location>("/api/library/folders", { body });
          setRegistered(true);
          onChanged();
        });
      }}
    >
      {!embedded && <h3>{hasPrimary ? "Add backup library" : "Choose your primary library"}</h3>}
      <SettingsRow label="Library folder" hint="Select a folder configured on the host." wide>
        {(control) => (
          <div className="path-field">
            <select
              {...control}
              value={selected}
              disabled={busy || available.length === 0}
              required
              onChange={(event) => {
                setSelected(event.target.value);
                setRegistered(false);
              }}
            >
              <option value="">Select a configured folder</option>
              {available.map((item) => (
                <option
                  key={`${item.paired}:${item.root_id}`}
                  value={`${item.paired}:${item.root_id}`}
                >
                  {item.display_path}
                </option>
              ))}
            </select>
            <Button
              type="submit"
              disabled={busy || !folder || locations.length >= 100}
              width={embedded ? "medium" : undefined}
              icon={embedded ? <Icon name="plus" /> : undefined}
              busy={embedded && command.busy}
            >
              {!embedded && command.busy
                ? "Registering…"
                : hasPrimary
                  ? embedded
                    ? "Register folder"
                    : "Add backup"
                  : "Use as primary"}
            </Button>
          </div>
        )}
      </SettingsRow>
      {!available.length && setup && !embedded && (
        <Empty>No unregistered media folders are configured.</Empty>
      )}
      {registered && <p role="status">Folder registered. No scan was started.</p>}
      <Alert error={command.error} />
      {!embedded && (
        <p className="muted">
          Backups come from the host storage configuration. Stop the API and workers, add the
          folder, then restart.
        </p>
      )}
    </form>
  );
}
