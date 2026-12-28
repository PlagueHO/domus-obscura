import { useEffect, useState } from "react";
import type { LibraryAlbum } from "../src/generated/LibraryAlbum";
import type { LibraryArtist } from "../src/generated/LibraryArtist";
import type { LibraryLetter } from "../src/generated/LibraryLetter";
import type { LibraryLetters } from "../src/generated/LibraryLetters";
import { query, request } from "./api";
import { useResource } from "./hooks";
import { Alert, Empty, LoadingState, Pager } from "./components/ui";
import { AlbumCards, ArtistCard, Shelf } from "./LibraryCards";

const PAGE = 50;
const LETTERS = ["#", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

function letterName(letter: string): string {
  if (letter === "#") return "Numbers and symbols";
  return letter === "Other" ? "Other letters" : letter;
}

/** The server counts letters in name order, so the counts before a letter give its first row. */
export function letterRanges(letters: LibraryLetter[]) {
  let end = 0;
  return letters.map((item) => {
    const start = end;
    end += item.count;
    return { letter: item.letter, start, end };
  });
}

export function clampPageOffset(offset: number, total: number) {
  return Math.min(offset, Math.max(0, Math.floor((total - 1) / PAGE) * PAGE));
}

/** Splits one page into letters by row position. Rows are never dropped if the counts are old. */
export function groupByLetter<T>(items: T[], letters: LibraryLetter[], offset: number) {
  const ranges = letterRanges(letters);
  const groups: { letter: string; items: T[] }[] = [];
  items.forEach((item, index) => {
    const letter = ranges.findLast((range) => range.start <= offset + index)?.letter ?? "#";
    const group = groups.at(-1);
    if (group?.letter === letter) group.items.push(item);
    else groups.push({ letter, items: [item] });
  });
  return groups;
}

/** All artists or all albums in name order, with a letter selector that jumps across pages. */
export function LibraryIndex({
  location,
  artists,
  revision,
}: {
  location: number;
  artists: boolean;
  revision: number;
}) {
  const kind = artists ? "artists" : "albums";
  const [offset, setOffset] = useState(0);
  const [target, setTarget] = useState<string>();
  const letters = useResource(
    (signal) => request<LibraryLetters>(`/api/locations/${location}/library/letters`, { signal }),
    `${location}:letters:${revision}`,
  );
  const page = useResource(
    (signal) =>
      request<(LibraryArtist | LibraryAlbum)[]>(
        `/api/locations/${location}/library/${kind}?${query({ offset, limit: PAGE })}`,
        { signal },
      ),
    `${location}:${kind}:${offset}:${revision}`,
  );
  const counts = letters.data?.[kind] ?? [];
  const total = counts.reduce((sum, item) => sum + item.count, 0);
  const groups = letters.data && page.data ? groupByLetter(page.data, counts, offset) : [];
  const ready = groups.length > 0;
  const failed = letters.error || page.error;
  const busy = letters.loading || page.loading;

  useEffect(() => {
    if (!letters.loading && letters.data) {
      setOffset((current) => clampPageOffset(current, total));
    }
  }, [letters.data, letters.loading, total]);

  useEffect(() => {
    if (!target || !ready) return;
    const heading = document.getElementById(`library-letter-${target}`);
    heading?.scrollIntoView?.({ block: "start" });
    heading?.focus({ preventScroll: true });
    setTarget(undefined);
  }, [target, ready, offset]);

  const jump = (letter: string) => {
    const range = letterRanges(counts).find((item) => item.letter === letter);
    if (!range) return;
    const { start, end } = range;
    if (start < offset || end > offset + PAGE) setOffset(start);
    setTarget(letter);
  };
  const rail = counts.some((item) => item.letter === "Other") ? [...LETTERS, "Other"] : LETTERS;

  return (
    <Shelf
      title={artists ? "All artists" : "All albums"}
      icon={artists ? "account" : "disc"}
      tone={artists ? "coral" : "violet"}
      wrap
    >
      <Alert error={failed} />
      <div className="letter-index">
        <div>
          {busy && <LoadingState label={`Reading ${kind}…`} />}
          {groups.map((group) => (
            <section
              key={group.letter}
              className={`shelf shelf-wrap ${artists ? "shelf-spotlight" : "shelf-ledge"}`}
              aria-labelledby={`library-letter-${group.letter}`}
            >
              <h3
                id={`library-letter-${group.letter}`}
                className="letter-heading"
                tabIndex={-1}
                aria-label={letterName(group.letter)}
              >
                <span className="shelf-icon">{group.letter}</span>
              </h3>
              <div className="media-grid">
                {artists ? (
                  group.items.map(
                    (item) =>
                      "name" in item && (
                        <ArtistCard key={item.id} location={location} artist={item} />
                      ),
                  )
                ) : (
                  <AlbumCards location={location} albums={group.items as LibraryAlbum[]} />
                )}
              </div>
            </section>
          ))}
          {!busy && !failed && page.data?.length === 0 && (
            <Empty>
              No indexed {kind} on this page. Missing tags or incomplete coverage can hide matches;
              use Folders to inspect files.
            </Empty>
          )}
          {(offset > 0 || offset + PAGE < total) && (
            <Pager
              busy={busy || Boolean(failed)}
              previous={offset > 0 ? () => setOffset(Math.max(offset - PAGE, 0)) : undefined}
              next={offset + PAGE < total ? () => setOffset(offset + PAGE) : undefined}
            />
          )}
        </div>
        <nav className="letter-rail" aria-label="Jump to letter">
          {rail.map((letter) => (
            <button
              type="button"
              key={letter}
              disabled={!counts.some((item) => item.letter === letter)}
              aria-current={groups.some((group) => group.letter === letter) ? "true" : undefined}
              aria-label={letterName(letter)}
              title={letterName(letter)}
              onClick={() => jump(letter)}
            >
              {letter === "Other" ? "…" : letter}
            </button>
          ))}
        </nav>
      </div>
    </Shelf>
  );
}
