import { useEffect, useState } from "react";
import type { Location } from "../src/generated/Location";
import type { LibraryScanPolicy } from "../src/generated/LibraryScanPolicy";
import type { SaveLibraryScanPolicy } from "../src/generated/SaveLibraryScanPolicy";
import type { LibraryComparison } from "../src/generated/LibraryComparison";
import type { LibraryCoverage } from "../src/generated/LibraryCoverage";
import type { WorkerStatus } from "../src/generated/WorkerStatus";
import type { WorkerRequest } from "../src/generated/WorkerRequest";
import { query, request } from "./api";
import { useCommand, useResource } from "./hooks";
import {
  Alert,
  EmptyState,
  HeaderCard,
  HeaderIconAction,
  HoverPanel,
  IconBadge,
  LoadingState,
  Notice,
  Pager,
  SavedError,
  SettingsRow,
  StatusBadge,
} from "./components/ui";
import { Icon } from "./components/Media";
import { libraryFolder, LibraryFolderList } from "./LibrarySetup";

const date = (seconds: number | null, missing: string) =>
  seconds === null ? missing : new Date(seconds * 1000).toLocaleString();

export function LibraryMaintenance({
  locations,
  readOnly,
  unavailable,
  reloading,
  worker,
  onChanged,
}: {
  locations: Location[];
  readOnly: boolean;
  /** The last settings reload failed, so commands wait without claiming a policy lock. */
  unavailable: boolean;
  reloading: boolean;
  worker: WorkerStatus | undefined;
  onChanged: () => void;
}) {
  const policy = useResource(
    (signal) => request<LibraryScanPolicy>("/api/library/scan-policy", { signal }),
    "library-scan-policy",
    15000,
  );
  const tasks = useResource(
    async (signal) => {
      if (!worker) return undefined;
      // A failed scan can sit behind a full page of newer or older downloads.
      const items: WorkerRequest[] = [];
      let page: WorkerRequest[];
      do {
        page = await request<WorkerRequest[]>(
          `/api/worker/requests?unfinished_only=true&after=${items.at(-1)?.id ?? 0}&limit=200`,
          { signal },
        );
        items.push(...page);
      } while (page.length === 200);
      return items;
    },
    `library-scan-tasks:${Boolean(worker)}`,
    5000,
  );
  const command = useCommand();
  const [submitted, setSubmitted] = useState(false);
  // Only a reload that the user asked for spins the button, not the polls during a scan.
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => {
    if (!reloading) setRefreshing(false);
  }, [reloading]);
  const primary = locations.find((location) => location.kind === "main");
  // Each library keeps its own result so one failure does not hide the others.
  const coverage = useResource(
    (signal) =>
      Promise.all(
        locations.map(({ id }) =>
          request<LibraryCoverage>(`/api/locations/${id}/library/coverage`, { signal }).then(
            (data) => ({ id, data, error: undefined }),
            (error: unknown) => ({ id, data: undefined, error }),
          ),
        ),
      ),
    locations.map((item) => `${item.id}:${item.coverage}:${item.observed_at}`).join("|"),
  );
  const blocked = readOnly || unavailable || command.busy || !primary;
  const scanning = locations.some(
    (location) =>
      location.coverage === "scanning" ||
      ["pending", "queued", "running", "waiting", "interrupted"].includes(
        location.automatic_scan?.state ?? "",
      ),
  );
  useEffect(() => {
    if (!scanning) return;
    const timer = setInterval(onChanged, 2000);
    return () => clearInterval(timer);
  }, [scanning, onChanged]);
  const stopped = worker && (!worker.online || worker.stopping);
  const scanProblem =
    !tasks.error &&
    tasks.data?.some(
      (item) =>
        ["scan_library", "scan", "refresh_folder"].includes(item.operation.operation) &&
        ["waiting", "failed"].includes(item.state),
    );
  return (
    <>
      <header className="page-heading">
        <div>
          <h1>Library scans</h1>
          <p>Keep your music list up to date. A scan never changes your files.</p>
        </div>
        <a href="#/settings?section=music_roots">Manage library folders</a>
      </header>
      {(stopped || scanProblem) && (
        <Notice
          title={stopped ? "Scans are waiting" : "A scan needs your attention"}
          message={
            stopped
              ? "The background worker is not running."
              : "Open the download queue to retry or dismiss it."
          }
          record={false}
        >
          <a href="#/queue">Open download queue</a>
        </Notice>
      )}
      <Alert error={tasks.error} />
      <div className="library-scans-grid">
        <HeaderCard
          title="Scan your library"
          region
          actions={
            <>
              <HeaderIconAction
                label="Scan primary library and check backups"
                busy={command.busy}
                disabled={blocked}
                onClick={() =>
                  void command.run(async () => {
                    setSubmitted(false);
                    await request<Location>("/api/library/scan", { body: {} });
                    setSubmitted(true);
                    policy.refresh();
                    tasks.refresh();
                    onChanged();
                  })
                }
              >
                <Icon name="scan" />
              </HeaderIconAction>
              <HeaderIconAction
                label="Refresh scan status"
                busy={
                  (refreshing && reloading) || policy.loading || coverage.loading || tasks.loading
                }
                disabled={command.busy}
                onClick={() => {
                  setRefreshing(true);
                  onChanged();
                  policy.refresh();
                  coverage.refresh();
                  tasks.refresh();
                }}
              >
                <Icon name="refresh" />
              </HeaderIconAction>
            </>
          }
        >
          {submitted && <p role="status">Library scan requested.</p>}
          <Alert error={command.error} />
          {readOnly && (
            <StatusBadge status="attention">Scans locked by operator policy</StatusBadge>
          )}
          <LibraryFolderList
            locations={locations}
            details={({ id }) => {
              const result = coverage.data?.find((item) => item.id === id);
              if (!result) return <LoadingState label="Reading saved scan details…" />;
              return result.data ? (
                <ScanEvidence coverage={result.data} />
              ) : (
                <Alert error={result.error} />
              );
            }}
          />
          {!primary && (
            <EmptyState
              title="No primary library"
              action={<a href="#/settings?section=music_roots">Configure a primary library</a>}
            >
              Add your music folder before you scan.
            </EmptyState>
          )}
        </HeaderCard>
        <div className="library-scans-column">
          <ScanScheduleCard
            policy={policy.data}
            loading={policy.loading}
            error={policy.error}
            disabled={blocked || !worker}
            needsWorker={!worker}
            onChanged={policy.refresh}
          />
          <BackupCheck locations={locations} />
        </div>
      </div>
    </>
  );
}

