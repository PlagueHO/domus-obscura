ALTER TABLE library_metadata ADD COLUMN title_key TEXT;

CREATE INDEX library_artist_search
ON library_artists(location_id,name_key COLLATE NOCASE,id)
WHERE file_count>0;

CREATE INDEX library_album_search
ON library_albums(location_id,title_key COLLATE NOCASE,id)
WHERE file_count>0;

CREATE INDEX library_track_search
ON library_metadata(location_id,title_key COLLATE NOCASE,entry_id)
WHERE active=1 AND title_key IS NOT NULL;
