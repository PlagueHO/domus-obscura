import { useEffect, useRef, useState, type ReactNode } from "react";
import type { LibraryAlbum } from "../src/generated/LibraryAlbum";
import type { LibraryArtist } from "../src/generated/LibraryArtist";
import { query } from "./api";
import { Button, Cover } from "./components/ui";
import { Icon, type IconName } from "./components/Media";

export type CardSize = "small" | "medium" | "large";
export type AlbumLook = "sleeve" | "poster" | "stack";
export type ArtistLook = "portrait" | "banner" | "chip";
export type Tone = "violet" | "coral" | "amber";

const tones: Tone[] = ["violet", "coral", "amber"];

/** A stable card colour for provider records, which have text identifiers. */
export function toneFor(id: string): Tone {
  return tones[Array.from(id).reduce((sum, char) => sum + char.charCodeAt(0), 0) % tones.length]!;
}

export function libraryLink(location: number, values: Record<string, string | number>) {
  return `#/library?${query({ location, ...values })}`;
}

export function plural(count: number, noun: string): string {
  return `${count.toLocaleString()} ${count === 1 ? noun : `${noun}s`}`;
}

export function songCount(count: number): string {
  return plural(count, "song");
}

export function coverUrl(location: number, file: number): string {
  return `/api/locations/${location}/library/files/${file}/preview`;
}

export function AlbumArt({ location, album }: { location: number; album: LibraryAlbum }) {
  const [failed, setFailed] = useState(false);
  return album.cover === null || failed ? (
    <Cover title={album.title} />
  ) : (
    <img
      className="cover-art"
      src={coverUrl(location, album.cover)}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

export function AlbumCard({
  location,
  album,
  showFolder = false,
  look = "sleeve",
  size = "medium",
  art,
}: {
  location: number;
  album: LibraryAlbum;
  showFolder?: boolean;
  look?: AlbumLook;
  size?: CardSize;
  /** Replaces the cover from the library, for examples without library files. */
  art?: ReactNode;
}) {
  return (
    <a
      className={`library-card album-${look} card-${size} tone-${tones[album.id % tones.length]}`}
      href={libraryLink(location, { view: "albums", album: album.id })}
    >
      <div className="album-art">
        {art ?? <AlbumArt key={`${location}:${album.cover}`} location={location} album={album} />}
      </div>
      <div className="card-text">
        <strong>{album.title}</strong>
        <span>{album.artist}</span>
        {showFolder && <span>Folder: {album.folder || "Top folder"}</span>}
        <small>{songCount(album.file_count)}</small>
      </div>
    </a>
  );
}

export function AlbumCards({ location, albums }: { location: number; albums: LibraryAlbum[] }) {
  const names = albums.map((album) => `${album.artist}\n${album.title}`);
  return albums.map((album, index) => (
    <AlbumCard
      key={album.id}
      location={location}
      album={album}
      showFolder={names.indexOf(names[index]!) !== names.lastIndexOf(names[index]!)}
    />
  ));
}

export function ArtistCard({
  location,
  artist,
  look = "portrait",
  size = "medium",
  href,
}: {
  location: number;
  artist: LibraryArtist;
  look?: ArtistLook;
  size?: CardSize;
  /** Replaces the link to the artist's albums in the library. */
  href?: string;
}) {
  return (
    <a
      className={`library-card artist-${look} card-${size} tone-${tones[artist.id % tones.length]}`}
      href={href ?? libraryLink(location, { view: "albums", artist: artist.id })}
    >
      <div className="monogram" aria-hidden="true">
        {Array.from(artist.name)[0]?.toLocaleUpperCase()}
      </div>
      <div className="card-text">
        <strong>{artist.name}</strong>
        <span>{songCount(artist.file_count)}</span>
      </div>
    </a>
  );
}

/** A large colored shortcut tile for a shelf. */
export function DoorCard({
  href,
  icon,
  tone,
  title,
  hint,
}: {
  href: string;
  icon: IconName;
  tone: Tone;
  title: string;
  hint: string;
}) {
  return (
    <a className={`door-card tone-${tone}`} href={href}>
      <Icon name={icon} />
      <strong>{title}</strong>
      <span>{hint}</span>
    </a>
  );
}

/**
 * A sideways row of cards. Scrolls by touch, trackpad, keyboard focus or the two buttons.
 * With `wrap`, the children make their own layout and the section grows downward.
 */
export function Shelf({
  title,
  icon,
  tone = "violet",
  look = "open",
  action,
  wrap = false,
  children,
}: {
  title: string;
  icon?: IconName;
  tone?: Tone;
  look?: "open" | "spotlight" | "ledge";
  action?: ReactNode;
  wrap?: boolean;
  children: ReactNode;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [scrollable, setScrollable] = useState(false);
  useEffect(() => {
    const row = track.current;
    if (!row || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setScrollable(row.scrollWidth > row.clientWidth));
    observer.observe(row);
    return () => observer.disconnect();
  }, [children]);
  const scroll = (direction: number) =>
    track.current?.scrollBy({ left: direction * track.current.clientWidth });
  return (
    <section
      className={`shelf shelf-${look} tone-${tone}${wrap ? " shelf-wrap" : ""}`}
      aria-label={title}
    >
      <header className="shelf-header">
        <h2>
          {icon && (
            <span className="shelf-icon">
              <Icon name={icon} />
            </span>
          )}
          {title}
        </h2>
        <div className="actions">
          {action}
          {scrollable && (
            <>
              <Button
                variant="secondary"
                className="round-action"
                aria-label={`Scroll ${title} back`}
                onClick={() => scroll(-1)}
              >
                <Icon name="back" />
              </Button>
              <Button
                variant="secondary"
                className="round-action"
                aria-label={`Scroll ${title} forward`}
                onClick={() => scroll(1)}
              >
                <Icon name="forward" />
              </Button>
            </>
          )}
        </div>
      </header>
      {wrap ? (
        children
      ) : (
        <div className="media-grid media-shelf-track" ref={track}>
          {children}
        </div>
      )}
    </section>
  );
}
