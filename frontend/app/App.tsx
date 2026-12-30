import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { SessionIdentity } from "../src/generated/SessionIdentity";
import type { Location } from "../src/generated/Location";
import type { SettingsVersion } from "../src/generated/SettingsVersion";
import type { SystemSettingsPolicy } from "../src/generated/SystemSettingsPolicy";
import type { JobSummary } from "../src/generated/JobSummary";
import type { StoredQuestion } from "../src/generated/StoredQuestion";
import type { LibrarySetup } from "../src/generated/LibrarySetup";
import type { LibraryFolderUpdate } from "../src/generated/LibraryFolderUpdate";
import { ApiError, request, type LocalStatus } from "./api";
import { clearNotices, markNoticesRead, useErrorNotice, useNotices } from "./notices";
import { StartupGate } from "./Startup";
import { WorkerRequests } from "./WorkerRequests";
import { useCommand, useResource } from "./hooks";
import { activeStates } from "./state";
import {
  Alert,
  Badge,
  Button,
  Card,
  Check,
  CompactTable,
  Cover,
  DialogFooter,
  DialogHeader,
  Empty,
  EmptyState,
  HeaderCard,
  IconBadge,
  HeaderIconAction,
  InsetSubcard,
  LoadingState,
  Notice,
  Pager,
  ProviderWaiting,
  SavedError,
  SettingsRow,
  SettingsSaveButton,
  StatTile,
  StartupState,
  StatusBadge,
  Subcard,
  Switch,
  TextField,
} from "./components/ui";
import { Album, Artist, ArtistPhotoManager, Settings, artistPhotoChangeMatches } from "./Catalog";
import { RequestPage } from "./Request";
import { Library } from "./Library";
import { AlbumCard, ArtistCard, Shelf } from "./LibraryCards";
import { needsLibrarySetup } from "./LibrarySetup";
import { LibraryMaintenance } from "./LibraryMaintenance";
import { DiagnosticsPage } from "./BackendConfiguration";
import { Inbox } from "./Inbox";
import { Search } from "./Search";
import {
  MusicSearchScope,
  musicQueryFromRoute,
  musicSearchLink,
  parseMusicQuery,
  type MusicQuery,
} from "./MusicSearchScope";
import { DownloadHome, FindMusicHero } from "./DownloadHome";
import { Recovery, recoveryJobFilter } from "./Recovery";
import { AlbumSelection, AlbumSelectionProvider, useAlbumSelection } from "./AlbumSelection";
import {
  DrawnCover,
  HomeQueue,
  Icon,
  JobStatus,
  QueueCard,
  QueuePage,
  groupJobs,
} from "./components/Media";
import {
  ApplicationSidebar,
  BottomBar,
  useNarrow,
  useSidebarCollapsed,
} from "./components/ApplicationSidebar";

function isSettingsRoute(route: string) {
  return route === "/settings" || route.startsWith("/settings?");
}

function useRoute() {
  const [route, setRoute] = useState(() => {
    let current = window.location.hash.slice(1) || "/";
    if (current === "/setup" || current.startsWith("/setup?")) {
      window.history.replaceState(null, "", "#/settings");
      current = "/settings";
    }
    const page = isSettingsRoute(current) ? "/" : current;
    return { current, page, pageKey: 0 };
  });
  useEffect(() => {
    function change() {
      let current = window.location.hash.slice(1) || "/";
      if (current === "/setup" || current.startsWith("/setup?")) {
        window.history.replaceState(null, "", "#/settings");
        current = "/settings";
      }
      setRoute((previous) =>
        isSettingsRoute(current) || current === previous.page
          ? { ...previous, current }
          : { current, page: current, pageKey: previous.pageKey + 1 },
      );
    }
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [route.pageKey]);
  const replacePage = useCallback((expected: string, next: string) => {
    if (window.location.hash !== `#${expected}`) return;
    window.history.replaceState(window.history.state, "", `#${next}`);
    // Keep the mounted page and its input state when Explore saves its query.
    setRoute((previous) => ({ ...previous, current: next, page: next }));
  }, []);
  return { ...route, replacePage };
}

function SettingsDialog({
  children,
  onDismiss,
  dismissLocked = false,
}: {
  children: ReactNode;
  onDismiss: () => void;
  dismissLocked?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="settings-dialog"
      aria-labelledby="system-settings-title"
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        if (dismissLocked) return;
        onDismiss();
      }}
    >
      {children}
    </dialog>
  );
}

