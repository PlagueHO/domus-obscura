import { useState, type ReactNode } from "react";
import type { JobSummary } from "../../src/generated/JobSummary";
import type { CatalogArtist } from "../../src/generated/CatalogArtist";
import type { CatalogReleaseSummary } from "../../src/generated/CatalogReleaseSummary";
import type { QueueSelection } from "../../src/generated/QueueSelection";
import { request } from "../api";
import { useCommand } from "../hooks";
import { visibleJobs } from "../state";
import { Alert, Button, Cover, Empty } from "./ui";
import { ArtistPhoto } from "../ArtistPhoto";
import { SelectAlbum } from "../AlbumSelection";
import { Shelf, toneFor } from "../LibraryCards";

export type IconName =
  | "home"
  | "search"
  | "music"
  | "download"
  | "tv"
  | "movies"
  | "chevron-down"
  | "collapse"
  | "image"
  | "queue"
  | "inbox"
  | "settings"
  | "scan"
  | "back"
  | "forward"
  | "bell"
  | "account"
  | "close"
  | "check"
  | "refresh"
  | "undo"
  | "folder"
  | "folder-up"
  | "edit"
  | "eye"
  | "warning"
  | "clock"
  | "plus"
  | "save"
  | "disc";

export function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, string> = {
    home: "m3 10 9-7 9 7v10H4V10m5 10v-7h6v7",
    search: "m16 16 5 5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
    music: "M9 18V5l12-2v13M9 7l12-2M9 18c0 2-6 4-6 1s6-4 6-1Zm12-2c0 2-6 4-6 1s6-4 6-1Z",
    download: "M12 3v13m-5-5 5 5 5-5M5 21h14",
    tv: "M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Zm4-3 4 3 4-3M8 21h8",
    movies: "M4 4h16v16H4V4Zm4 0v16m8-16v16M4 9h4m8 0h4M4 15h4m8 0h4",
    "chevron-down": "m6 9 6 6 6-6",
    collapse: "M3 3h18v18H3zM9 3v18m7-13-4 4 4 4",
    image: "M4 4h16v16H4V4Zm0 12 5-5 4 4 2-2 5 5M15 8h.01",
    queue: "M8 6h13M8 12h13M8 18h13M3 6h1m-1 6h1m-1 6h1",
    inbox: "M4 4h16v16H4V4m0 9h5l1 3h4l1-3h5",
    settings:
      "M10 2h4l.6 2.4 1.6.9 2.4-.7 2 3.5-1.8 1.7v4.4l1.8 1.7-2 3.5-2.4-.7-1.6.9L14 22h-4l-.6-2.4-1.6-.9-2.4.7-2-3.5 1.8-1.7V9.8L3.4 8.1l2-3.5 2.4.7 1.6-.9L10 2Zm6 10a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
    scan: "M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5M4 12h16",
    back: "m14 5-7 7 7 7",
    forward: "m10 5 7 7-7 7",
    bell: "M5 17h14l-2-3V9a5 5 0 0 0-10 0v5l-2 3m5 3h4",
    account: "M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21v-3c0-5 16-5 16 0v3",
    close: "m6 6 12 12M6 18 18 6",
    check: "m5 12 4 4L19 6",
    refresh: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7",
    undo: "M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-2",
    folder: "M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6Z",
    "folder-up":
      "M12 10v6m-3-3 3-3 3 3M20 20H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h4l2 3h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2Z",
    plus: "M12 5v14M5 12h14",
    save: "M4 3h13l4 4v14H3V3h1Zm3 0v6h10V3M7 21v-8h10v8",
    edit: "m16 3 5 5L8 21H3v-5L16 3Zm-3 3 5 5",
    eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
    warning: "m12 3 10 18H2L12 3Zm0 6v5m0 3v1",
    clock: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 6v6l4 2",
    disc: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0M6 12a6 6 0 0 1 6-6",
  };
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

const drawnCovers = ["planet", "green", "blue"] as const;

