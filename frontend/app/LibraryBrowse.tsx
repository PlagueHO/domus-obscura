import { useEffect, useState } from "react";
import type { LibraryAlbum } from "../src/generated/LibraryAlbum";
import type { LibraryArtist } from "../src/generated/LibraryArtist";
import type { LibraryFile } from "../src/generated/LibraryFile";
import type { LibraryCoverage } from "../src/generated/LibraryCoverage";
import type { LibraryRefresh } from "../src/generated/LibraryRefresh";
import type { WorkerRequest } from "../src/generated/WorkerRequest";
import { query, request } from "./api";
import { useCommand, useResource } from "./hooks";
import { Alert, Badge, Button, Empty, HeaderCard, LoadingState, Pager } from "./components/ui";
import { AlbumArt, AlbumCards, Shelf, libraryLink, songCount } from "./LibraryCards";
import { LibraryIndex } from "./LibraryIndex";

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

/** Shows nothing after a good scan. The Library scans page has the details. */
export function ScanStatus({
  coverage,
}: {
  coverage: Pick<LibraryCoverage, "coverage" | "observed_at" | "last_error">;
}) {
  if (coverage.coverage === "complete" && coverage.observed_at !== null && !coverage.last_error)
    return null;
  return (
    <p className="warning">
      The last scan is incomplete or had a problem. Some music can be missing here.{" "}
      <a href="#/library-scans">Check Library scans</a>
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
      {work.data?.last_error && <p className="warning">{work.data.last_error}</p>}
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
      {coverage.data?.folder_error && <p className="warning">{coverage.data.folder_error}</p>}
    </section>
  );
}