function ScanEvidence({ coverage }: { coverage: LibraryCoverage }) {
  return (
    <>
      <SettingsRow label="Last scan">{date(coverage.observed_at, "Not yet")}</SettingsRow>
      <SettingsRow label="Files checked">{coverage.metadata_files}</SettingsRow>
      <SettingsRow label="Files with tag problems">{coverage.metadata_issues}</SettingsRow>
      <SettingsRow label="Files not yet read">{coverage.unobserved_files}</SettingsRow>
      <p className="muted">This is saved information. It does not prove that music is missing.</p>
      <SavedError message={coverage.last_error} />
    </>
  );
}

function ScanScheduleCard({
  policy,
  loading,
  error,
  disabled,
  needsWorker,
  onChanged,
}: {
  policy: LibraryScanPolicy | undefined;
  loading: boolean;
  error: unknown;
  disabled: boolean;
  needsWorker: boolean;
  onChanged: () => void;
}) {
  const saved = String(policy?.interval_minutes ?? "");
  const [interval, setInterval] = useState(saved);
  useEffect(() => setInterval(saved), [saved, policy?.version]);
  const command = useCommand();
  const locked = disabled || loading || Boolean(error) || command.busy;
  return (
    <HeaderCard
      title="Scan schedule"
      region
      actions={
        policy && (
          <HeaderIconAction
            label="Save scan schedule"
            busy={command.busy}
            disabled={locked || interval === saved}
            onClick={() =>
              void command.run(async () => {
                const body: SaveLibraryScanPolicy = {
                  expected_version: policy.version,
                  interval_minutes: interval === "" ? null : Number(interval),
                };
                await request<LibraryScanPolicy>("/api/library/scan-policy", {
                  method: "PUT",
                  body,
                });
                onChanged();
              })
            }
          >
            <Icon name="save" />
          </HeaderIconAction>
        )
      }
    >
      <Alert error={error} />
      <Alert error={command.error} />
      {loading && !policy && <LoadingState label="Loading the scan schedule…" />}
      {policy && (
        <>
          <SettingsRow label="Automatic scan frequency">
            {(control) => (
              <select
                {...control}
                value={interval}
                disabled={locked}
                onChange={(event) => setInterval(event.target.value)}
              >
                <option value="">Never</option>
                <option value="60">Every hour</option>
                <option value="1440">Every day</option>
                <option value="10080">Every week</option>
                {policy.interval_minutes !== null &&
                  ![60, 1440, 10080].includes(policy.interval_minutes) && (
                    <option value={policy.interval_minutes}>
                      Every {policy.interval_minutes} minutes
                    </option>
                  )}
              </select>
            )}
          </SettingsRow>
          <SettingsRow label="Next scan">{date(policy.next_due, "Not scheduled")}</SettingsRow>
          <SavedError message={policy.last_error} />
        </>
      )}
      {needsWorker && <p>Set up the background worker before you save a schedule.</p>}
    </HeaderCard>
  );
}