export function DrawnCover({ variant }: { variant: (typeof drawnCovers)[number] }) {
  return (
    <svg viewBox="0 0 240 240" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect
        width="240"
        height="240"
        fill={variant === "green" ? "#173f35" : variant === "blue" ? "#0f2d46" : "#16213e"}
      />
      {variant === "planet" ? (
        <>
          <circle cx="120" cy="120" r="52" fill="none" stroke="#e582b8" strokeWidth="26" />
          <ellipse
            cx="120"
            cy="120"
            rx="96"
            ry="26"
            transform="rotate(-22 120 120)"
            fill="none"
            stroke="#f4e9b5"
            strokeWidth="5"
          />
        </>
      ) : (
        <>
          <path
            d="M0 190 90 60l60 90 30-40 60 80Z"
            fill={variant === "green" ? "#a5cf72" : "#52b8e0"}
          />
          <circle cx="170" cy="62" r="20" fill={variant === "green" ? "#e8f2c8" : "#e2f6ff"} />
        </>
      )}
    </svg>
  );
}

/** Tilted cover tiles beside a page header. Drawn art fills any tile without a real cover. */
export function FocusArt({ covers = [] }: { covers?: string[] }) {
  return (
    <div className="focus-art" aria-hidden="true">
      {[...drawnCovers, "planet" as const].map((variant, index) => (
        <i key={index}>
          <DrawnCover variant={variant} />
          {covers[index] && (
            <img
              key={covers[index]}
              src={covers[index]}
              alt=""
              onError={(event) => (event.currentTarget.hidden = true)}
            />
          )}
        </i>
      ))}
    </div>
  );
}

export function ArtistCard({ artist }: { artist: CatalogArtist }) {
  return (
    <article
      className={`library-card artist-portrait artist-card card-medium tone-${toneFor(artist.id)}`}
    >
      <ArtistPhoto
        key={artist.id}
        id={artist.id}
        title={artist.name}
        fallback={
          <div className="monogram" aria-hidden="true">
            {Array.from(artist.name)[0]?.toLocaleUpperCase()}
          </div>
        }
      />
      <a className="card-text" href={`#/artist/${encodeURIComponent(artist.id)}`}>
        <strong title={artist.name}>{artist.name}</strong>
        <span title={artist.disambiguation ?? undefined}>
          {[artist.country, artist.kind, artist.disambiguation].filter(Boolean).join(" · ") ||
            "Artist"}
        </span>
      </a>
    </article>
  );
}

export function AlbumCard({ release }: { release: CatalogReleaseSummary }) {
  return (
    <article className="album-choice card-medium">
      <a
        className={`library-card album-sleeve album-card card-medium tone-${toneFor(release.id)}`}
        href={`#/album/${encodeURIComponent(release.id)}`}
      >
        <div className="album-art">
          <Cover title={release.title} />
        </div>
        <div className="card-text">
          <strong title={release.title}>{release.title}</strong>
          <span title={release.artist}>{release.artist}</span>
          <small title={release.disambiguation ?? undefined}>
            {[release.date, release.country, release.disambiguation].filter(Boolean).join(" · ") ||
              "Exact edition"}
          </small>
        </div>
      </a>
      <SelectAlbum release={release} />
    </article>
  );
}

const statuses = {
  attention: {
    label: "Needs your input",
    path: "M12 7v6m0 3v1M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
  },
  queued: { label: "Queued", path: "M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0" },
  downloading: { label: "Downloading", path: "M12 3v13m-5-5 5 5 5-5M5 21h14" },
  verifying: { label: "Verifying", path: "M21 12a9 9 0 1 1-6-8.5" },
  publishing: { label: "Publishing", path: "M12 21V8m-5 5 5-5 5 5M5 3h14" },
  finished: { label: "In library", path: "m5 12 4 4L19 6" },
  failed: { label: "Failed", path: "m6 6 12 12M6 18 18 6" },
  searching: { label: "Searching", path: "m16 16 5 5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0" },
  backup: { label: "Backup pending", path: "M12 7v6m0 3v1M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0" },
} as const;

export function jobPresentation(job: JobSummary): keyof typeof statuses {
  switch (job.state) {
    case "awaiting_input":
      return "attention";
    case "failed":
      return "failed";
    case "backup_pending":
      return "backup";
    case "complete":
      return "finished";
    case "downloading":
      return "downloading";
    case "validating":
    case "normalizing":
      return "verifying";
    case "publishing":
      return "publishing";
    case "searching":
      return "searching";
    default:
      return "attention";
    case "queued":
      return job.approved_at === null ? "attention" : "queued";
  }
}

export function JobStatus({ job }: { job: JobSummary }) {
  const state = jobPresentation(job);
  const { label, path } = statuses[state];
  return (
    <span className={`status-pill status-${state}`}>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d={path} />
      </svg>
      {label}
    </span>
  );
}