export function LibraryFileDetails({
  location,
  entry,
  revision = 0,
}: {
  location: number;
  entry: number;
  revision?: number;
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
  return (
    <section>
      <Alert error={file.error} />
      <Button variant="secondary" disabled={file.loading} onClick={file.refresh}>
        Reload saved file details
      </Button>
      {file.loading && <p role="status">Reading saved file details…</p>}
      {file.data && (
        <>
          <h3>{file.data.relative_path}</h3>
          {Boolean(file.error) && (
            <p className="warning">Showing an older saved response. It is not current evidence.</p>
          )}
          <p>
            <Badge>{metadata?.status}</Badge> ·{" "}
            {file.data.present
              ? "Present in saved observation"
              : "Not present in the last complete observation"}
          </p>
          <p>
            Observed:{" "}
            {file.data.observed_at === null
              ? "Unknown"
              : new Date(file.data.observed_at * 1000).toLocaleString()}
          </p>
          {metadata?.error && <p className="warning">{metadata.error}</p>}
          <dl className="library-details">
            <dt>Title tag</dt>
            <dd>{tags?.title ?? "Unknown"}</dd>
            <dt>Track artists</dt>
            <dd>{tags?.artists.join("; ") || "Unknown"}</dd>
            <dt>Album artists</dt>
            <dd>{tags?.album_artists.join("; ") || "Unknown"}</dd>
            <dt>Album tag</dt>
            <dd>{tags?.album ?? "Unknown"}</dd>
            <dt>Date</dt>
            <dd>{tags?.date ?? "Unknown"}</dd>
            <dt>Track / total</dt>
            <dd>{tags?.track ?? "Unknown"}</dd>
            <dt>Disc / total</dt>
            <dd>{tags?.disc ?? "Unknown"}</dd>
            <dt>Format</dt>
            <dd>{audio?.format ?? "Not inspected as audio"}</dd>
            <dt>Sample rate</dt>
            <dd>{audio?.sample_rate ? `${audio.sample_rate} Hz` : "Unknown"}</dd>
            <dt>Channels</dt>
            <dd>{audio?.channels ?? "Unknown"}</dd>
            <dt>Bits per sample</dt>
            <dd>{audio?.bits_per_sample ?? "Unknown"}</dd>
            <dt>Header bitrate</dt>
            <dd>
              {audio?.bitrate_kbps
                ? `${audio.bitrate_kbps} kbps; not a whole-file CBR check`
                : "Unknown"}
            </dd>
            <dt>Header duration</dt>
            <dd>{audio?.duration_ms === null ? "Unknown" : `${audio?.duration_ms} ms`}</dd>
            <dt>Embedded cover</dt>
            <dd>{tags?.embedded_cover ? "Observed; not extracted" : "Not observed"}</dd>
            <dt>Size</dt>
            <dd>{metadata?.size === null ? "Unknown" : `${metadata?.size} bytes`}</dd>
          </dl>
          {tags &&
            Object.entries(tags.identifiers).map(([key, values]) => (
              <p key={key}>
                {key}: {values?.join("; ")}
              </p>
            ))}
          <p className="muted">
            Tags and header properties do not prove an exact edition, full audio integrity or
            acquisition eligibility.
          </p>
          {metadata?.status === "asset" && /\.jpe?g$/i.test(file.data.relative_path) && (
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
    </section>
  );
}

// Disc, then track; a tag such as "3/12" sorts by its first number.
function order(left: LibraryFile, right: LibraryFile): number {
  const number = (tag: string | null, missing: number) => parseInt(tag ?? "", 10) || missing;
  return (
    number(left.metadata.tags.disc, 1) - number(right.metadata.tags.disc, 1) ||
    number(left.metadata.tags.track, 999) - number(right.metadata.tags.track, 999)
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
  const [pages, setPages] = useState([0]);
  const after = pages.at(-1) ?? 0;
  const result = useResource(
    (signal) =>
      request<LibraryFile[]>(
        `/api/locations/${location}/library/albums/${album}/${assets ? "assets" : "files"}?${query({ after, limit: 50 })}`,
        { signal },
      ),
    `${location}:${album}:${assets}:${after}:${revision}`,
  );
  return (
    <>
      <Alert error={result.error} />
      {result.loading && <LoadingState label="Reading saved files…" />}
      {Boolean(result.error) && result.data && (
        <p className="warning">Showing an older saved file list.</p>
      )}
      {assets ? (
        result.data?.map((file) => (
          <div className="list-row" key={file.id}>
            <a href={libraryLink(location, { view: "file", entry: file.id })}>
              {file.relative_path}
            </a>
            <Badge>{file.metadata.status}</Badge>
          </div>
        ))
      ) : (
        <ol className="folder-list">
          {/* shortcut: sorts one page of 50; albums with more songs need server order. */}
          {result.data?.toSorted(order).map((file) => (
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
      {!result.loading && !result.error && result.data?.length === 0 && (
        <Empty>No indexed files on this page.</Empty>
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
  const title = entry
    ? "Library file"
    : album
      ? "Album"
      : artist
        ? (artistName ?? "Artist")
        : artists
          ? "Artists"
          : "Albums";
  const refresh = (
    <Button
      variant="secondary"
      disabled={result.loading || selected.loading || selectedArtist.loading || coverage.loading}
      onClick={() => {
        result.refresh();
        selected.refresh();
        selectedArtist.refresh();
        coverage.refresh();
        setRevision((value) => value + 1);
      }}
    >
      Refresh
    </Button>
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
              <a href={`#/search?${query({ q: `${current.artist} ${current.title}` })}`}>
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
              <a href={`#/search?${query({ q: artistName })}`}>Find this artist in Music catalog</a>
            )}
            {refresh}
          </div>
        </header>
      )}
      <Alert error={failed} />
      {Boolean(failed) && (
        <p className="warning">
          Retained responses are older saved evidence. Reload before using them as current
          information.
        </p>
      )}
      {coverage.data && <ScanStatus coverage={coverage.data} />}
      {entry ? (
        <HeaderCard title="File details">
          <LibraryFileDetails
            key={`${location}:${entry}`}
            location={location}
            entry={entry}
            revision={revision}
          />
        </HeaderCard>
      ) : album ? (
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