function RecentErrors() {
  const notices = useNotices();
  if (!notices.length) return null;
  return (
    <Card title="Recent errors">
      {notices.map((notice) => (
        <Notice
          key={notice.id}
          tone={notice.tone}
          title={notice.title}
          message={notice.message}
          record={false}
        >
          <time dateTime={new Date(notice.time).toISOString()}>
            {new Date(notice.time).toLocaleTimeString()}
          </time>
        </Notice>
      ))}
      <Button variant="secondary" onClick={clearNotices}>
        Clear errors
      </Button>
    </Card>
  );
}

function LibraryFolderNotifications() {
  const [pages, setPages] = useState([0]);
  const after = pages.at(-1) ?? 0;
  const updates = useResource(
    (signal) =>
      request<LibraryFolderUpdate[]>(`/api/library/backups/notifications?after=${after}&limit=20`, {
        signal,
      }),
    `library-folder-notifications:${after}`,
    15000,
  );
  const visible = updates.error ? undefined : updates.data;
  return (
    <Card title="Library folder updates">
      {/* Already visible in this drawer, so "Recent errors" must not repeat it. */}
      <Alert error={updates.error} record={false} />
      {updates.loading && !visible && <p role="status">Loading updates…</p>}
      {visible?.map((update) => (
        <div className="list-row" key={update.id}>
          <div>
            <strong>Library folders updated</strong>
            <p>
              <time dateTime={new Date(update.completed_at * 1000).toISOString()}>
                {new Date(update.completed_at * 1000).toLocaleString()}
              </time>
            </p>
          </div>
        </div>
      ))}
      {!updates.loading && !updates.error && !visible?.length && <Empty>No folder updates.</Empty>}
      <Pager
        busy={updates.loading}
        previous={pages.length > 1 ? () => setPages(pages.slice(0, -1)) : undefined}
        next={
          visible?.length === 20
            ? () => setPages([...pages, visible[visible.length - 1]!.id])
            : undefined
        }
      />
    </Card>
  );
}

const exampleAlbum = {
  id: 1,
  artist_id: 1,
  artist: "Example artist",
  title: "Example album",
  folder: "",
  file_count: 12,
  cover: null,
};
const exampleArtist = { id: 1, name: "Example artist", file_count: 12 };
const cardSizes = [
  ["small", "Small"],
  ["medium", "Medium"],
  ["large", "Large"],
] as const;
const albumLooks = [
  ["sleeve", "Sleeve"],
  ["poster", "Poster"],
  ["stack", "Stack"],
] as const;
const artistLooks = [
  ["portrait", "Portrait"],
  ["banner", "Banner"],
  ["chip", "Chip"],
] as const;
const shelfLooks = [
  ["open", "violet", "Open shelf"],
  ["ledge", "violet", "Ledge shelf"],
  ["spotlight", "coral", "Spotlight shelf"],
] as const;

