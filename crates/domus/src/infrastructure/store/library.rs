use super::{ScanClaim, Store};
use crate::domain::library::{
    LibraryAlbum, LibraryArtist, LibraryCoverage, LibraryFile, LibraryIndexItem, LibraryIndexKind,
    LibraryIndexPage, LibraryLetter, LibraryLetters, LibraryMatch, LibraryMatchQuery,
    LibraryMatches, LibraryMetadata, LibrarySummary, LibraryTrackPage, library_key,
};
use crate::domain::{LibraryPath, Page};
use crate::{Error, Result};
use rusqlite::{Connection, OptionalExtension, params};

pub(super) fn save_metadata(
    connection: &Connection,
    claim: &ScanClaim,
    path: &LibraryPath,
    metadata: &LibraryMetadata,
) -> Result<()> {
    let title_key = metadata
        .tags
        .title
        .as_deref()
        .filter(|_| metadata.status == "tagged")
        .map(library_key);
    let artist = if metadata.tags.album_artists.is_empty() {
        &metadata.tags.artists
    } else {
        &metadata.tags.album_artists
    };
    let name = artist.join("; ");
    let artist_id = if metadata.status == "tagged" && !name.trim().is_empty() {
        connection.execute(
            "INSERT INTO library_artists(location_id,name_key,name) VALUES (?1,?2,?3)
             ON CONFLICT(location_id,name_key) DO NOTHING",
            params![claim.location, library_key(&name), name],
        )?;
        Some(connection.query_row(
            "SELECT id FROM library_artists WHERE location_id=?1 AND name_key=?2",
            params![claim.location, library_key(&name)],
            |row| row.get::<_, i64>(0),
        )?)
    } else {
        None
    };
    let album_id = if let (Some(artist), Some(album)) = (artist_id, &metadata.tags.album) {
        connection.execute(
            "INSERT INTO library_albums(location_id,artist_id,title_key,title,folder)
             VALUES (?1,?2,?3,?4,?5) ON CONFLICT DO NOTHING",
            params![
                claim.location,
                artist,
                library_key(album),
                album,
                path.parent()
            ],
        )?;
        Some(connection.query_row(
            "SELECT id FROM library_albums
             WHERE location_id=?1 AND artist_id=?2 AND title_key=?3 AND folder=?4",
            params![claim.location, artist, library_key(album), path.parent()],
            |row| row.get::<_, i64>(0),
        )?)
    } else {
        None
    };
    connection.execute(
        "INSERT INTO library_metadata(entry_id,location_id,scan_id,body,status,active,artist_id,album_id,title_key)
         SELECT id,location_id,scan_id,?4,?5,1,?6,?7,?8 FROM entries
         WHERE location_id=?1 AND relative_path=?2 AND scan_id=?3 AND kind='file' AND present=1
         ON CONFLICT(entry_id) DO UPDATE SET scan_id=excluded.scan_id,body=excluded.body,
         status=excluded.status,active=1,artist_id=excluded.artist_id,album_id=excluded.album_id,
         title_key=excluded.title_key,
         observed_at=unixepoch(),profile=1",
        params![claim.location, path.as_str(), claim.id, serde_json::to_string(metadata)?,
            metadata.status, artist_id, album_id, title_key],
    )?;
    Ok(())
}

fn album_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<LibraryAlbum> {
    Ok(LibraryAlbum {
        id: row.get(0)?,
        artist_id: row.get(1)?,
        artist: row.get(2)?,
        title: row.get(3)?,
        folder: row.get(4)?,
        file_count: row.get(5)?,
        cover: row.get(6)?,
    })
}

fn file_row(row: &rusqlite::Row<'_>) -> Result<LibraryFile> {
    let body: Option<String> = row.get(6)?;
    let mut metadata = match body {
        Some(body) => serde_json::from_str::<LibraryMetadata>(&body)?,
        None => LibraryMetadata {
            status: "unobserved".into(),
            ..Default::default()
        },
    };
    let active: Option<bool> = row.get(7)?;
    if active == Some(false) {
        metadata = LibraryMetadata {
            status: "stale".into(),
            error: Some("saved metadata no longer matches the current entry observation".into()),
            ..Default::default()
        };
    }
    Ok(LibraryFile {
        id: row.get(0)?,
        relative_path: row.get(1)?,
        present: row.get(2)?,
        scan_id: row.get(3)?,
        observed_at: row.get(4)?,
        metadata: LibraryMetadata {
            size: row.get(5)?,
            ..metadata
        },
    })
}