export function groupJobs(jobs: JobSummary[]) {
  const visible = visibleJobs(jobs);
  return {
    attention: visible.filter((job) =>
      ["attention", "failed", "backup"].includes(jobPresentation(job)),
    ),
    active: visible.filter(
      (job) => !["attention", "failed", "backup", "finished"].includes(jobPresentation(job)),
    ),
    finished: visible.filter((job) => job.state === "complete"),
  };
}

export function QueueCover({ job }: { job: JobSummary }) {
  const [failed, setFailed] = useState(false);
  const title = job.album ?? `Request ${job.id}`;
  if (job.artwork_candidate_id === null) return <Cover title={title} />;
  if (failed)
    return (
      <span className="queue-cover-error" role="status">
        Cover unavailable
      </span>
    );
  return (
    <img
      className="queue-cover-image"
      src={`/api/jobs/${job.id}/plans/${job.plan_version}/artwork/${job.artwork_candidate_id}/image`}
      alt={`Approved cover for ${title}`}
      width="56"
      height="56"
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

function JobRow({
  job,
  onChanged,
  disabled,
}: {
  job: JobSummary;
  onChanged: () => void;
  disabled: boolean;
}) {
  const href = `#/request/${job.id}/${job.plan_version}`;
  return (
    <li className="queue-row">
      <a href={href} className="queue-cover" aria-label={`Open request ${job.id}`}>
        <QueueCover key={`${job.id}:${job.plan_version}:${job.artwork_candidate_id}`} job={job} />
      </a>
      <div className="queue-title">
        <a href={href}>
          <strong>{job.album ?? `Album request #${job.id}`}</strong>
        </a>
        <small>
          {job.album_artist ?? "No frozen edition"} · Plan {job.plan_version}
        </small>
      </div>
      <JobStatus job={job} />
      <a
        className="button button-secondary queue-action"
        href={job.state === "awaiting_input" ? "#/inbox" : href}
      >
        {["attention", "failed", "backup"].includes(jobPresentation(job)) ? "Resolve" : "Open"}
      </a>
      <CancelJob job={job} disabled={disabled} onChanged={onChanged} />
      {job.state === "complete" && (
        <DismissFinished jobs={[job]} disabled={disabled} onChanged={onChanged} />
      )}
    </li>
  );
}

export function CancelJob({
  job,
  disabled,
  onChanged,
}: {
  job: JobSummary;
  disabled: boolean;
  onChanged: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const command = useCommand();
  if (
    !["queued", "searching", "downloading", "validating", "normalizing", "awaiting_input"].includes(
      job.state,
    )
  )
    return null;
  return (
    <>
      <Button
        variant="ghost"
        className="icon-button"
        aria-label={`Cancel request ${job.id}`}
        disabled={disabled || command.busy || submitted}
        aria-expanded={confirm}
        onClick={() => setConfirm(!confirm)}
      >
        <Icon name="close" />
      </Button>
      {confirm && (
        <div className="queue-confirm">
          <p>
            Cancel this download? Files already saved stay where they are. An active transfer must
            first reach a safe boundary.
          </p>
          <div className="actions">
            <Button
              variant="secondary"
              disabled={command.busy || submitted}
              onClick={() => setConfirm(false)}
            >
              Keep it
            </Button>
            <Button
              variant="destructive"
              disabled={disabled || command.busy || submitted}
              onClick={() =>
                void command.run(async () => {
                  await request(`/api/jobs/${job.id}/plans/${job.plan_version}/controls`, {
                    body: { action: "cancel" },
                  });
                  setSubmitted(true);
                  onChanged();
                })
              }
            >
              Cancel download
            </Button>
          </div>
          {submitted && (
            <p role="status">
              Cancellation requested. The row stays until the server confirms cancellation.
            </p>
          )}
          <Alert error={command.error} />
        </div>
      )}
    </>
  );
}

export function finishedSelection(jobs: JobSummary[]): QueueSelection[] {
  return jobs
    .filter((job) => job.state === "complete")
    .map((job) => ({ job_id: job.id, plan_version: job.plan_version }));
}

function DismissFinished({
  jobs,
  disabled,
  onChanged,
  bulk = false,
}: {
  jobs: JobSummary[];
  disabled: boolean;
  onChanged: () => void;
  bulk?: boolean;
}) {
  const command = useCommand();
  const [submitted, setSubmitted] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        className={bulk ? "queue-dismiss-all" : "queue-dismiss"}
        disabled={disabled || command.busy || submitted}
        aria-label={
          bulk ? "Clear finished requests on this page" : `Remove request ${jobs[0]?.id} from queue`
        }
        onClick={() =>
          void command.run(async () => {
            await request("/api/queue/dismiss", { body: finishedSelection(jobs) });
            setSubmitted(true);
            onChanged();
          })
        }
      >
        {bulk ? "Clear finished on this page" : "Remove"}
      </Button>
      {command.error && (
        <div className="queue-confirm">
          <Alert error={command.error} />
        </div>
      )}
    </>
  );
}

export function QueueCard({
  title,
  jobs,
  onChanged,
  disabled = false,
  children,
  attention = false,
}: {
  title: string;
  jobs: JobSummary[];
  onChanged: () => void;
  disabled?: boolean;
  children?: ReactNode;
  attention?: boolean;
}) {
  return (
    <section className={`design-card queue-card ${attention ? "attention-card" : ""}`}>
      <header className="design-card-header">
        <h2>{title}</h2>
        <span className="muted">{jobs.length} on this page</span>
      </header>
      <div className="design-card-body">
        <ul className="queue-rows">
          {jobs.map((job) => (
            <JobRow
              key={`${job.id}:${job.plan_version}:${job.state}`}
              job={job}
              onChanged={onChanged}
              disabled={disabled}
            />
          ))}
        </ul>
        {children}
      </div>
    </section>
  );
}

export function QueuePage({
  jobs,
  onChanged,
  disabled = false,
}: {
  jobs: JobSummary[];
  onChanged: () => void;
  disabled?: boolean;
}) {
  const groups = groupJobs(jobs);
  const [all, setAll] = useState(false);
  return (
    <div className="queue-page">
      {!!groups.attention.length && (
        <QueueCard
          title="Needs your input"
          jobs={groups.attention}
          onChanged={onChanged}
          disabled={disabled}
          attention
        />
      )}
      {!!groups.active.length && (
        <QueueCard
          title="In progress"
          jobs={groups.active}
          onChanged={onChanged}
          disabled={disabled}
        />
      )}
      {!!groups.finished.length && (
        <QueueCard
          title="Finished"
          jobs={all ? groups.finished : groups.finished.slice(0, 5)}
          onChanged={onChanged}
          disabled={disabled}
        >
          {groups.finished.length > 5 && (
            <Button variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Show fewer" : `Show all ${groups.finished.length}`}
            </Button>
          )}
          <DismissFinished
            key={groups.finished.map((job) => `${job.id}:${job.plan_version}`).join(",")}
            jobs={groups.finished}
            disabled={disabled}
            onChanged={onChanged}
            bulk
          />
          <p className="queue-note">
            Finished requests leave this list after 7 days, or when you remove them. Clearing this
            page also removes finished rows behind Show all. Library files and recovery records stay
            in place.
          </p>
        </QueueCard>
      )}
      {!visibleJobs(jobs).length && (
        <Empty>No requests on this queue page. Search for an artist or album to start.</Empty>
      )}
    </div>
  );
}

export function HomeQueue({
  jobs,
  onChanged,
  disabled = false,
}: {
  jobs: JobSummary[];
  onChanged: () => void;
  disabled?: boolean;
}) {
  const groups = groupJobs(jobs);
  const [expanded, setExpanded] = useState<boolean>();
  const open = expanded ?? groups.attention.length > 0;
  return (
    <Shelf
      title="Download queue"
      icon="download"
      tone={groups.attention.length ? "amber" : "violet"}
      wrap
      action={
        <>
          <span className={`queue-summary${groups.attention.length ? " attention" : ""}`}>
            {groups.attention.length
              ? `${groups.attention.length} need your input`
              : `${groups.active.length} in progress · ${groups.finished.length} finished`}
          </span>
          <Button variant="ghost" aria-expanded={open} onClick={() => setExpanded(!open)}>
            {open ? "Hide" : "Show"}
          </Button>
          <a href="#/queue">Open queue</a>
        </>
      }
    >
      <div className="shelf-body">
        {open && (
          <>
            <ul className="queue-rows">
              {[...groups.attention, ...groups.active].slice(0, 5).map((job) => (
                <JobRow
                  key={`${job.id}:${job.plan_version}:${job.state}`}
                  job={job}
                  onChanged={onChanged}
                  disabled={disabled}
                />
              ))}
            </ul>
            {!groups.attention.length && !groups.active.length && (
              <Empty>No active requests on the loaded queue page.</Empty>
            )}
          </>
        )}
      </div>
    </Shelf>
  );
}
