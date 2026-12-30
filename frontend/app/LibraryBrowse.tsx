import { useEffect, useState, type ReactNode } from "react";
import type { LibraryAlbum } from "../src/generated/LibraryAlbum";
import type { LibraryArtist } from "../src/generated/LibraryArtist";
import type { LibraryFile } from "../src/generated/LibraryFile";
import type { LibraryCoverage } from "../src/generated/LibraryCoverage";
import type { LibraryRefresh } from "../src/generated/LibraryRefresh";
import type { LibraryTrackPage } from "../src/generated/LibraryTrackPage";
import type { WorkerRequest } from "../src/generated/WorkerRequest";
import { query, request } from "./api";
import { musicSearchLink } from "./MusicSearchScope";
import { useCommand, useResource } from "./hooks";
import {
  Alert,
  Badge,
  Button,
  Empty,
  HeaderCard,
  LoadingState,
  Pager,
  SavedError,
} from "./components/ui";
import { AlbumArt, AlbumCards, Shelf, libraryLink, songCount } from "./LibraryCards";
import { LibraryIndex } from "./LibraryIndex";
import { FocusArt, Icon } from "./components/Media";

export { libraryLink };

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function duration(milliseconds: number | null): string {
  if (milliseconds === null) return "";
  const seconds = Math.round(milliseconds / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function ScanStatus({
  coverage,
}: {
  coverage: Pick<LibraryCoverage, "coverage" | "observed_at" | "last_error"> &
    Partial<Pick<LibraryCoverage, "unobserved_files">>;
}) {
  const complete =
    coverage.coverage === "complete" && coverage.observed_at !== null && !coverage.last_error;
  if (complete && (coverage.unobserved_files ?? 0) <= 0) return null;
  return (
    <p className="warning">
      {complete
        ? "Some files do not have current music details."
        : "The last scan is incomplete or had a problem."}{" "}
      Some music can be missing here. <a href="#/library-scans">Check Library scans</a>
    </p>
  );
}

export function FolderRefresh({
  location,
  folder,
  readOnly,
  revision = 0,
}: {
  location: number;
  folder: string;
  readOnly: boolean;
  revision?: number;
}) {
  const command = useCommand();
  const [submitted, setSubmitted] = useState(false);
  const [accepted, setAccepted] = useState<LibraryRefresh>();
  const [poll, setPoll] = useState(false);
  const work = useResource(
    (signal) =>
      accepted?.request
        ? request<WorkerRequest>(`/api/worker/requests/${accepted.request.id}`, { signal })
        : Promise.resolve(undefined),
    String(accepted?.request?.id),
    poll ? 2000 : 0,
  );
  const coverage = useResource(
    (signal) =>
      request<LibraryCoverage>(`/api/locations/${location}/library/coverage?${query({ folder })}`, {
        signal,
      }),
    `${location}:${folder}:${revision}`,
  );
  const state = work.data?.state ?? accepted?.request?.state;
  useEffect(() => {
    if (state && ["complete", "failed", "waiting"].includes(state)) {
      setPoll(false);
      coverage.refresh();
    }
  }, [state, work.data, coverage.refresh]);
  return (
    <section aria-label="Folder scan">
      <Button
        variant="secondary"
        disabled={readOnly || command.busy || poll}
        onClick={() =>
          void command.run(async () => {
            try {
              const result = await request<LibraryRefresh>(
                `/api/locations/${location}/library/refresh`,
                { body: { folder } },
              );
              setAccepted(result);
              setSubmitted(true);
              setPoll(Boolean(result.request));
              work.refresh();
            } finally {
              coverage.refresh();
            }
          })
        }
      >
        Refresh folder from disk
      </Button>
      <p className="muted">
        Scans this folder and its direct entries only. Child folders and media stay unchanged.{" "}
        {readOnly && "System settings are read-only."}
      </p>
      <Alert error={command.error || coverage.error || work.error} />
      {submitted && (
        <p role="status">
          {accepted?.request
            ? `Worker request ${accepted.request.id}: ${state ?? "unknown"}. Queued requests wait while the worker is offline.`
            : "Folder refresh completed."}
        </p>
      )}
      <SavedError message={work.data?.last_error} />
      {accepted?.request && state === "failed" && (
        <Button
          variant="secondary"
          disabled={readOnly || command.busy || work.loading || Boolean(work.error)}
          onClick={() =>
            void command.run(async () => {
              await request(`/api/worker/requests/${accepted.request?.id}/retry`, { body: {} });
              setPoll(true);
              work.refresh();
            })
          }
        >
          Retry this folder refresh
        </Button>
      )}
      {coverage.data?.folder_state && (
        <p>
          Saved folder state: {coverage.data.folder_state} ·{" "}
          {coverage.data.folder_observed_at === null
            ? "No completed observation"
            : new Date(coverage.data.folder_observed_at * 1000).toLocaleString()}
        </p>
      )}
      <SavedError message={coverage.data?.folder_error} />
    </section>
  );
}

function Facts({ items }: { items: [label: string, value: ReactNode, wide?: boolean][] }) {
  return (
    <dl className="library-details">
      {items.map(([label, value, wide]) => (
        <div key={label} className={wide ? "wide" : undefined}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function LibraryFileDetails({
  location,
  entry,
  revision = 0,
  actions,
  children,
}: {
  location: number;
  entry: number;
  revision?: number;
  actions?: ReactNode;
  /** Page notices, shown between the title panel and the details. */
  children?: ReactNode;
}) {
  const file = useResource(
    (signal) =>
      request<LibraryFile>(`/api/locations/${location}/library/files/${entry}`, { signal }),
    `${location}:${entry}:${revision}`,
  );
  const [preview, setPreview] = useState(false);
  const [failed, setFailed] = useState(false);
  const metadata = file.data?.metadata;
  const tags = metadata?.tags;
  const audio = metadata?.audio;
  const asset = metadata?.status === "asset";
  const path = file.data?.relative_path;
  const summary = [
    audio?.format,
    audio?.duration_ms ? duration(audio.duration_ms) : undefined,
    audio?.sample_rate ? `${audio.sample_rate / 1000} kHz` : undefined,
    metadata?.size ? fileSize(metadata.size) : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      <header className="focus-header library-hero">
        <div>
          <h1>{tags?.title ?? path?.split("/").at(-1) ?? "Library file"}</h1>
          {tags && (tags.artists.length > 0 || tags.album) && (
            <p>{[tags.artists.join("; "), tags.album].filter(Boolean).join(" · ")}</p>
          )}
          {summary && <p className="focus-flow">{summary}</p>}
          {file.data && (
            <p>
              <Badge>{metadata?.status}</Badge>{" "}
              {file.data.present
                ? "Present in saved observation"
                : "Not present in the last complete observation"}
            </p>
          )}
          <div className="actions">{actions}</div>
        </div>
        <FocusArt />
      </header>
      {children}
      <Alert error={file.error} />
      {file.loading && <p role="status">Reading saved file details…</p>}
      {file.data && (
        <>
          {Boolean(file.error) && (
            <p className="warning">Showing an older saved response. It is not current evidence.</p>
          )}
          <SavedError message={metadata?.error} />
          {!asset && (
            <>
              <Shelf title="Song tags" icon="disc" wrap>
                <Facts
                  items={[
                    ["Title tag", tags?.title ?? "Unknown"],
                    ["Track artists", tags?.artists.join("; ") || "Unknown"],
                    ["Album artists", tags?.album_artists.join("; ") || "Unknown"],
                    ["Album tag", tags?.album ?? "Unknown"],
                    ["Date", tags?.date ?? "Unknown"],
                    ["Track / total", tags?.track ?? "Unknown"],
                    ["Disc / total", tags?.disc ?? "Unknown"],
                    [
                      "Embedded cover",
                      tags?.embedded_cover ? "Observed; not extracted" : "Not observed",
                    ],
                    ...Object.entries(tags?.identifiers ?? {}).map(
                      ([key, values]): [string, string] => [key, values?.join("; ") ?? ""],
                    ),
                  ]}
                />
              </Shelf>
              <Shelf title="Audio" icon="music" tone="coral" wrap>
                <Facts
                  items={[
                    ["Format", audio?.format ?? "Not inspected as audio"],
                    ["Sample rate", audio?.sample_rate ? `${audio.sample_rate} Hz` : "Unknown"],
                    ["Channels", audio?.channels ?? "Unknown"],
                    ["Bits per sample", audio?.bits_per_sample ?? "Unknown"],
                    [
                      "Header bitrate",
                      audio?.bitrate_kbps
                        ? `${audio.bitrate_kbps} kbps; not a whole-file CBR check`
                        : "Unknown",
                    ],
                    [
                      "Header duration",
                      audio?.duration_ms === null ? "Unknown" : `${audio?.duration_ms} ms`,
                    ],
                  ]}
                />
              </Shelf>
            </>
          )}
          <Shelf title="File" icon="folder" tone="amber" wrap>
            <Facts
              items={[
                ["Path in library", file.data.relative_path, true],
                ["Size", metadata?.size === null ? "Unknown" : `${metadata?.size} bytes`],
                [
                  "Observed",
                  file.data.observed_at === null
                    ? "Unknown"
                    : new Date(file.data.observed_at * 1000).toLocaleString(),
                ],
              ]}
            />
          </Shelf>
          <p className="muted">
            Tags and header properties do not prove an exact edition, full audio integrity or
            acquisition eligibility.
          </p>
          {asset && /\.jpe?g$/i.test(file.data.relative_path) && (
            <>
              <Button
                variant="secondary"
                disabled={Boolean(file.error) || file.loading}
                onClick={() => {
                  setPreview(!preview);
                  setFailed(false);
                }}
              >
                {preview ? "Hide JPEG preview" : "Show JPEG preview"}
              </Button>
              {preview && !failed && !file.loading && !file.error && (
                <img
                  key={`${metadata.native_identity}:${metadata.modified_ns}:${metadata.size}`}
                  className="library-preview"
                  src={`/api/locations/${location}/library/files/${entry}/preview`}
                  alt={`Indexed JPEG: ${file.data.relative_path}`}
                  onError={() => setFailed(true)}
                />
              )}
              {failed && (
                <p className="warning">
                  Preview unavailable. The root or file can be offline, changed, invalid or outside
                  image limits. Refresh this folder before trying again.
                </p>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}

function FilePage({
  location,
  album,
  assets = false,
  revision,
}: {
  location: number;
  album: number;
  assets?: boolean;
  revision: number;
}) {
  const [pages, setPages] = useState<(string | undefined)[]>([undefined]);
  const cursor = pages.at(-1);
  const result = useResource(async (signal): Promise<LibraryTrackPage> => {
    const url = `/api/locations/${location}/library/albums/${album}`;
    if (!assets)
      return request(`${url}/tracks?${query(cursor ? { cursor, limit: 50 } : { limit: 50 })}`, {
        signal,
      });
    const items = await request<LibraryFile[]>(
      `${url}/assets?${query({ after: cursor ?? "0", limit: 50 })}`,
      { signal },
    );
    const last = items.at(-1);
    return { items, next: items.length === 50 && last ? String(last.id) : null };
  }, `${location}:${album}:${assets}:${cursor}:${revision}`);
  const next = result.data?.next;
  return (
    <>
      <Alert error={result.error} />
      {result.loading && <LoadingState label="Reading saved files…" />}
      {Boolean(result.error) && result.data && (
        <p className="warning">Showing an older saved file list.</p>
      )}
      {assets ? (
        result.data?.items.map((file) => (
          <div className="list-row" key={file.id}>
            <a href={libraryLink(location, { view: "file", entry: file.id })}>
              {file.relative_path}
            </a>
            <Badge>{file.metadata.status}</Badge>
          </div>
        ))
      ) : (
        <ol className="folder-list">
          {result.data?.items.map((file) => (
            <li className="list-row" key={file.id}>
              <span className="song-number">
                {parseInt(file.metadata.tags.track ?? "", 10) || "-"}
              </span>
              <div>
                <a href={libraryLink(location, { view: "file", entry: file.id })}>
                  {file.metadata.tags.title ?? file.relative_path.split("/").at(-1)}
                </a>
                {file.metadata.status !== "tagged" && <Badge>{file.metadata.status}</Badge>}
              </div>
              <span className="muted">{duration(file.metadata.audio.duration_ms)}</span>
            </li>
          ))}
        </ol>
      )}
      {!result.loading && !result.error && result.data?.items.length === 0 && (
        <Empty>No indexed files on this page.</Empty>
      )}
      {(pages.length > 1 || next) && (
        <Pager
          busy={result.loading || Boolean(result.error)}
          previous={pages.length > 1 ? () => setPages(pages.slice(0, -1)) : undefined}
          next={next ? () => setPages([...pages, next]) : undefined}
        />
      )}
    </>
  );
}

export function LibraryBrowser({
  location,
  view,
  artist,
  album,
  entry,
}: {
  location: number;
  view: string;
  artist: number | undefined;
  album: number | undefined;
  entry: number | undefined;
}) {
  const [pages, setPages] = useState([0]);
  const [revision, setRevision] = useState(0);
  const after = pages.at(-1) ?? 0;
  const artists = view === "artists";
  const index = !artist && !album && !entry;
  const result = useResource(async (signal) => {
    if (!artist || album || entry) return [];
    return request<LibraryAlbum[]>(
      `/api/locations/${location}/library/albums?${query({ after, limit: 50, artist })}`,
      { signal },
    );
  }, `${location}:${artist}:${album}:${entry}:${after}`);
  const selected = useResource(
    (signal) =>
      album
        ? request<LibraryAlbum>(`/api/locations/${location}/library/albums/${album}`, { signal })
        : Promise.resolve(undefined),
    `${location}:${album}`,
  );
  const selectedArtist = useResource(
    (signal) =>
      artist
        ? request<LibraryArtist>(`/api/locations/${location}/library/artists/${artist}`, { signal })
        : Promise.resolve(undefined),
    `${location}:${artist}`,
  );
  const coverage = useResource(
    (signal) => request<LibraryCoverage>(`/api/locations/${location}/library/coverage`, { signal }),
    String(location),
  );
  const albums = result.data ?? [];
  const artistName = artist ? (selectedArtist.data?.name ?? albums[0]?.artist) : undefined;
  const current = album && !entry ? selected.data : undefined;
  const failed = result.error || selected.error || selectedArtist.error || coverage.error;
  const title = album
    ? "Album"
    : artist
      ? (artistName ?? "Artist")
      : artists
        ? "Artists"
        : "Albums";
  const refresh = (
    <Button
      variant="secondary"
      className="round-action"
      aria-label="Refresh"
      title="Refresh"
      disabled={result.loading || selected.loading || selectedArtist.loading || coverage.loading}
      onClick={() => {
        result.refresh();
        selected.refresh();
        selectedArtist.refresh();
        coverage.refresh();
        setRevision((value) => value + 1);
      }}
    >
      <Icon name="refresh" />
    </Button>
  );
  const notices = (
    <>
      <Alert error={failed} />
      {Boolean(failed) && (
        <p className="warning">
          Retained responses are older saved evidence. Reload before using them as current
          information.
        </p>
      )}
      {coverage.data && <ScanStatus coverage={coverage.data} />}
    </>
  );
  if (entry)
    return (
      <LibraryFileDetails
        key={`${location}:${entry}`}
        location={location}
        entry={entry}
        revision={revision}
        actions={refresh}
      >
        {notices}
      </LibraryFileDetails>
    );
  return (
    <>
      {current ? (
        <header className="hero album-hero">
          <AlbumArt key={`${location}:${current.cover}`} location={location} album={current} />
          <div>
            <h1>{current.title}</h1>
            <p>
              <a href={libraryLink(location, { view: "albums", artist: current.artist_id })}>
                {current.artist}
              </a>{" "}
              · {songCount(current.file_count)}
            </p>
            <div className="actions">
              <a href={musicSearchLink({ scope: "album", term: current.title })}>
                Find this album in Music catalog
              </a>
              <a href={libraryLink(location, { view: "folders", folder: current.folder })}>
                Show folder
              </a>
              {refresh}
            </div>
          </div>
        </header>
      ) : (
        <header className="page-heading">
          <h1>{title}</h1>
          <div className="actions">
            {artistName && (
              <a href={musicSearchLink({ scope: "artist", term: artistName })}>
                Find this artist in Music catalog
              </a>
            )}
            {refresh}
          </div>
        </header>
      )}
      {notices}
      {album ? (
        current && (
          <HeaderCard title="Songs">
            <FilePage
              key={`${location}:${album}:files`}
              location={location}
              album={album}
              revision={revision}
            />
            <details className="library-other-files">
              <summary>Other files in this folder</summary>
              <p className="muted">
                Saved tags only. Separate folders do not prove separate or matching editions.
              </p>
              <FilePage
                key={`${location}:${album}:assets`}
                location={location}
                album={album}
                assets
                revision={revision}
              />
            </details>
          </HeaderCard>
        )
      ) : index ? (
        <LibraryIndex
          key={`${location}:${view}`}
          location={location}
          artists={artists}
          revision={revision}
        />
      ) : (
        <Shelf title="Albums" icon="disc" look="ledge" wrap>
          {result.loading && <LoadingState label="Reading albums…" />}
          <div className="media-grid">
            <AlbumCards location={location} albums={albums} />
          </div>
          {!result.loading && !result.error && result.data?.length === 0 && (
            <Empty>
              No indexed albums on this page. Missing tags or incomplete coverage can hide matches;
              use Folders to inspect files.
            </Empty>
          )}
          {(pages.length > 1 || result.data?.length === 50) && (
            <Pager
              busy={result.loading || Boolean(result.error)}
              previous={pages.length > 1 ? () => setPages(pages.slice(0, -1)) : undefined}
              next={
                result.data?.length === 50
                  ? () => setPages([...pages, result.data?.at(-1)?.id ?? after])
                  : undefined
              }
            />
          )}
        </Shelf>
      )}
    </>
  );
}