const FILE_COLUMNS: &str =
    "e.id,e.relative_path,e.present,e.scan_id,m.observed_at,e.size,m.body,m.active";
// shortcut: a folder that holds several albums shares one cover; embedded art is not used.
const ALBUM_COLUMNS: &str = "a.id,a.artist_id,r.name,a.title,a.folder,a.file_count,
    (SELECT c.id FROM entries c JOIN library_metadata i ON i.entry_id=c.id
     WHERE c.location_id=a.location_id AND c.parent_path=a.folder AND c.kind='file'
       AND c.present=1 AND c.size<=8388608 AND i.active=1 AND i.status='asset'
       AND (c.relative_path LIKE '%.jpg' OR c.relative_path LIKE '%.jpeg')
     ORDER BY NOT (c.relative_path LIKE '%cover.jpg' OR c.relative_path LIKE '%folder.jpg'
       OR c.relative_path LIKE '%front.jpg'), c.id LIMIT 1)";
const RECENT_ITEMS: u16 = 12;

impl Store {
    pub fn library_summary(&self, location: i64) -> Result<LibrarySummary> {
        self.location(location)?;
        let (artists, albums, songs) = self.connection.query_row(
            "SELECT
               (SELECT count(*) FROM library_artists WHERE location_id=?1 AND file_count>0),
               (SELECT count(*) FROM library_albums WHERE location_id=?1 AND file_count>0),
               (SELECT count(*) FROM library_metadata
                WHERE location_id=?1 AND active=1 AND status='tagged')",
            [location],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )?;
        let recent_artists = self
            .connection
            .prepare_cached(
                "SELECT id,name,file_count FROM library_artists
                 WHERE location_id=?1 AND file_count>0 ORDER BY id DESC LIMIT ?2",
            )?
            .query_map(params![location, RECENT_ITEMS], |row| {
                Ok(LibraryArtist {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    file_count: row.get(2)?,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        let recent_albums = self
            .connection
            .prepare_cached(&format!(
                "SELECT {ALBUM_COLUMNS} FROM library_albums a JOIN library_artists r
                 ON r.id=a.artist_id
                 WHERE a.location_id=?1 AND a.file_count>0 ORDER BY a.id DESC LIMIT ?2"
            ))?
            .query_map(params![location, RECENT_ITEMS], album_row)?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(LibrarySummary {
            artists,
            albums,
            songs,
            recent_artists,
            recent_albums,
        })
    }

    pub fn library_search_artists(
        &self,
        location: i64,
        query: &str,
        page: Page,
    ) -> Result<Vec<LibraryArtist>> {
        self.location(location)?;
        let pattern = library_search_pattern(query)?;
        Ok(self
            .connection
            .prepare_cached(
                r"SELECT id,name,file_count FROM library_artists
                  WHERE location_id=?1 AND file_count>0 AND id>?2
                    AND name_key LIKE ?3 ESCAPE '\'
                  ORDER BY id LIMIT ?4",
            )?
            .query_map(
                params![location, page.after(), pattern, page.limit()],
                |row| {
                    Ok(LibraryArtist {
                        id: row.get(0)?,
                        name: row.get(1)?,
                        file_count: row.get(2)?,
                    })
                },
            )?
            .collect::<std::result::Result<Vec<_>, _>>()?)
    }

    pub fn library_search_albums(
        &self,
        location: i64,
        query: &str,
        page: Page,
    ) -> Result<Vec<LibraryAlbum>> {
        self.location(location)?;
        let pattern = library_search_pattern(query)?;
        Ok(self
            .connection
            .prepare_cached(&format!(
                r"SELECT {ALBUM_COLUMNS} FROM library_albums a JOIN library_artists r
                  ON r.id=a.artist_id
                  WHERE a.location_id=?1 AND a.file_count>0 AND a.id>?2
                    AND a.title_key LIKE ?3 ESCAPE '\'
                  ORDER BY a.id LIMIT ?4"
            ))?
            .query_map(
                params![location, page.after(), pattern, page.limit()],
                album_row,
            )?
            .collect::<std::result::Result<Vec<_>, _>>()?)
    }

    pub fn library_search_tracks(
        &self,
        location: i64,
        query: &str,
        page: Page,
    ) -> Result<Vec<LibraryFile>> {
        self.location(location)?;
        let pattern = library_search_pattern(query)?;
        self.connection
            .prepare_cached(&format!(
                "SELECT {FILE_COLUMNS} FROM library_metadata m JOIN entries e ON e.id=m.entry_id
                  WHERE m.location_id=?1 AND m.entry_id>?2 AND m.active=1 AND m.title_key IS NOT NULL
                    AND m.title_key LIKE ?3 ESCAPE '\\'
                  ORDER BY m.entry_id LIMIT ?4"
            ))?
            .query_map(
                params![location, page.after(), pattern, page.limit()],
                |row| Ok(file_row(row)),
            )?
            .map(|row| row.map_err(Error::from).and_then(|row| row))
            .collect()
    }

    pub fn library_artists(&self, location: i64, page: Page) -> Result<Vec<LibraryArtist>> {
        self.location(location)?;
        Ok(self
            .connection
            .prepare_cached(
                "SELECT id,name,file_count FROM library_artists
             WHERE location_id=?1 AND file_count>0 AND id>?2 ORDER BY id LIMIT ?3",
            )?
            .query_map(params![location, page.after(), page.limit()], |row| {
                Ok(LibraryArtist {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    file_count: row.get(2)?,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?)
    }

    pub fn library_artist(&self, location: i64, artist: i64) -> Result<LibraryArtist> {
        self.location(location)?;
        self.connection
            .query_row(
                "SELECT id,name,file_count FROM library_artists
             WHERE location_id=?1 AND id=?2 AND file_count>0",
                params![location, artist],
                |row| {
                    Ok(LibraryArtist {
                        id: row.get(0)?,
                        name: row.get(1)?,
                        file_count: row.get(2)?,
                    })
                },
            )
            .map_err(Error::from)
    }

    pub fn library_albums(
        &self,
        location: i64,
        artist: Option<i64>,
        page: Page,
    ) -> Result<Vec<LibraryAlbum>> {
        self.location(location)?;
        if let Some(artist) = artist {
            self.connection.query_row(
                "SELECT id FROM library_artists WHERE location_id=?1 AND id=?2",
                params![location, artist],
                |row| row.get::<_, i64>(0),
            )?;
        }
        let filter = if artist.is_some() {
            " AND a.artist_id=?4"
        } else {
            " AND ?4 IS NULL"
        };
        Ok(self
            .connection
            .prepare_cached(&format!(
            "SELECT {ALBUM_COLUMNS} FROM library_albums a JOIN library_artists r ON r.id=a.artist_id
             WHERE a.location_id=?1 AND a.file_count>0 AND a.id>?2{filter} ORDER BY a.id LIMIT ?3"
        ))?
            .query_map(
                params![location, page.after(), page.limit(), artist],
                album_row,
            )?
            .collect::<std::result::Result<Vec<_>, _>>()?)
    }

    /// Artists in name order. `page.after()` is the number of rows to skip.
    pub fn library_artists_by_name(&self, location: i64, page: Page) -> Result<Vec<LibraryArtist>> {
        self.location(location)?;
        Ok(self
            .connection
            .prepare_cached(
                "SELECT id,name,file_count FROM library_artists
                 WHERE location_id=?1 AND file_count>0
                 ORDER BY name_key COLLATE NOCASE,id LIMIT ?3 OFFSET ?2",
            )?
            .query_map(params![location, page.after(), page.limit()], |row| {
                Ok(LibraryArtist {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    file_count: row.get(2)?,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?)
    }

    /// Albums in title order. `page.after()` is the number of rows to skip.
    pub fn library_albums_by_title(&self, location: i64, page: Page) -> Result<Vec<LibraryAlbum>> {
        self.location(location)?;
        // CROSS JOIN keeps the title index on the outer loop.
        Ok(self
            .connection
            .prepare_cached(&format!(
                "SELECT {ALBUM_COLUMNS} FROM library_albums a CROSS JOIN library_artists r
                 ON r.id=a.artist_id
                 WHERE a.location_id=?1 AND a.file_count>0
                 ORDER BY a.title_key COLLATE NOCASE,a.id LIMIT ?3 OFFSET ?2"
            ))?
            .query_map(params![location, page.after(), page.limit()], album_row)?
            .collect::<std::result::Result<Vec<_>, _>>()?)
    }

    pub fn library_letters(&self, location: i64) -> Result<LibraryLetters> {
        self.location(location)?;
        Ok(LibraryLetters {
            artists: self.letter_counts("library_artists", "name_key", location)?,
            albums: self.letter_counts("library_albums", "title_key", location)?,
        })
    }

    /// Resolve jumps and page bounds before reading rows in the same deferred read transaction.
    pub fn library_index(
        &self,
        location: i64,
        kind: LibraryIndexKind,
        page: Page,
        letter: Option<&str>,
    ) -> Result<LibraryIndexPage> {
        let snapshot = self.connection.unchecked_transaction()?;
        self.location(location)?;
        let letters = match kind {
            LibraryIndexKind::Artists => {
                self.letter_counts("library_artists", "name_key", location)?
            }
            LibraryIndexKind::Albums => {
                self.letter_counts("library_albums", "title_key", location)?
            }
        };
        let limit = i64::from(page.limit());
        let total: i64 = letters.iter().map(|bucket| bucket.count).sum();
        let offset = if let Some(letter) =
            letter.filter(|letter| letters.iter().any(|b| b.letter == *letter))
        {
            letters
                .iter()
                .take_while(|bucket| bucket.letter != letter)
                .map(|bucket| bucket.count)
                .sum()
        } else if page.after() >= total {
            (total - 1).max(0) / limit * limit
        } else {
            page.after()
        };
        let page = Page::new(offset, page.limit())?;
        let items = match kind {
            LibraryIndexKind::Artists => self
                .library_artists_by_name(location, page)?
                .into_iter()
                .map(LibraryIndexItem::Artist)
                .collect(),
            LibraryIndexKind::Albums => self
                .library_albums_by_title(location, page)?
                .into_iter()
                .map(LibraryIndexItem::Album)
                .collect(),
        };
        snapshot.commit()?;
        Ok(LibraryIndexPage {
            letters,
            offset,
            items,
        })
    }

    /// Each bucket is one contiguous range of the NOCASE name order.
    fn letter_counts(
        &self,
        table: &'static str,
        key: &'static str,
        location: i64,
    ) -> Result<Vec<LibraryLetter>> {
        Ok(self
            .connection
            .prepare_cached(&format!(
                "SELECT CASE WHEN {key} COLLATE NOCASE<'a' THEN '#'
                             WHEN {key} COLLATE NOCASE>='{{' THEN 'Other'
                             ELSE upper(substr({key},1,1)) END AS letter,count(*)
                 FROM {table} WHERE location_id=?1 AND file_count>0
                 GROUP BY letter ORDER BY min({key} COLLATE NOCASE)"
            ))?
            .query_map([location], |row| {
                Ok(LibraryLetter {
                    letter: row.get(0)?,
                    count: row.get(1)?,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?)
    }

    pub fn library_album(&self, location: i64, album: i64) -> Result<LibraryAlbum> {
        Ok(self.connection.query_row(
            &format!(
                "SELECT {ALBUM_COLUMNS} FROM library_albums a JOIN library_artists r
              ON r.id=a.artist_id WHERE a.location_id=?1 AND a.id=?2 AND a.file_count>0"
            ),
            params![location, album],
            album_row,
        )?)
    }

    pub fn library_file(&self, location: i64, entry: i64) -> Result<LibraryFile> {
        self.connection.query_row(
            &format!("SELECT {FILE_COLUMNS} FROM entries e LEFT JOIN library_metadata m ON m.entry_id=e.id
              WHERE e.location_id=?1 AND e.id=?2 AND e.kind='file'"),
            params![location,entry],
            |row| Ok(file_row(row)),
        )?
    }

    pub fn library_album_files(
        &self,
        location: i64,
        album: i64,
        page: Page,
    ) -> Result<Vec<LibraryFile>> {
        self.library_album(location, album)?;
        self.connection
            .prepare_cached(&format!(
                "SELECT {FILE_COLUMNS} FROM library_metadata m JOIN entries e ON e.id=m.entry_id
             WHERE m.location_id=?1 AND m.album_id=?2 AND m.active=1 AND m.entry_id>?3
             ORDER BY m.entry_id LIMIT ?4"
            ))?
            .query_map(
                params![location, album, page.after(), page.limit()],
                |row| Ok(file_row(row)),
            )?
            .map(|row| row.map_err(Error::from).and_then(|row| row))
            .collect()
    }

    /// Sort only the selected album's active tracks. The cursor holds the full sort key
    /// so the next page still works if a scan removes the previous page's last track.
    pub fn library_album_tracks(
        &self,
        location: i64,
        album: i64,
        cursor: Option<&str>,
        limit: u16,
    ) -> Result<LibraryTrackPage> {
        let limit = Page::new(0, limit)?.limit();
        let (disc, track, entry) = match cursor {
            None => (0, 0, 0),
            Some(cursor) => {
                let mut numbers = cursor.split(':').map(|value| value.parse::<i64>());
                match (
                    numbers.next(),
                    numbers.next(),
                    numbers.next(),
                    numbers.next(),
                ) {
                    (Some(Ok(disc)), Some(Ok(track)), Some(Ok(entry)), None)
                        if disc > 0 && track > 0 && entry > 0 =>
                    {
                        (disc, track, entry)
                    }
                    _ => return Err(Error::InvalidInput("invalid album track cursor".into())),
                }
            }
        };
        self.library_album(location, album)?;
        let mut statement = self.connection.prepare_cached(&format!(
            "WITH tracks AS (
                SELECT m.*,
                       max(0,coalesce(CAST(json_extract(body,'$.tags.disc') AS INTEGER),0)) AS disc,
                       max(0,coalesce(CAST(json_extract(body,'$.tags.track') AS INTEGER),0)) AS track
                FROM library_metadata m WHERE location_id=?1 AND album_id=?2 AND active=1
             )
             SELECT {FILE_COLUMNS},coalesce(nullif(disc,0),1),coalesce(nullif(track,0),999)
             FROM tracks m JOIN entries e ON e.id=m.entry_id
             WHERE (coalesce(nullif(disc,0),1),coalesce(nullif(track,0),999),m.entry_id)>(?3,?4,?5)
             ORDER BY 9,10,m.entry_id LIMIT ?6"
        ))?;
        let mut rows = statement.query(params![location, album, disc, track, entry, limit + 1])?;
        let mut items = Vec::new();
        let mut cursor = None;
        while let Some(row) = rows.next()? {
            let file = file_row(row)?;
            if items.len() + 1 == usize::from(limit) {
                cursor = Some((row.get::<_, i64>(8)?, row.get::<_, i64>(9)?, file.id));
            }
            items.push(file);
            if items.len() == usize::from(limit) {
                break;
            }
        }
        let next = match cursor {
            Some((disc, track, entry)) if rows.next()?.is_some() => {
                Some(format!("{disc}:{track}:{entry}"))
            }
            _ => None,
        };
        Ok(LibraryTrackPage { items, next })
    }

    /// Assets are saved direct-folder observations, not arbitrary file downloads.
    pub fn library_album_assets(
        &self,
        location: i64,
        album: i64,
        page: Page,
    ) -> Result<Vec<LibraryFile>> {
        let album = self.library_album(location, album)?;
        self.connection.prepare_cached(
            &format!("SELECT {FILE_COLUMNS} FROM entries e LEFT JOIN library_metadata m ON m.entry_id=e.id
             WHERE e.location_id=?1 AND e.parent_path=?2 AND e.kind='file' AND e.present=1 AND e.id>?3
             AND (m.status IN ('asset','unsupported') OR m.entry_id IS NULL)
             ORDER BY e.id LIMIT ?4"),
        )?.query_map(params![location,album.folder,page.after(),page.limit()], |row| Ok(file_row(row)))?
            .map(|row| row.map_err(Error::from).and_then(|row| row)).collect()
    }

    pub fn library_coverage(&self, location: i64, folder: &LibraryPath) -> Result<LibraryCoverage> {
        let root = self.location(location)?;
        let (files, issues, unobserved) = self.connection.query_row(
            "SELECT files,issues,total_files-files FROM library_metadata_counts WHERE location_id=?1",
            [location], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )?;
        let folder_state = self.connection.query_row(
            "SELECT state,observed_at,last_error FROM library_folder_observations WHERE location_id=?1 AND folder=?2",
            params![location,folder.as_str()],
            |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?)),
        ).optional()?;
        let (folder_state, folder_observed_at, folder_error) = folder_state
            .map_or((None, None, None), |(state, time, error)| {
                (Some(state), time, error)
            });
        Ok(LibraryCoverage {
            location_id: location,
            coverage: root.coverage,
            observed_at: root.observed_at,
            last_error: root.last_error,
            metadata_files: files,
            metadata_issues: issues,
            unobserved_files: unobserved,
            folder_state,
            folder_observed_at,
            folder_error,
        })
    }

    pub fn library_matches(
        &self,
        location: i64,
        queries: &[LibraryMatchQuery],
    ) -> Result<LibraryMatches> {
        if queries.is_empty()
            || queries.len() > 24
            || queries.iter().any(|q| {
                q.artist.trim().is_empty()
                    || q.artist.len() > 4096
                    || q.album.as_ref().is_some_and(|s| s.len() > 4096)
            })
        {
            return Err(Error::InvalidInput(
                "local matching requires 1 through 24 bounded artist/album queries".into(),
            ));
        }
        let coverage = self.library_coverage(location, &LibraryPath::parse("")?)?;
        let mut matches = Vec::with_capacity(queries.len());
        for (index, query) in queries.iter().enumerate() {
            let artist = self.connection.query_row(
                "SELECT id FROM library_artists WHERE location_id=?1 AND name_key=?2 AND file_count>0",
                params![location,library_key(&query.artist)], |row| row.get::<_,i64>(0),
            ).optional()?;
            let mut albums = Vec::new();
            if let (Some(artist), Some(title)) = (artist, &query.album) {
                albums = self
                    .connection
                    .prepare_cached(&format!(
                        "SELECT {ALBUM_COLUMNS} FROM library_albums a JOIN library_artists r
                     ON r.id=a.artist_id WHERE a.location_id=?1 AND a.artist_id=?2
                     AND a.title_key=?3 AND a.file_count>0 ORDER BY a.id LIMIT 50"
                    ))?
                    .query_map(params![location, artist, library_key(title)], album_row)?
                    .collect::<std::result::Result<Vec<_>, _>>()?;
            }
            matches.push(LibraryMatch {
                query_index: index,
                artist_id: artist,
                albums,
            });
        }
        Ok(LibraryMatches { coverage, matches })
    }
}

fn library_search_pattern(query: &str) -> Result<String> {
    let query = query.trim();
    if query.is_empty() || query.len() > 256 {
        return Err(Error::InvalidInput(
            "library search must contain 1 through 256 bytes".into(),
        ));
    }
    let mut pattern = String::new();
    for character in library_key(query).chars() {
        if matches!(character, '\\' | '%' | '_') {
            pattern.push('\\');
        }
        pattern.push(character);
    }
    pattern.push('%');
    Ok(pattern)
}