function ComponentLibrary() {
  const [checked, setChecked] = useState(false);
  const [lossless, setLossless] = useState(true);
  const [sidebarCollapsed, toggleSidebar] = useSidebarCollapsed();
  const [accountOpen, setAccountOpen] = useState(false);
  return (
    <>
      <header className="page-heading">
        <h1>Component library</h1>
        <p>Shared production components. This page makes no service commands.</p>
      </header>
      <Card title="Application sidebar">
        <p>
          Shared navigation with Music, TV shows and Movies groups. Open one group at a time, or
          collapse the sidebar to icons.
        </p>
        <div className="application-sidebar-example">
          <ApplicationSidebar
            route="/components"
            settingsOpen={false}
            accountOpen={accountOpen}
            onAccountToggle={() => setAccountOpen((open) => !open)}
            collapsed={sidebarCollapsed}
            onToggleCollapse={toggleSidebar}
          />
        </div>
      </Card>
      <Card title="Actions and input states">
        <div className="actions">
          <Button>Primary action</Button>
          <Button variant="secondary">Secondary action</Button>
          <Button variant="destructive">Safe cancel</Button>
          <Button disabled>Unavailable action</Button>
        </div>
        {(["small", "medium", "large"] as const).map((width) => (
          <div className="actions" key={width}>
            <Button width={width}>
              {width === "small" ? "Small" : width === "medium" ? "Medium" : "Large"}
            </Button>
            <Button width={width} icon={<Icon name="refresh" />} variant="secondary">
              Refresh
            </Button>
          </div>
        ))}
        <Button width="medium" icon={<Icon name="refresh" />} variant="secondary" busy>
          Refresh
        </Button>
        <Check checked={checked} onChange={setChecked}>
          Keyboard-accessible explicit acknowledgement
        </Check>
        <div className="settings-save-footer">
          <Button variant="secondary" width="medium" icon={<Icon name="close" />} disabled>
            Close
          </Button>
          <SettingsSaveButton disabled>Save</SettingsSaveButton>
        </div>
      </Card>
      <Card title="Folder dialog layout">
        <DialogHeader
          titleId="example-folder-title"
          title="Add backup folder"
          descriptionId="example-folder-instruction"
        >
          Enter a folder path on the application host, or browse to select one.
        </DialogHeader>
        <SettingsRow label="Example location" wide>
          {(attributes) => (
            <div className="path-field">
              <TextField
                {...attributes}
                readOnly
                value="D:\Example library"
                note="Enter a folder path on the application host."
              />
              <Button variant="secondary" width="small" disabled>
                Browse…
              </Button>
            </div>
          )}
        </SettingsRow>
        <DialogFooter>
          <Button variant="secondary" width="medium" icon={<Icon name="close" />} disabled>
            Cancel
          </Button>
          <Button width="medium" icon={<Icon name="plus" />} disabled>
            Add
          </Button>
        </DialogFooter>
      </Card>
      <Card title="Status and empty states">
        <div className="actions">
          <Badge>Pending review</Badge>
          <IconBadge label="Scan needs attention" tone="warning">
            <Icon name="warning" />
          </IconBadge>
          <IconBadge label="Scan only">
            <Icon name="eye" />
          </IconBadge>
          {(["ready", "scanning", "pending", "attention", "failed"] as const).map((status) => (
            <StatusBadge key={status} status={status} />
          ))}
        </div>
        <Alert error={new Error("Example failure message")} record={false} />
        <Alert error={new ApiError(409, "Example conflict message")} record={false} />
        <Notice tone="info" title="Note" message="Example information message" record={false} />
        <EmptyState title="Nothing here yet" action={<Button variant="secondary">Add one</Button>}>
          Say what is missing and what to do next.
        </EmptyState>
        <LoadingState label="Loading example" />
      </Card>
      <Card title="Backend startup states">
        <StartupState onRetry={() => {}} />
        <StartupState
          error={new Error("Check the service, then retry.")}
          onRetry={() => {}}
          record={false}
        />
        <StartupState
          error={new ApiError(401, "authentication required")}
          onRetry={() => {}}
          record={false}
        />
      </Card>
      <Card title="Settings rows and stat tiles">
        <SettingsRow label="Primary library" hint="Where new albums are published.">
          <Button variant="secondary">Change</Button>
        </SettingsRow>
        <SettingsRow label="Artwork size" hint="The maximum size for saved artwork.">
          {(control) => (
            <select {...control} defaultValue="400">
              <option value="400">400 × 400 px</option>
              <option value="800">800 × 800 px</option>
            </select>
          )}
        </SettingsRow>
        <SettingsRow label="Accept lossless audio">
          {(control) => <Switch {...control} checked={lossless} onChange={setLossless} />}
        </SettingsRow>
        <SettingsRow label="Album folder template" hint="The pattern for new folder names." wide>
          {(control) => <input {...control} defaultValue="{album_artist}\{album}" />}
        </SettingsRow>
        <div className="actions">
          <StatTile label="Albums" value="1,284" />
          <StatTile label="Tracks" value="14,902" />
        </div>
      </Card>
      <HeaderCard title="Album cards">
        <p>Sleeve is the Library default. Each look has three sizes.</p>
        <div className="subcard-stack">
          {albumLooks.map(([look, name], index) => (
            <InsetSubcard key={look} title={name}>
              <div className="look-sizes">
                {cardSizes.map(([size, label]) => (
                  <figure key={size}>
                    <AlbumCard
                      location={0}
                      album={{ ...exampleAlbum, id: index + 1 }}
                      look={look}
                      size={size}
                      art={<DrawnCover variant="planet" />}
                    />
                    <figcaption>{label}</figcaption>
                  </figure>
                ))}
              </div>
            </InsetSubcard>
          ))}
        </div>
      </HeaderCard>
      <HeaderCard title="Artist cards">
        <p>Portrait is the Library default. Each look has three sizes.</p>
        <div className="subcard-stack">
          {artistLooks.map(([look, name], index) => (
            <InsetSubcard key={look} title={name}>
              <div className="look-sizes">
                {cardSizes.map(([size, label]) => (
                  <figure key={size}>
                    <ArtistCard
                      location={0}
                      artist={{ ...exampleArtist, id: index + 1 }}
                      look={look}
                      size={size}
                    />
                    <figcaption>{label}</figcaption>
                  </figure>
                ))}
              </div>
            </InsetSubcard>
          ))}
        </div>
      </HeaderCard>
      {shelfLooks.map(([look, tone, title]) => (
        <Shelf key={look} title={title} icon="music" tone={tone} look={look}>
          {(["planet", "green", "blue"] as const).map((variant, index) => (
            <AlbumCard
              key={variant}
              location={0}
              album={{ ...exampleAlbum, id: index + 1 }}
              art={<DrawnCover variant={variant} />}
            />
          ))}
          {/* The ledge lines up with sleeve covers only. */}
          {look !== "ledge" && <ArtistCard location={0} artist={exampleArtist} />}
        </Shelf>
      ))}
      <Card title="Artwork unavailable">
        <div className="component-cover">
          <Cover title="Component example" />
        </div>
        <p>Missing artwork stays explicit. It never becomes a fabricated album cover.</p>
      </Card>
      <HeaderCard
        title="Header card"
        actions={
          <HeaderIconAction href="#/library-scans" label="Open Library scans">
            <Icon name="scan" />
          </HeaderIconAction>
        }
      >
        <p>A compact titled card with an optional body.</p>
      </HeaderCard>
      <HeaderCard title="Header-only card" actions={<Badge>No body</Badge>} />
      <HeaderCard title="Subcards and compact lists">
        <div className="subcard-stack">
          <InsetSubcard title="Inset subcard">
            <p>A titled container without header actions.</p>
          </InsetSubcard>
          <InsetSubcard title="Inset form group" as="fieldset">
            <SettingsRow label="Accept lossless audio">
              {(control) => <Switch {...control} checked={lossless} onChange={setLossless} />}
            </SettingsRow>
          </InsetSubcard>
          <Subcard
            title="Backup libraries"
            actions={
              <div className="subcard-actions">
                <HeaderIconAction label="Add example" onClick={() => {}}>
                  <Icon name="plus" />
                </HeaderIconAction>
                <HeaderIconAction label="Edit example" onClick={() => {}}>
                  <Icon name="edit" />
                </HeaderIconAction>
                <HeaderIconAction label="Refresh example" onClick={() => {}}>
                  <Icon name="refresh" />
                </HeaderIconAction>
              </div>
            }
          >
            <CompactTable label="Backup folders" columns={["Folder", "Status"]}>
              <tr>
                <td>Archive</td>
                <td>
                  <StatusBadge status="complete">Scanned</StatusBadge>
                </td>
              </tr>
              <tr>
                <td>Off-site copy</td>
                <td>
                  <StatusBadge status="pending">Not scanned</StatusBadge>
                </td>
              </tr>
            </CompactTable>
          </Subcard>
          <Subcard title="Empty list">
            <p className="subcard-note">No backup libraries.</p>
          </Subcard>
          <Subcard
            title="Text action"
            actions={
              <Button width="medium" variant="secondary" icon={<Icon name="plus" />}>
                Add backup
              </Button>
            }
          >
            <p className="subcard-note">A compact text action.</p>
          </Subcard>
        </div>
      </HeaderCard>
      <Card title="Shared queue status pills">
        <div className="actions">
          {[
            "queued",
            "searching",
            "downloading",
            "validating",
            "normalizing",
            "publishing",
            "awaiting_input",
            "backup_pending",
            "complete",
            "failed",
          ].map((state) => (
            <JobStatus
              key={state}
              job={{
                id: 0,
                plan_version: 1,
                created_at: 0,
                album: null,
                album_artist: null,
                approved_at: 1,
                artwork_candidate_id: null,
                state,
              }}
            />
          ))}
        </div>
        <p>
          The same fixed-width pills appear in the queue, requests and notifications. Animation
          respects reduced motion.
        </p>
      </Card>
      <FindMusicHero onSearch={() => {}} />
      <HomeQueue jobs={[]} onChanged={() => {}} disabled />
    </>
  );
}

