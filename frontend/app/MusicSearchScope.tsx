export type SearchScope = "artist" | "album" | "library";
export type MusicQuery = { scope: SearchScope; term: string };

function searchScope(value: string): SearchScope {
  return value === "album" || value === "library" ? value : "artist";
}

export function parseMusicQuery(value: string, scope: SearchScope): MusicQuery {
  const text = value.trim();
  const command = /^(artist|album|library):\s*/i.exec(text);
  if (!command?.[1]) return { scope, term: text };
  return { scope: searchScope(command[1].toLowerCase()), term: text.slice(command[0].length) };
}

export function musicSearchLink({ scope, term }: MusicQuery): string {
  const q = encodeURIComponent(term);
  if (scope === "library") return `#/library?q=${q}`;
  return scope === "album" ? `#/search?q=${q}&type=album` : `#/search?q=${q}`;
}

export function musicQueryFromRoute(route: string): MusicQuery | null {
  const [path, search] = route.split("?", 2);
  const params = new URLSearchParams(search);
  const term = params.get("q");
  if (!term) return null;
  const view = params.get("view");
  if (path === "/library" && (view === null || view === "explore"))
    return { scope: "library", term };
  if (path === "/search")
    return { scope: params.get("type") === "album" ? "album" : "artist", term };
  return null;
}

export function MusicSearchScope({
  value,
  onChange,
  onlineOnly = false,
}: {
  value: SearchScope;
  onChange: (scope: SearchScope) => void;
  onlineOnly?: boolean;
}) {
  return (
    <select
      className="music-search-scope"
      aria-label="Search type"
      value={value}
      onChange={(event) => onChange(searchScope(event.target.value))}
    >
      <option value="artist">Artist</option>
      <option value="album">Album</option>
      {!onlineOnly && <option value="library">Library</option>}
    </select>
  );
}
