import { useEffect, useRef, useState } from "react";
import type { Location } from "../src/generated/Location";
import type { BackendConfigurationState } from "../src/generated/BackendConfigurationState";
import type { BackupLibrariesDraft } from "../src/generated/BackupLibrariesDraft";
import type { BackupLibrariesPreview } from "../src/generated/BackupLibrariesPreview";
import type { BackupLibrariesChange } from "../src/generated/BackupLibrariesChange";
import type { SaveBackupLibraries } from "../src/generated/SaveBackupLibraries";
import type { LibrarySetup } from "../src/generated/LibrarySetup";
import { ApiError, request } from "./api";
import { useCommand, useResource } from "./hooks";
import {
  Alert,
  Badge,
  Button,
  Check,
  CompactTable,
  DialogFooter,
  DialogHeader,
  HeaderIconAction,
  IconBadge,
  SavedError,
  SettingsRow,
  SettingsSaveButton,
  Subcard,
  TextField,
} from "./components/ui";
import { Icon } from "./components/Media";
import { FolderPicker } from "./FolderPicker";
import { LibraryFolderRegistration, libraryFolder } from "./LibrarySetup";
import { LibraryFolderChange, useLibraryFolderControl } from "./PrimaryLibrary";

function FolderDialog({
  primary,
  initialPath,
  disabled,
  onSubmit,
  onClose,
}: {
  primary: boolean;
  initialPath: string;
  disabled: boolean;
  onSubmit: (path: string) => Promise<void>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [path, setPath] = useState(initialPath);
  const [picking, setPicking] = useState(false);
  const command = useCommand();
  const busy = disabled || command.busy;
  useEffect(() => {
    const opener = document.activeElement;
    const modal = dialog.current;
    modal?.showModal();
    input.current?.focus();
    return () => {
      modal?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className="folder-picker library-folder-dialog"
      aria-labelledby="library-folder-dialog-title"
      aria-describedby="library-folder-dialog-instruction"
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        event.stopPropagation();
        if (!command.busy) onClose();
      }}
    >
      <DialogHeader
        titleId="library-folder-dialog-title"
        title={primary ? "Change primary folder" : "Add backup folder"}
        descriptionId="library-folder-dialog-instruction"
      >
        Enter a folder path on the application host, or browse to select one.
      </DialogHeader>
      <form
        className="dialog-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || !path.trim()) return;
          void command.run(async () => {
            await onSubmit(path.trim());
            onClose();
          });
        }}
      >
        <div className="dialog-content">
          <SettingsRow label="Location" wide>
            {(attributes) => (
              <div className="path-field">
                <TextField
                  {...attributes}
                  note={
                    <>
                      For SMB or NFS, enter a host path such as <code>\\server\Music</code> or{" "}
                      <code>/mnt/music</code>. The application account needs read access.
                    </>
                  }
                  ref={input}
                  autoFocus
                  required
                  maxLength={4096}
                  value={path}
                  disabled={busy}
                  onChange={(event) => setPath(event.target.value)}
                  placeholder="D:\Music or \\server\share\Music"
                />
                <Button
                  variant="secondary"
                  width="small"
                  icon={<Icon name="folder" />}
                  disabled={busy}
                  onClick={() => setPicking(true)}
                >
                  Browse…
                </Button>
              </div>
            )}
          </SettingsRow>
          <Alert error={command.error} />
        </div>
        <DialogFooter>
          <Button
            variant="secondary"
            width="medium"
            icon={<Icon name="close" />}
            disabled={command.busy}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            width="medium"
            icon={<Icon name={primary ? "check" : "plus"} />}
            disabled={busy || !path.trim()}
            busy={command.busy}
          >
            {primary ? "Update" : "Add"}
          </Button>
        </DialogFooter>
      </form>
      {picking && (
        <FolderPicker
          initialPath={path}
          onClose={() => setPicking(false)}
          onSelect={(selected) => {
            setPath(selected);
            setPicking(false);
          }}
        />
      )}
    </dialog>
  );
}