const differenceLabels: Record<string, string> = {
  missing_in_backup: "Missing from backup",
  only_in_backup: "Only in backup",
  file_size_differs: "File sizes differ",
  entry_type_differs: "File and folder types differ",
};

function BackupCheck({ locations }: { locations: Location[] }) {
  const backups = locations.filter((location) => location.kind === "backup");
  const hasPrimary = locations.some((location) => location.kind === "main");
  const [selected, setSelected] = useState<number>();
  const id = selected ?? backups[0]?.id;
  const [pages, setPages] = useState([""]);
  const after = pages.at(-1) ?? "";
  const comparison = useResource(
    (signal) =>
      id !== undefined && hasPrimary
        ? request<LibraryComparison>(
            `/api/locations/${id}/library/comparison?${query({ after, limit: 50 })}`,
            { signal },
          )
        : Promise.resolve(undefined),
    `${id}:${hasPrimary}:${after}`,
  );
  const data = comparison.error ? undefined : comparison.data;
  const complete = data?.primary.coverage === "complete" && data.backup.coverage === "complete";
  // An empty later page says nothing about the pages before it.
  const same = complete && pages.length === 1 && data.differences.length === 0;
  const result = same ? "Backup matches" : complete ? "Differences found" : "Not ready to compare";
  return (
    <HeaderCard
      title="Backup check"
      region
      actions={
        id !== undefined && (
          <HeaderIconAction
            label="Refresh backup comparison"
            busy={comparison.loading}
            onClick={comparison.refresh}
          >
            <Icon name="refresh" />
          </HeaderIconAction>
        )
      }
    >
      {id === undefined ? (
        <EmptyState title="No backup folders">
          Your primary library can still be scanned.
        </EmptyState>
      ) : (
        <>
          {backups.length > 1 && (
            <SettingsRow label="Backup library">
              {(control) => (
                <select
                  {...control}
                  value={id}
                  onChange={(event) => {
                    setSelected(Number(event.target.value));
                    setPages([""]);
                  }}
                >
                  {backups.map((location) => (
                    <option value={location.id} key={location.id}>
                      {libraryFolder(location)}
                    </option>
                  ))}
                </select>
              )}
            </SettingsRow>
          )}
          <Alert error={comparison.error} />
          {comparison.loading && !data && <LoadingState label="Checking your backup…" />}
          {data && (
            <>
              <div className="backup-result">
                <IconBadge label={result} tone={same ? "success" : "warning"}>
                  <Icon name={same ? "check" : "warning"} />
                </IconBadge>
                <div>
                  <div className="backup-result-status">
                    <HoverPanel label="Backup details" trigger={result}>
                      <SettingsRow label="Primary scanned">
                        {date(data.primary.observed_at, "Not yet")}
                      </SettingsRow>
                      <SettingsRow label="Backup scanned">
                        {date(data.backup.observed_at, "Not yet")}
                      </SettingsRow>
                    </HoverPanel>
                  </div>
                  <p>
                    {same
                      ? "No path, type or size differences on this page. File contents have not been compared."
                      : complete
                        ? "Your backup is different from your primary library."
                        : "Scan both libraries fully first. Then Domus can compare them."}
                  </p>
                </div>
              </div>
              {complete && (
                <>
                  <ul className="difference-list">
                    {data.differences.map((item) => (
                      <li key={item.path}>
                        <strong>{differenceLabels[item.difference] ?? item.difference}</strong>
                        <span>{item.path}</span>
                      </li>
                    ))}
                  </ul>
                  {(pages.length > 1 || data.differences.length === 50) && (
                    <Pager
                      previous={pages.length > 1 ? () => setPages(pages.slice(0, -1)) : undefined}
                      next={
                        data.differences.length === 50
                          ? () => setPages([...pages, data.differences.at(-1)?.path ?? after])
                          : undefined
                      }
                    />
                  )}
                </>
              )}
            </>
          )}
        </>
      )}
    </HeaderCard>
  );
}
