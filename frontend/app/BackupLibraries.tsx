import { useEffect, useRef, useState } from "react";
import type { Location } from "../src/generated/Location";
import type { BackendConfigurationState } from "../src/generated/BackendConfigurationState";
import type { BackupLibrariesDraft } from "../src/generated/BackupLibrariesDraft";
import type { BackupLibrariesPreview } from "../src/generated/BackupLibrariesPreview";
import type { BackupLibrariesChange } from "../src/generated/BackupLibrariesChange";
import type { SaveBackupLibraries } from "../src/generated/SaveBackupLibraries";
import { ApiError, request } from "./api";
import { useCommand, useResource } from "./hooks";
import {
  Alert,
  Badge,
  Button,
  Check,
  CompactTable,
  SettingsRow,
  SettingsSaveButton,
} from "./components/ui";
import { Icon } from "./components/Media";
import { FolderPicker } from "./FolderPicker";
import { libraryFolder, indexStatus } from "./LibrarySetup";
import { LibraryFolderChange, type useLibraryFolderControl } from "./PrimaryLibrary";

export function BackupLibraries({
  locations,
  disabled,
  open,
  control,
  onChanged,
}: {
  locations: Location[];
  disabled: boolean;
  open: boolean;
  control: ReturnType<typeof useLibraryFolderControl>;
  onChanged: () => void;
}) {
  const configuration = useResource(
    (signal) => request<BackendConfigurationState>("/api/system/configuration", { signal }),
    "backup-configuration",
  );
  const latest = useResource(
    (signal) => request<BackupLibrariesChange | null>("/api/library/backups/changes", { signal }),
    "latest-backup-change",
  );
  const [removed, setRemoved] = useState<number[]>([]);
  const [additions, setAdditions] = useState<string[]>([]);
  const [path, setPath] = useState("");
  const [picking, setPicking] = useState(false);
  const [preview, setPreview] = useState<BackupLibrariesPreview>();
  const [confirmed, setConfirmed] = useState(false);
  const [changeId, setChangeId] = useState<number>();
  const [change, setChange] = useState<BackupLibrariesChange>();
  const [statusError, setStatusError] = useState<unknown>();
  const [uncertain, setUncertain] = useState(false);
  const command = useCommand();
  const saveId = useRef<string | undefined>(undefined);
  const changed = useRef(onChanged);
  changed.current = onChanged;
  const pending = control.data?.pending_backup_set ? control.data.pending_change_id : null;
  const watching = changeId ?? pending ?? undefined;
  const available = control.data?.available && !control.loading && !control.error;
  const busy =
    disabled ||
    command.busy ||
    uncertain ||
    watching !== undefined ||
    control.data?.pending_change_id != null;
  const dirty = removed.length > 0 || additions.length > 0;
  const baseline = locations.map((location) => location.id).join(":");
  const revision = configuration.data?.active_revision;
  const draft = (nextAdditions = additions, nextRemoved = removed): BackupLibrariesDraft => ({
    expected_revision: revision ?? "",
    backup_ids: locations
      .filter((location) => !nextRemoved.includes(location.id))
      .map((location) => location.id),
    additions: nextAdditions,
  });

  useEffect(() => {
    setPreview(undefined);
    setConfirmed(false);
  }, [baseline, revision]);

  useEffect(() => {
    if (
      !command.busy &&
      watching === undefined &&
      latest.data?.state === "failed" &&
      latest.data.id > (change?.id ?? 0)
    ) {
      setChange(latest.data);
    }
  }, [latest.data, command.busy, watching, change?.id]);

  useEffect(() => {
    if (watching === undefined) return;
    setChangeId(watching);
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const result = await request<BackupLibrariesChange>(
          `/api/library/backups/changes/${watching}`,
          { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(5000)]) },
        );
        if (abort.signal.aborted) return;
        setStatusError(undefined);
        setChange(result);
        if ((result.state === "active" && result.runtime_ready) || result.state === "failed") {
          setChangeId(undefined);
          setUncertain(false);
          saveId.current = undefined;
          setPreview(undefined);
          setConfirmed(false);
          if (result.state === "active") {
            setRemoved([]);
            setAdditions([]);
          }
          control.refresh();
          configuration.refresh();
          changed.current();
          return;
        }
      } catch (error) {
        if (abort.signal.aborted) return;
        setChange(undefined);
        setStatusError(error);
      }
      timer = setTimeout(() => void poll(), 1500);
    };
    void poll();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [watching, control.refresh, configuration.refresh]);

  async function check(nextAdditions: string[], nextRemoved: number[]) {
    saveId.current = undefined;
    setPreview(undefined);
    setConfirmed(false);
    const result = await request<BackupLibrariesPreview>("/api/library/backups/inspect", {
      body: draft(nextAdditions, nextRemoved),
    });
    setPreview(result);
  }

  if (
    control.data?.pending_change_id != null &&
    control.data.pending_backup &&
    !control.data.pending_backup_set
  ) {
    return (
      <LibraryFolderChange
        hasPrimary
        disabled={disabled}
        onChanged={onChanged}
        open={false}
        backup
        control={control}
      />
    );
  }

  return (
    <>
      <Alert error={command.error || configuration.error || control.error || latest.error} />
      {(control.loading || configuration.loading) && <p role="status">Reading backup controls…</p>}
      {!control.loading && control.data?.reason && <p role="status">{control.data.reason}</p>}
      {locations.length || additions.length ? (
        <CompactTable label="Backup folders" columns={["Folder and status", "Action"]}>
          {locations.map((location) => (
            <tr key={location.id}>
              <td>
                <span className="library-folder-path">{libraryFolder(location)}</span>
                <div>
                  {removed.includes(location.id) ? (
                    <Badge tone="warning">Pending removal</Badge>
                  ) : (
                    <>
                      <span>{indexStatus(location)}</span>
                      {location.scan_only && <Badge>Scan only</Badge>}
                    </>
                  )}
                </div>
              </td>
              <td>
                <Button
                  variant="secondary"
                  width="small"
                  disabled={busy || !available}
                  aria-label={`${removed.includes(location.id) ? "Undo removal of" : "Remove"} ${libraryFolder(location)}`}
                  onClick={() => {
                    const next = removed.includes(location.id)
                      ? removed.filter((id) => id !== location.id)
                      : [...removed, location.id];
                    setRemoved(next);
                    void command.run(() => check(additions, next));
                  }}
                >
                  {removed.includes(location.id) ? "Undo" : "Remove"}
                </Button>
              </td>
            </tr>
          ))}
          {additions.map((addition) => (
            <tr key={addition}>
              <td>
                <span className="library-folder-path">{addition}</span>
                <div>
                  <Badge>Pending addition</Badge>
                </div>
              </td>
              <td>
                <Button
                  variant="secondary"
                  width="small"
                  disabled={busy}
                  aria-label={`Remove ${addition}`}
                  onClick={() => {
                    const next = additions.filter((value) => value !== addition);
                    setAdditions(next);
                    void command.run(() => check(next, removed));
                  }}
                >
                  Remove
                </Button>
              </td>
            </tr>
          ))}
        </CompactTable>
      ) : (
        <p className="subcard-note">No backup libraries.</p>
      )}
      {open && (
        <form
          className="primary-library-form"
          aria-label="Add backup library"
          onSubmit={(event) => {
            event.preventDefault();
            if (busy || !available || !revision || !path.trim()) return;
            void command.run(async () => {
              const next = [...additions, path.trim()];
              await check(next, removed);
              setAdditions(next);
              setPath("");
            });
          }}
        >
          <SettingsRow
            label="Backup library folder"
            hint="Enter a path on the host or browse for a folder."
            wide
          >
            {(attributes) => (
              <div className="path-field">
                <input
                  {...attributes}
                  value={path}
                  required
                  maxLength={4096}
                  disabled={busy || !available}
                  onChange={(event) => setPath(event.target.value)}
                  placeholder="D:\Music or \\server\share\Music"
                />
                <Button
                  type="button"
                  variant="secondary"
                  width="small"
                  icon={<Icon name="folder" />}
                  disabled={busy || !available}
                  onClick={() => setPicking(true)}
                >
                  Browse…
                </Button>
                <Button
                  type="submit"
                  width="small"
                  icon={<Icon name="plus" />}
                  disabled={busy || !available || !path.trim() || !revision}
                  busy={command.busy}
                >
                  Add
                </Button>
              </div>
            )}
          </SettingsRow>
        </form>
      )}
      {dirty && !preview && !busy && (
        <Button
          variant="secondary"
          disabled={!available || !revision}
          onClick={() => void command.run(() => check(additions, removed))}
        >
          Check backup changes
        </Button>
      )}
      {dirty && preview && (
        <>
          {preview.scan_only_paths.length > 0 && (
            <p>Network backups are scan only. Domus does not write files there.</p>
          )}
          {preview.confirmation_paths.length > 0 && (
            <div className="primary-library-review">
              <p>
                Domus cannot verify every storage relationship. Confirm that these folders are
                separate and are not alternate paths to the same folder.
              </p>
              <ul>
                {preview.confirmation_paths.map((item) => (
                  <li key={item} className="library-folder-path">
                    {item}
                  </li>
                ))}
              </ul>
              <Check checked={confirmed} onChange={setConfirmed} disabled={busy}>
                I confirm that these folders are separate.
              </Check>
            </div>
          )}
          <p className="muted">
            Save waits for unfinished work, then restarts the API and worker together. Removal does
            not delete files.
          </p>
        </>
      )}
      <SettingsSaveButton
        type="button"
        disabled={
          busy ||
          !available ||
          !dirty ||
          !preview ||
          Boolean(preview.confirmation_paths.length && !confirmed)
        }
        busy={command.busy}
        onClick={() => {
          if (!preview) return;
          void command.run(async () => {
            setChange(undefined);
            setStatusError(undefined);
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
            } catch (error) {
              if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
                setPreview(undefined);
                setConfirmed(false);
              } else {
                setUncertain(true);
                control.refresh();
              }
              throw error;
            }
          });
        }}
      >
        Save
      </SettingsSaveButton>
      {uncertain && watching === undefined && (
        <div role="status">
          <p>Save is not confirmed. Check the saved change before submitting again.</p>
          <Button
            variant="secondary"
            disabled={command.busy}
            onClick={() =>
              void command.run(async () => {
                const result = await request<BackupLibrariesChange | null>(
                  "/api/library/backups/changes",
                );
                if (result && result.request_id === saveId.current) {
                  setChangeId(result.id);
                  setUncertain(false);
                } else {
                  setStatusError(
                    new Error(
                      "No matching saved change was found. Retry Save with the same reviewed draft.",
                    ),
                  );
                }
              })
            }
          >
            Check saved change
          </Button>
          <Button variant="secondary" onClick={() => setUncertain(false)}>
            Retry Save
          </Button>
        </div>
      )}
      {change && (
        <div role="status" className="primary-library-result">
          <strong>
            {change.state === "failed"
              ? change.last_error === "Cancelled before activation."
                ? "Backup changes cancelled"
                : "Backup changes failed"
              : change.state === "active" && change.runtime_ready
                ? "Backup libraries updated"
                : change.state === "approved"
                  ? "Backup changes saved, waiting"
                  : "Applying backup changes"}
          </strong>
          {change.waiting_reason && <p>{change.waiting_reason}</p>}
          {change.last_error && <p className="warning">{change.last_error}</p>}
          {change.state === "approved" && (
            <Button
              variant="secondary"
              disabled={command.busy}
              onClick={() =>
                void command.run(async () => {
                  await request(`/api/library/primary/changes/${change.id}/cancel`, { body: {} });
                  control.refresh();
                })
              }
            >
              Cancel saved change
            </Button>
          )}
        </div>
      )}
      {Boolean(statusError) && (
        <>
          <Alert error={statusError} />
          <p role="status">Activation is not confirmed. The saved change will be checked again.</p>
        </>
      )}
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
    </>
  );
}