export function LibraryFolders({
  locations,
  disabled,
  readOnly,
  onChanged,
  setup,
  onReadyChange,
}: {
  locations: Location[];
  disabled: boolean;
  readOnly: boolean;
  onChanged: () => void;
  setup: LibrarySetup | undefined;
  onReadyChange?: (ready: boolean) => void;
}) {
  const control = useLibraryFolderControl();
  const configuration = useResource(
    (signal) => request<BackendConfigurationState>("/api/system/configuration", { signal }),
    "library-folder-configuration",
  );
  const [changeId, setChangeId] = useState<number>();
  const [legacyChange, setLegacyChange] = useState<{ id: number; backup: boolean }>();
  const status = useResource(
    (signal) =>
      request<BackupLibrariesChange | null>(
        `/api/library/backups/changes${changeId === undefined ? "" : `/${changeId}`}`,
        { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) },
      ),
    `library-folder-change:${changeId ?? "latest"}`,
    1500,
  );
  const [primaryPath, setPrimaryPath] = useState<string>();
  const [removed, setRemoved] = useState<number[]>([]);
  const [additions, setAdditions] = useState<string[]>([]);
  const [dialog, setDialog] = useState<"primary" | "backup">();
  const [preview, setPreview] = useState<BackupLibrariesPreview>();
  const [confirmed, setConfirmed] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const command = useCommand();
  const saveId = useRef<string | undefined>(undefined);
  const loaded = useRef<number | undefined>(undefined);
  const completed = useRef<number | undefined>(undefined);
  const changed = useRef(onChanged);
  changed.current = onChanged;
  const primary = locations.find((location) => location.kind === "main");
  const backups = locations.filter((location) => location.kind !== "main");
  const revision = configuration.data?.active_revision;
  const baseline = locations.map((location) => `${location.id}:${location.kind}`).join(":");
  const change = status.error || status.loading ? undefined : status.data;
  const retained = status.data;
  const applying =
    retained != null &&
    retained.state !== "failed" &&
    !(retained.state === "active" && (retained.runtime_ready || retained.historical));
  const pendingId = control.data?.pending_change_id;
  const legacy = pendingId != null && !control.data?.pending_backup_set;
  const available =
    Boolean(control.data?.available && revision) &&
    !control.loading &&
    !control.error &&
    !configuration.loading &&
    !configuration.error &&
    !status.loading &&
    !status.error;
  const busy =
    disabled ||
    readOnly ||
    command.busy ||
    uncertain ||
    applying ||
    pendingId != null ||
    (changeId !== undefined && !retained);
  const dirty = primaryPath !== undefined || removed.length > 0 || additions.length > 0;
  const ready =
    Boolean(primary) &&
    !applying &&
    pendingId == null &&
    !dirty &&
    (change == null || (change.state === "active" && change.runtime_ready));
  useEffect(() => {
    onReadyChange?.(ready);
  }, [dirty, ready, onReadyChange]);
  const draft = (
    nextPrimary: string | undefined,
    nextAdditions: string[],
    nextRemoved: number[],
  ): BackupLibrariesDraft => ({
    expected_revision: revision ?? "",
    backup_ids: backups
      .filter((location) => !nextRemoved.includes(location.id))
      .map((location) => location.id),
    additions: nextAdditions,
    ...(nextPrimary !== undefined ? { primary_path: nextPrimary } : {}),
  });

  useEffect(() => {
    setPreview(undefined);
    setConfirmed(false);
  }, [baseline, revision]);

  useEffect(() => {
    if (control.data?.pending_backup_set && pendingId != null) setChangeId(pendingId);
  }, [pendingId, control.data?.pending_backup_set]);

  useEffect(() => {
    if (pendingId == null) return;
    // Keep the result mounted after activation clears the pending control.
    setLegacyChange(
      control.data?.pending_backup_set
        ? undefined
        : { id: pendingId, backup: Boolean(control.data?.pending_backup) },
    );
  }, [pendingId, control.data?.pending_backup, control.data?.pending_backup_set]);

  useEffect(() => {
    if (!change) return;
    if (applying && loaded.current !== change.id) {
      loaded.current = change.id;
      setPrimaryPath(change.draft.primary_path ?? undefined);
      setRemoved(
        backups.filter((item) => !change.draft.backup_ids.includes(item.id)).map((item) => item.id),
      );
      setAdditions(change.draft.additions);
      setPreview(undefined);
      setConfirmed(false);
    }
    if (
      !applying &&
      completed.current !== change.id &&
      (change.state === "active" || change.state === "failed")
    ) {
      completed.current = change.id;
      setUncertain(false);
      saveId.current = undefined;
      setPreview(undefined);
      setConfirmed(false);
      if (change.state === "active") {
        setPrimaryPath(undefined);
        setRemoved([]);
        setAdditions([]);
      }
      control.refresh();
      configuration.refresh();
      changed.current();
    }
  }, [change, applying, control.refresh, configuration.refresh]);

  const scanning =
    locations.some(
      (location) =>
        location.coverage === "scanning" ||
        ["pending", "queued", "running", "waiting", "interrupted"].includes(
          location.automatic_scan?.state ?? "",
        ),
    ) ||
    change?.scans.some((scan) =>
      ["pending", "queued", "running", "waiting", "interrupted"].includes(scan.state),
    );
  useEffect(() => {
    if (!scanning) return;
    const timer = setInterval(() => changed.current(), 2000);
    return () => clearInterval(timer);
  }, [scanning]);
  const scanStates = change?.scans.map((scan) => `${scan.location_id}:${scan.state}`).join(":");
  useEffect(() => {
    if (scanStates) changed.current();
  }, [scanStates]);

  async function check(
    nextPrimary: string | undefined,
    nextAdditions: string[],
    nextRemoved: number[],
  ) {
    if (busy || !available)
      throw new Error("Folder changes are not available. Close this dialog and try again.");
    setConfirmed(false);
    const nextDirty =
      nextPrimary !== undefined || nextAdditions.length > 0 || nextRemoved.length > 0;
    const result = nextDirty
      ? await request<BackupLibrariesPreview>("/api/library/backups/inspect", {
          body: draft(nextPrimary, nextAdditions, nextRemoved),
        })
      : undefined;
    saveId.current = undefined;
    setPreview(result);
    setPrimaryPath(nextPrimary);
    setAdditions(nextAdditions);
    setRemoved(nextRemoved);
  }

  async function save() {
    if (readOnly || disabled || !preview || command.busy || applying || legacy) return;
    try {
      saveId.current ??= crypto.randomUUID();
      const body: SaveBackupLibraries = {
        request_id: saveId.current,
        draft: preview.draft,
        review_token: preview.review_token,
        confirm_separation: confirmed,
      };
      const id = await request<number>("/api/library/backups/changes", { body });
      setChangeId(id);
      setLegacyChange(undefined);
      setUncertain(false);
    } catch (error) {
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
        setPreview(undefined);
        setConfirmed(false);
        saveId.current = undefined;
      } else {
        setUncertain(true);
        control.refresh();
      }
      throw error;
    }
  }

  function folderStatus(location: Location) {
    if (disabled || status.error || status.loading)
      return (
        <IconBadge label="Status unavailable" tone="warning">
          <Icon name="warning" />
        </IconBadge>
      );
    const scan =
      location.automatic_scan ?? change?.scans.find((item) => item.location_id === location.id);
    return (
      <>
        {change?.state === "active" && !change.runtime_ready && !change.historical ? (
          <IconBadge label="Activation not confirmed" tone="warning">
            <Icon name="clock" />
          </IconBadge>
        ) : (
          <Badge tone={applying ? "warning" : "success"}>Active</Badge>
        )}
        {!location.native_identity && (
          <IconBadge label="Setup required" tone="warning">
            <Icon name="settings" />
          </IconBadge>
        )}
        {location.scan_only && (
          <IconBadge label="Scan only">
            <Icon name="eye" />
          </IconBadge>
        )}
        {(location.coverage === "incomplete" ||
          location.last_error ||
          scan?.last_error ||
          ["failed", "interrupted"].includes(scan?.state ?? "")) && (
          <IconBadge label="Scan needs attention" tone="warning">
            <Icon name="warning" />
          </IconBadge>
        )}
      </>
    );
  }

  function removeButton(path: string, onClick: () => void, undo = false) {
    const label = `${undo ? "Undo removal of" : "Remove"} ${path}`;
    return (
      <HeaderIconAction label={label} disabled={busy || !available} onClick={onClick}>
        <Icon name={undo ? "undo" : "close"} />
      </HeaderIconAction>
    );
  }

  return (
    <>
      <Alert error={command.error || configuration.error || control.error || status.error} />
      {(control.loading || configuration.loading || status.loading) && (
        <p role="status">Reading folder controls…</p>
      )}
      {!control.loading && control.data?.reason && <p role="status">{control.data.reason}</p>}
      <div className="subcard-stack">
        <Subcard title="Primary library">
          <div className="library-primary-selection">
            <div className="library-primary-path">
              <p className="library-folder-path">
                {primaryPath ?? (primary ? libraryFolder(primary) : "No primary folder selected.")}
              </p>
              <div className="library-primary-actions">
                <div className="library-folder-status-pills">
                  {primaryPath !== undefined ? (
                    <IconBadge
                      tone="warning"
                      label={applying ? "Saved, not yet active" : "Pending update"}
                    >
                      <Icon name={applying ? "clock" : "edit"} />
                    </IconBadge>
                  ) : primary ? (
                    folderStatus(primary)
                  ) : null}
                </div>
                <HeaderIconAction
                  label="Edit primary folder"
                  disabled={busy || !available}
                  onClick={() => setDialog("primary")}
                >
                  <Icon name="edit" />
                </HeaderIconAction>
              </div>
            </div>
            {primaryPath !== undefined && primary && primaryPath !== libraryFolder(primary) && (
              <p className="muted">Current folder: {libraryFolder(primary)}</p>
            )}
          </div>
          {!primary && setup && setup.folders.some((folder) => folder.location_id === null) && (
            <LibraryFolderRegistration
              setup={setup}
              locations={locations}
              disabled={disabled || readOnly}
              onChanged={onChanged}
              embedded
            />
          )}
          {legacyChange && !legacyChange.backup && (
            <LibraryFolderChange
              key={legacyChange.id}
              hasPrimary={Boolean(primary)}
              disabled={disabled || readOnly}
              onChanged={onChanged}
              open={false}
              control={control}
            />
          )}
        </Subcard>
        <Subcard
          title="Backup libraries"
          actions={
            <HeaderIconAction
              label="Add backup"
              disabled={busy || !available || (!primary && primaryPath === undefined)}
              onClick={() => setDialog("backup")}
            >
              <Icon name="plus" />
            </HeaderIconAction>
          }
        >
          {backups.length || additions.length ? (
            <CompactTable
              label="Backup folders"
              columns={["Location", "Status", "Action"]}
              className="library-backup-table"
            >
              {backups.map((location) => (
                <tr key={location.id}>
                  <td>
                    <span className="library-folder-path">{libraryFolder(location)}</span>
                  </td>
                  <td>
                    <div className="library-folder-status-pills">
                      {removed.includes(location.id) ? (
                        <IconBadge label="Pending removal" tone="warning">
                          <Icon name="close" />
                        </IconBadge>
                      ) : (
                        folderStatus(location)
                      )}
                    </div>
                  </td>
                  <td>
                    {removeButton(
                      libraryFolder(location),
                      () =>
                        void command.run(() =>
                          check(
                            primaryPath,
                            additions,
                            removed.includes(location.id)
                              ? removed.filter((id) => id !== location.id)
                              : [...removed, location.id],
                          ),
                        ),
                      removed.includes(location.id),
                    )}
                  </td>
                </tr>
              ))}
              {additions
                .filter(
                  (addition) =>
                    !applying || !backups.some((location) => libraryFolder(location) === addition),
                )
                .map((addition) => (
                  <tr key={addition}>
                    <td>
                      <span className="library-folder-path">{addition}</span>
                    </td>
                    <td>
                      <div className="library-folder-status-pills">
                        <IconBadge label={applying ? "Saved, not yet active" : "Pending addition"}>
                          <Icon name={applying ? "clock" : "plus"} />
                        </IconBadge>
                      </div>
                    </td>
                    <td>
                      {removeButton(
                        addition,
                        () =>
                          void command.run(() =>
                            check(
                              primaryPath,
                              additions.filter((item) => item !== addition),
                              removed,
                            ),
                          ),
                      )}
                    </td>
                  </tr>
                ))}
            </CompactTable>
          ) : (
            <p className="subcard-note">
              No backup folders. Add a backup to include it in library scans.
            </p>
          )}
          {legacyChange?.backup && (
            <LibraryFolderChange
              key={legacyChange.id}
              hasPrimary
              disabled={disabled || readOnly}
              onChanged={onChanged}
              open={false}
              backup
              control={control}
            />
          )}
        </Subcard>
      </div>
      {dirty && preview && (
        <>
          {preview.scan_only_paths.length > 0 && (
            <p>Network folders are scan only. Domus does not write files there.</p>
          )}
          {preview.confirmations.length > 0 && (
            <div className="library-folder-confirmation">
              <p>Confirm only these folder relationships. Domus cannot prove their separation.</p>
              <ul>
                {preview.confirmations.map((pair) => (
                  <li key={`${pair.left.root_id}:${pair.right.root_id}`}>
                    <span className="library-folder-path">{pair.left.path}</span>
                    {" and "}
                    <span className="library-folder-path">{pair.right.path}</span>
                    <p className="muted">{pair.reason}</p>
                  </li>
                ))}
              </ul>
              <Check checked={confirmed} onChange={setConfirmed} disabled={busy}>
                I confirm that each listed pair is separate and does not expose the same files.
              </Check>
            </div>
          )}
        </>
      )}
      {dirty && !preview && !applying && !uncertain && !command.busy && (
        <p role="status">Select Edit primary folder and Update to validate these changes again.</p>
      )}
      <SettingsSaveButton
        type="button"
        description={
          dirty && preview && !applying && !uncertain
            ? "Save waits for unfinished work, then restarts the API and worker together."
            : undefined
        }
        disabled={
          busy ||
          !available ||
          !dirty ||
          !preview ||
          Boolean(preview.confirmations.length && !confirmed)
        }
        busy={command.busy}
        onClick={() => void command.run(save)}
      >
        Save
      </SettingsSaveButton>
      {uncertain && (
        <div role="status">
          <p>Save is not confirmed. Check the saved change or retry the same Save.</p>
          <Button
            variant="secondary"
            disabled={disabled || readOnly || command.busy}
            onClick={() =>
              void command.run(async () => {
                const result = await request<BackupLibrariesChange | null>(
                  "/api/library/backups/changes",
                );
                if (!result || result.request_id !== saveId.current)
                  throw new Error("No matching saved change was found. Retry the same Save.");
                setChangeId(result.id);
                setUncertain(false);
                status.refresh();
              })
            }
          >
            Check saved change
          </Button>
          <Button
            variant="secondary"
            disabled={disabled || readOnly || command.busy}
            onClick={() => void command.run(save)}
          >
            Retry Save
          </Button>
        </div>
      )}
      {change && !change.historical && !(change.state === "active" && change.runtime_ready) && (
        <div role="status" className="primary-library-result">
          <strong>
            {change.state === "failed"
              ? change.last_error === "Cancelled before activation."
                ? "Folder changes cancelled"
                : "Folder changes failed"
              : change.state === "active"
                ? "Activation not confirmed"
                : change.state === "approved"
                  ? "Folder changes saved, waiting"
                  : "Applying folder changes"}
          </strong>
          {change.waiting_reason && <p>{change.waiting_reason}</p>}
          {change.last_error === "Cancelled before activation." ? (
            <p>{change.last_error}</p>
          ) : (
            <SavedError message={change.last_error} />
          )}
          {change.state === "approved" && (
            <Button
              variant="secondary"
              disabled={disabled || readOnly || command.busy}
              onClick={() =>
                void command.run(async () => {
                  await request(`/api/library/primary/changes/${change.id}/cancel`, { body: {} });
                  control.refresh();
                  status.refresh();
                })
              }
            >
              Cancel saved change
            </Button>
          )}
        </div>
      )}
      {Boolean(status.error) && (
        <p role="status">
          Folder and scan status are not confirmed. The saved change will be checked again.
        </p>
      )}
      {dialog && (
        <FolderDialog
          primary={dialog === "primary"}
          initialPath={
            dialog === "primary" ? (primaryPath ?? (primary ? libraryFolder(primary) : "")) : ""
          }
          disabled={busy || !available}
          onClose={() => setDialog(undefined)}
          onSubmit={(path) =>
            dialog === "primary"
              ? check(
                  path === (primary ? libraryFolder(primary) : undefined) ? undefined : path,
                  additions,
                  removed,
                )
              : check(primaryPath, [...additions, path], removed)
          }
        />
      )}
    </>
  );
}
