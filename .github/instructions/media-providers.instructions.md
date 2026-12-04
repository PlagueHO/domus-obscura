---
applyTo: "crates/domus/**/*.rs"
---

# Media and provider invariants

## Provider requests

- Require the durable single-use CatalogPermit for every MusicBrainz HTTP request.
- Use that same catalog budget for each CAA redirect hop. Keep exact listing membership, release, archive item and filename bindings. Never follow arbitrary artwork URLs or HTTP downgrades.
- Keep provider edit approval separate from user approval and rights decisions. Transport hashes do not prove valid images; retain strict normalization.
- Keep its OS lock through response persistence. Use saved intervals and monotonic clocks for provider backoff, not wall-clock deadlines.
- Preserve longer provider backoff. Never automatically clear an unsupported retry pause.
- Route image retrieval through ImageService and bounded ImageProcessor work. Recheck fresh exact-release evidence and frozen processing options before persistence.

## Acquisition and staging

- Bind new acquisition to a validated, frozen provider snapshot. Keep legacy receipts possible.
- Keep multi-album plan writes atomic. Require separate approval for each album.
- Commit transfer intent before submission. Never reset an uncertain submission on reclaim.
- Keep peer paths out of filesystem APIs.
- Keep the staging root's OS lock alive through every staged-file operation. Never replace a live owner marker.
- Check permissions on the actual no-follow handle. Require a sealed input receipt after exact stream completion.
- Verify interrupted outputs without rewriting them. Keep partial or different files unchanged and return an error.
- Recheck approvals before new effects. Preserve receipts for already-submitted work when index observations change.
- Bind artwork approval to the exact JPEG preview and plan version. Never infer user approval from CAA edit approval.
- Require the approved cover before new normalization effects and final handoff. Preserve legacy receipts without inventing approval.

## Audio and image output

- Check every MP3 audio frame against the frozen audio profile and require complete decoding. Legacy MP3 plans still require exactly 320 kbps CBR. VBR requires observed audio-frame bitrate variation, not a preset or average-bitrate claim. Keep the optional first metadata frame separate; never substitute average or advertised bitrate.
- Independently check FLAC coding boundaries, reconstructed sample ranges and frame CRCs before decoding. Require a supplied MD5 to match; keep an absent MD5 explicitly unverified.
- Write fresh metadata only to empty private staging. Derive required tags from the frozen exact release. Apply only the frozen Genre, Composer, Comment and Copyright policy; Retain needs validated source text and exact album review approval. Preserve encoded audio, bind the full input hash and verify the complete written output before saving a receipt. Never copy arbitrary source frames.
- Keep JPEG container checks and warning-free native decoding together. Never accept a repaired image or remove the scan, coding, color and allocation limits.