export function App() {
  return (
    <StartupGate>
      {(identity) => (
        <AlbumSelectionProvider>
          <ConnectedApp identity={identity} />
        </AlbumSelectionProvider>
      )}
    </StartupGate>
  );
}

function ConnectedApp({ identity }: { identity: SessionIdentity }) {
  const selection = useAlbumSelection();
  const { current, page: route, pageKey, replacePage } = useRoute();
  const [artistPhotoRevision, setArtistPhotoRevision] = useState(0);
  const setup = useResource(async (signal) => {
    const [locations, settings, settingsPolicy, librarySetup] = await Promise.all([
      request<Location[]>("/api/locations?limit=100", { signal }),
      request<SettingsVersion | null>("/api/settings", { signal }),
      request<SystemSettingsPolicy>("/api/system/settings-policy", { signal }),
      request<LibrarySetup>("/api/library/setup", { signal }),
    ]);
    return { locations, settings, settingsPolicy, librarySetup };
  }, "setup");
  const setupIncomplete = Boolean(setup.data && needsLibrarySetup(setup.data.librarySetup));
  const settingsOpen = isSettingsRoute(current) || setupIncomplete;
  const dismissSettings = () => {
    if (setupIncomplete) return;
    window.location.replace(`#${route}`);
  };
  const setupChecked = useRef(false);
  useEffect(() => {
    if (setupChecked.current || setup.loading || setup.error || !setup.data) return;
    setupChecked.current = true;
    const status = setup.data.librarySetup;
    if (needsLibrarySetup(status)) {
      window.location.replace("#/settings");
    }
  }, [setup.data, setup.loading, setup.error]);
  const [poll, setPoll] = useState(false);
  const local = useResource(
    (signal) => request<LocalStatus>("/api/local/status", { signal }),
    "local",
    poll ? 2000 : 15000,
  );
  const [jobPages, setJobPages] = useState([0]);
  const [decisionPages, setDecisionPages] = useState([0]);
  const decisionAfter = decisionPages.at(-1) ?? 0;
  const decisions = useResource(
    (signal) => request<StoredQuestion[]>(`/api/inbox?after=${decisionAfter}&limit=50`, { signal }),
    String(decisionAfter),
    15000,
  );
  const after = jobPages.at(-1) ?? 0;
  const jobs = useResource(
    (signal) => request<JobSummary[]>(`/api/queue?after=${after}&limit=50`, { signal }),
    String(after),
    poll ? 2000 : 15000,
  );
  useEffect(() => {
    setPoll(
      Boolean(
        local.data?.busy ||
        local.data?.worker?.unfinished ||
        jobs.data?.some((job) => activeStates.has(job.state)),
      ),
    );
  }, [local.data, jobs.data]);
  const [searchDraft, setSearchDraft] = useState<MusicQuery>(
    () => musicQueryFromRoute(route) ?? { scope: "artist", term: "" },
  );
  const { term, scope } = searchDraft;
  useEffect(() => {
    function syncSearch() {
      const search = musicQueryFromRoute(window.location.hash.slice(1));
      if (search) setSearchDraft(search);
    }
    window.addEventListener("hashchange", syncSearch);
    return () => window.removeEventListener("hashchange", syncSearch);
  }, []);
  const [recent, setRecent] = useState<MusicQuery[]>([]);
  const [problemsOpen, setProblemsOpen] = useState(false);
  const [utility, setUtility] = useState<"account" | null>(null);
  const [sidebarCollapsed, toggleSidebar] = useSidebarCollapsed();
  const narrow = useNarrow();
  useEffect(() => {
    function close(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setProblemsOpen(false);
        setUtility(null);
      }
    }
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, []);
  const problems = groupJobs(jobs.data ?? []).attention;
  const problemCount = problems.length + (local.data?.last_error ? 1 : 0);
  useErrorNotice("warning", "Worker problem", local.data?.last_error);
  const notices = useNotices();
  const unread = notices.filter((notice) => notice.unread).length;
  useEffect(() => {
    if (problemsOpen && unread) markNoticesRead();
  }, [problemsOpen, unread]);
  const locationCommand = useCommand();
  const [moreLocations, setMoreLocations] = useState<{
    base: Location[] | undefined;
    rows: Location[];
    complete: boolean;
  }>({ base: undefined, rows: [], complete: false });
  const extraLocations = moreLocations.base === setup.data?.locations ? moreLocations.rows : [];
  const locations = [...(setup.data?.locations ?? []), ...extraLocations];
  const locationsComplete =
    (setup.data?.locations.length ?? 0) < 100 ||
    (moreLocations.base === setup.data?.locations && moreLocations.complete);
  const parts = route.split("/");
  const section = (parts[1] ?? "").split("?")[0] ?? "";
  const sectionTitle =
    section === "inbox"
      ? "Decisions"
      : section === "library-scans"
        ? "Library scans"
        : section === "artist-photos"
          ? "Artist photos"
          : section
            ? section.charAt(0).toUpperCase() + section.slice(1)
            : "Home";
  const routeId = parts[2] ? decodeURIComponent(parts[2]) : "";
  const routeVersion = Number(parts[3]);
  function changed() {
    jobs.refresh();
    local.refresh();
    decisions.refresh();
  }
  function onCreated(job: number, version: number) {
    changed();
    window.location.hash = `/request/${job}/${version}`;
  }
  function runSearch(search: MusicQuery) {
    if (!search.term) return;
    setSearchDraft(search);
    if (search.scope !== "library")
      setRecent((current) =>
        [
          search,
          ...current.filter((item) => item.term !== search.term || item.scope !== search.scope),
        ].slice(0, 8),
      );
    window.location.hash = musicSearchLink(search);
  }
  let page;
  if (route.startsWith("/search")) {
    const search = musicQueryFromRoute(route);
    page = (
      <Search term={search?.term ?? ""} scope={search?.scope === "album" ? "album" : "artist"} />
    );
  } else if (parts[1] === "artist" && routeId) {
    page = (
      <Artist
        key={routeId}
        id={routeId}
        locations={locations}
        photoRevision={artistPhotoRevision}
      />
    );
  } else if (route === "/artist-photos") {
    page = (
      <>
        <header className="page-heading">
          <h1>Artist photos</h1>
          <p>Manage artist photo links.</p>
        </header>
        <ArtistPhotoManager />
      </>
    );
  } else if (parts[1] === "album" && routeId) {
    page = (
      <Album
        key={routeId}
        id={routeId}
        settings={setup.data?.settings}
        locations={locations}
        onCreated={onCreated}
      />
    );
  } else if (
    parts[1] === "request" &&
    Number.isSafeInteger(Number(routeId)) &&
    Number(routeId) > 0 &&
    Number.isSafeInteger(routeVersion) &&
    routeVersion > 0
  ) {
    page = (
      <RequestPage
        key={`${routeId}:${routeVersion}`}
        id={Number(routeId)}
        version={routeVersion}
        status={local.error ? undefined : local.data}
        onChanged={changed}
        audioProfiles={setup.data?.settings?.audio_profiles}
        reviewNext={selection?.items
          .filter((item) => item.plan && !item.submitted && item.plan.job_id !== Number(routeId))
          .map((item) => item.plan!)}
        onStarted={(next) => {
          const item = selection?.items.find(
            (item) => item.plan?.job_id === Number(routeId) && item.plan.version === routeVersion,
          );
          if (item) selection?.update(item.release.id, { submitted: true });
          if (next) window.location.hash = `/request/${next.job_id}/${next.version}`;
        }}
      />
    );
  } else if (route === "/queue") {
    page = (
      <>
        <header className="page-heading">
          <div>
            <h1>Your download queue</h1>
            <p>Saved server state. Cancelled requests stay out of this list.</p>
          </div>
          <Button variant="secondary" onClick={changed}>
            Refresh queue
          </Button>
        </header>
        <Alert error={jobs.error} />
        <Alert error={local.error} />
        {!local.error && local.data?.worker && <WorkerRequests status={local.data.worker} />}
        {jobs.loading && !jobs.data && <p role="status">Loading requests…</p>}
        {jobs.data && (
          <QueuePage
            jobs={jobs.data ?? []}
            onChanged={changed}
            disabled={jobs.loading || Boolean(jobs.error)}
          />
        )}
        <Pager
          busy={jobs.loading}
          previous={jobPages.length > 1 ? () => setJobPages(jobPages.slice(0, -1)) : undefined}
          next={
            jobs.data?.length === 50
              ? () => setJobPages([...jobPages, jobs.data?.at(-1)?.id ?? after])
              : undefined
          }
        />
      </>
    );
  } else if (section === "recovery") {
    const job = recoveryJobFilter(route);
    page = <Recovery key={job ?? "all"} {...(job ? { job } : {})} />;
  } else if (parts[1] === "inbox") {
    const selectedId = Number(routeId);
    page = (
      <Inbox
        questions={decisions.data ?? []}
        loading={decisions.loading}
        error={decisions.error}
        selectedId={Number.isSafeInteger(selectedId) && selectedId > 0 ? selectedId : undefined}
        refresh={changed}
        previous={
          decisionPages.length > 1 ? () => setDecisionPages(decisionPages.slice(0, -1)) : undefined
        }
        next={
          decisions.data?.length === 50
            ? () =>
                setDecisionPages([...decisionPages, decisions.data?.at(-1)?.id ?? decisionAfter])
            : undefined
        }
      />
    );
  } else if (route === "/setup") {
    window.location.replace("#/settings");
    page = (
      <Card title="Opening System Settings">Required setup opens inside System Settings.</Card>
    );
  } else if (route === "/diagnostics") {
    page = <DiagnosticsPage />;
  } else if (route === "/library-scans") {
    page = (
      <LibraryMaintenance
        locations={locations}
        readOnly={
          (setup.data?.settingsPolicy.read_only ?? true) || setup.loading || Boolean(setup.error)
        }
        worker={local.error || local.loading ? undefined : (local.data?.worker ?? undefined)}
        onChanged={setup.refresh}
      />
    );
  } else if (route.split("?")[0] === "/library") {
    page =
      setup.loading && !setup.data ? (
        <LoadingState label="Opening your library…" />
      ) : setup.error && !locations.some((location) => location.kind === "main") ? (
        <>
          <header className="page-heading">
            <h1>Your Music library</h1>
          </header>
          <EmptyState
            title="Library setup is unavailable"
            action={<Button onClick={setup.refresh}>Retry</Button>}
          >
            We could not check which library is configured.
          </EmptyState>
        </>
      ) : (
        <Library locations={locations} route={route} pageKey={pageKey} replacePage={replacePage} />
      );
  } else if (route === "/components") {
    page = <ComponentLibrary />;
  } else {
    page = (
      <DownloadHome
        location={locations.find((item) => item.kind === "main")?.id}
        setupIncomplete={Boolean(setup.data && (!setup.data.settings || locations.length === 0))}
        jobs={jobs}
        recent={recent}
        onSearch={(term, scope) => runSearch({ term, scope })}
        onChanged={changed}
      />
    );
  }
  const navigation = {
    route,
    settingsOpen,
    accountOpen: utility === "account",
    onAccountToggle: () => {
      setUtility(utility === "account" ? null : "account");
      setProblemsOpen(false);
    },
  };
  return (
    <div className="app-shell">
      <a
        className="skip-link"
        href="#main"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("main")?.focus();
        }}
      >
        Skip to Music content
      </a>
      <header className="orbit">
        <div className="orbit-left">
          <a className="brand" href="#/" aria-label="Domus Obscura home">
            <b>DOMUS</b>
            <span>OBSCURA</span>
          </a>
          <Button
            variant="ghost"
            aria-label="Back"
            className="icon-button"
            onClick={() => window.history.back()}
          >
            <Icon name="back" />
          </Button>
          <Button
            variant="ghost"
            aria-label="Forward"
            className="icon-button"
            onClick={() => window.history.forward()}
          >
            <Icon name="forward" />
          </Button>
          <a href="#/" className="icon-button home-link" aria-label="Home">
            <Icon name="home" />
          </a>
        </div>
        <form
          role="search"
          className="orbit-search"
          onSubmit={(event) => {
            event.preventDefault();
            runSearch(parseMusicQuery(term, scope));
          }}
        >
          <Button
            type="submit"
            variant="ghost"
            className="icon-button"
            aria-label="Run search"
            title="Run search"
          >
            <Icon name="search" />
          </Button>
          <label className="sr-only" htmlFor="music-search">
            Search music
          </label>
          <input
            id="music-search"
            type="search"
            value={term}
            onChange={(event) => setSearchDraft({ scope, term: event.target.value })}
            placeholder={
              scope === "artist"
                ? "Artist name"
                : scope === "album"
                  ? "Album title"
                  : "Search Library"
            }
            maxLength={256}
            required
          />
          {term && (
            <Button
              variant="ghost"
              className="icon-button"
              aria-label="Clear search"
              title="Clear search"
              onClick={() => {
                setSearchDraft({ scope, term: "" });
                document.getElementById("music-search")?.focus();
              }}
            >
              <Icon name="close" />
            </Button>
          )}
          <MusicSearchScope value={scope} onChange={(scope) => setSearchDraft({ scope, term })} />
        </form>
        <div className="orbit-tools">
          <a
            href="#/queue"
            className="icon-button home-link"
            aria-label="Download queue"
            title="Download queue"
          >
            <Icon name="queue" />
          </a>
          <Button
            variant="ghost"
            className="icon-button notification-button"
            aria-label={[
              "Open notifications",
              problemCount ? `${problemCount} need attention on this page` : "",
              unread ? `${unread} new ${unread === 1 ? "error" : "errors"}` : "",
            ]
              .filter(Boolean)
              .join(", ")}
            title="Notifications"
            aria-expanded={problemsOpen}
            onClick={() => {
              setProblemsOpen(!problemsOpen);
              setUtility(null);
            }}
          >
            <Icon name="bell" />
            {(problemCount > 0 || unread > 0) && <span className="notification-dot" />}
          </Button>
        </div>
      </header>
      {narrow ? (
        <BottomBar {...navigation} />
      ) : (
        <ApplicationSidebar
          {...navigation}
          collapsed={sidebarCollapsed}
          onToggleCollapse={toggleSidebar}
        />
      )}
      <main id="main" tabIndex={-1}>
        <ProviderWaiting />
        <nav className="breadcrumbs" aria-label="Current location">
          <a href="#/">Music</a>
          <span aria-hidden="true"> · </span>
          <span>{sectionTitle}</span>
        </nav>
        {problemsOpen && (
          <aside className="problems-panel app-drawer" aria-label="Notifications">
            <div className="section-heading">
              <h2>Notifications</h2>
              <Button variant="ghost" onClick={() => setProblemsOpen(false)}>
                Close
              </Button>
            </div>
            <Alert error={local.error} />
            <Alert error={jobs.error} />
            <SavedError message={local.data?.last_error} />
            <a href="#/inbox">Open saved decisions and recovery actions</a>
            <Alert error={decisions.error} />
            {problems.length ? (
              <QueueCard
                title="Requests needing attention"
                jobs={problems}
                onChanged={changed}
                disabled={jobs.loading || Boolean(jobs.error)}
                attention
              />
            ) : (
              !local.data?.last_error && <Empty>No problems in the loaded queue page.</Empty>
            )}
            <RecentErrors />
            <LibraryFolderNotifications />
          </aside>
        )}
        {utility && (
          <aside className="app-drawer" aria-label="Account">
            <div className="section-heading">
              <h2>Account</h2>
              <Button variant="ghost" onClick={() => setUtility(null)}>
                Close
              </Button>
            </div>
            <p>Current browser identity</p>
            <p className="identifier">{identity.object_id}</p>
            <p className="muted">Shared-library policy is controlled in System settings.</p>
            <a href="#/settings" onClick={() => setUtility(null)}>
              Open System settings
            </a>
          </aside>
        )}
        <Alert error={setup.error || local.error} />
        {page}
        <AlbumSelection
          settings={setup.data?.settings}
          locations={locations}
          blocked={setup.loading || Boolean(setup.error) || selection?.busy === true}
          onPrepared={onCreated}
        />
        {!locationsComplete && (
          <div className="actions">
            <Button
              variant="secondary"
              disabled={locationCommand.busy || setup.loading || Boolean(setup.error)}
              onClick={() =>
                void locationCommand.run(async () => {
                  const rows = await request<Location[]>(
                    `/api/locations?after=${locations.at(-1)?.id ?? 0}&limit=100`,
                  );
                  setMoreLocations({
                    base: setup.data?.locations,
                    rows: [...extraLocations, ...rows],
                    complete: rows.length < 100,
                  });
                })
              }
            >
              Load more library roots
            </Button>
            <Alert error={locationCommand.error} />
          </div>
        )}
      </main>
      {settingsOpen && (
        <SettingsDialog onDismiss={dismissSettings} dismissLocked={setupIncomplete}>
          <Settings
            key={current}
            settings={setup.data?.settings}
            locations={locations}
            policy={setup.data?.settingsPolicy}
            onSaved={() => setup.refresh()}
            onArtistPhotoChanged={(changedArtist) => {
              if (artistPhotoChangeMatches(changedArtist, routeId)) {
                setArtistPhotoRevision((value) => value + 1);
              }
            }}
            error={setup.error}
            loading={setup.loading}
            onReload={setup.refresh}
            librarySetup={setup.data?.librarySetup}
            onDismiss={dismissSettings}
          />
        </SettingsDialog>
      )}
    </div>
  );
}
