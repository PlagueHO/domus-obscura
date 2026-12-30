import { useEffect, useState } from "react";
import type { LibraryAlbum } from "../src/generated/LibraryAlbum";
import type { LibraryIndexPage } from "../src/generated/LibraryIndexPage";
import type { LibraryLetter } from "../src/generated/LibraryLetter";
import { query, request } from "./api";
import { useResource } from "./hooks";
import { Alert, Empty, LoadingState, Pager } from "./components/ui";
import { AlbumCards, ArtistCard, Shelf } from "./LibraryCards";

const PAGE = 50;
/** Lists up to this size show as one block without the letter selector. */
const UNINDEXED = 24;
const LETTERS = ["#", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

function letterName(letter: string): string {
  if (letter === "#") return "Numbers and symbols";
  return letter === "Other" ? "Other letters" : letter;
}

/** The server counts letters in name order, so the counts before a letter give its first row. */
function letterRanges(letters: LibraryLetter[]) {
  let end = 0;
  return letters.map((item) => {
    const start = end;
    end += item.count;
    return { letter: item.letter, start };
  });
}

/** The page and counts share a snapshot, so the row positions give the correct letter. */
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
  const [selection, setSelection] = useState<{ offset: number; letter?: string }>({ offset: 0 });
  const [target, setTarget] = useState<string>();
  const { offset: requestedOffset, letter } = selection;
  const parameters = query(
    letter
      ? { kind, offset: requestedOffset, letter, limit: PAGE }
      : { kind, offset: requestedOffset, limit: PAGE },
  );
  const page = useResource(
    (signal) =>
      request<LibraryIndexPage>(`/api/locations/${location}/library/index?${parameters}`, {
        signal,
      }),
    `${location}:${parameters}:${revision}`,
  );
  const data = page.error ? undefined : page.data;
  const counts = data?.letters ?? [];
  const offset = data?.offset ?? 0;
  const total = counts.reduce((sum, item) => sum + item.count, 0);
  const groups = data ? groupByLetter(data.items, counts, offset) : [];

  useEffect(() => {
    if (!target || (!data && !page.error)) return;
    const heading = document.getElementById(`library-letter-${target}`);
    heading?.scrollIntoView?.({ block: "start" });
    heading?.focus({ preventScroll: true });
    setTarget(undefined);
  }, [target, data, page.error]);

  const jump = (letter: string) => {
    setSelection({ offset, letter });
    setTarget(letter);
  };
  const rail = counts.some((item) => item.letter === "Other") ? [...LETTERS, "Other"] : LETTERS;
  // A short list needs no letter groups. The selector stays while a jump loads.
  const indexed = data ? total > UNINDEXED : Boolean(letter || requestedOffset);
  const sections = indexed ? groups : data?.items.length ? [{ letter: "", items: data.items }] : [];

  return (
    <Shelf
      title={artists ? "All artists" : "All albums"}
      icon={artists ? "account" : "disc"}
      tone={artists ? "coral" : "violet"}
      wrap
    >
      <Alert error={page.error} />
      <div className="letter-index">
        <div>
          {page.loading && <LoadingState label={`Reading ${kind}…`} />}
          {data && selection.letter && !counts.some((item) => item.letter === selection.letter) && (
            <p className="muted" role="status">
              No indexed {kind} in the {letterName(selection.letter)} group.
            </p>
          )}
          {sections.map((group) => (
            <section
              key={group.letter}
              className={`shelf shelf-wrap ${artists ? "shelf-spotlight" : "shelf-ledge"}`}
              aria-labelledby={group.letter ? `library-letter-${group.letter}` : undefined}
            >
              {group.letter && (
                <h3
                  id={`library-letter-${group.letter}`}
                  className="letter-heading"
                  tabIndex={-1}
                  aria-label={letterName(group.letter)}
                >
                  <span className="shelf-icon">{group.letter}</span>
                </h3>
              )}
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
          {data?.items.length === 0 && (
            <Empty>
              No indexed {kind} on this page. Missing tags or incomplete coverage can hide matches;
              use Folders to inspect files.
            </Empty>
          )}
          {(offset > 0 || offset + PAGE < total) && (
            <Pager
              busy={page.loading || Boolean(page.error)}
              previous={
                offset > 0 ? () => setSelection({ offset: Math.max(offset - PAGE, 0) }) : undefined
              }
              next={
                offset + PAGE < total ? () => setSelection({ offset: offset + PAGE }) : undefined
              }
            />
          )}
        </div>
        {indexed && (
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
        )}
      </div>
    </Shelf>
  );
}
