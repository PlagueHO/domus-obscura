# Product

## Delivery tracking

Issue #1 remains the approved V1 scope tracker. Its linked checklist separates
remaining delivery tasks, unresolved decisions and explicitly future work.
Merging the foundation does not complete or close that tracker. Future tag rules,
conversational integration and cross-core design are not V1 acceptance gates.
Use the issue templates for new work and preserve the confirmed requirements
below when closing individual delivery tasks.

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One configured user manages a personal music library from desktop and narrow-screen browsers. The library has more than 500,000 files across a main location and backup locations.

## Product Purpose

Domus Obscura makes complete-album acquisition clear, safe, and recoverable. The primary workflow finishes when the main library files are verified. Backup completion is tracked separately.

## Operating Context

Run the API and worker as separate Rust processes on the same Windows or Linux host. Keep shared SQLite state on local disk. Use manual installation and supervised services. Node.js is a build tool, not a production runtime.

Keep private application storage separate from media libraries. Use one private
application directory with overridable child folders as the default model.
Primary and backup libraries can use local folders, network file shares, or
other native filesystem locations. They are not restricted to the application
directory or local disk. Existing media need not move. Filesystem identity,
separation, approval, and recovery guarantees still apply. The
[storage layout](docs/storage-layout.md) records the agreed model and the details
that still need review.

Let the administrator set or change the primary library and add backup libraries
from System settings on the supervised host.
Require an exact folder review and confirmation only for unknown relationships. Apply selected storage settings
only after a coordinated API and worker stop and validation. Restart both with
the same saved configuration. Other host settings remain operator-managed.
Do not move media or automatically convert the previous primary to a backup.
Adding a backup does not change the primary. After activation, queue a scan for
each added or changed folder only. Keep scan failures separate from activation;
a failed or incomplete scan does not reverse a valid folder change.
Keep old location identities, indexed history, immutable plans, and receipts.
Library-folder changes save
one immutable batch and wait for unfinished work to finish. Allow new work while
waiting. At idle, close admission before coordinated activation. Failed, paused,
or interrupted work needs an explicit completion, cancellation, or recovery.
One Save applies primary changes and all backup additions and removals without a
separate restart. Add and Change use one dialog with a location, host Browse,
and Add or Update. Validate before adding a folder to the local draft.
Removal retires membership without deleting media, bindings, or history.
Re-adding a retired backup requires its unchanged native binding and restores
the same location identity and observations.

For folder browsing, Windows or Linux handles SMB/NFS access. Do not add a
separate adapter, certificate wizard, share credentials or mount management to
the picker. Browsing does not approve a share for library use.
Recognized host SMB/NFS locations can be bound as scan-only primary or backup
libraries. Require the existing identity and separation checks. Do not use
scan-only locations for acquisition, publication or recovery writes. Supported
local locations retain scan and write support.

Let the administrator save a Soulseek username and password from System settings.
Keep each credential version in a new private application file, outside SQLite
and Git. Save non-secret intent before file creation. Save immediately selects
the new account settings without editing host JSON or restarting components.
Allow Save while jobs, scans, or recovery work remain unfinished.
Show the selected username and a fixed password mask. Never return the password
or use the mask as a replacement. Keep both inputs visible after Save.
An untouched password retains its saved value, including for username-only edits.
Do not sign in, test a connection, enable acquisition, or enable sharing.
Each new client reads the current saved settings. An existing client keeps its
immutable credential reference for its connection, reconnects and in-flight work.
Explicit operator credential-file references remain unchanged.
Other host JSON fields stay operator-managed. Connection setup and consent to
plaintext Soulseek login remain separate operator actions.

Planned Docker distribution uses one Linux image for separate API and optional worker
containers on Windows Docker Desktop or Linux Docker Engine. Keep shared private
state on local Linux volumes. Preserve loopback guards and checked native roots.
Docker delivery and both host acceptance results are tracked separately in #66.

With no host configuration, start the real application in `single_user` mode
over direct loopback HTTP. Use the fixed `_anonymous` identity. Azure, DNS, TLS
and Entra are not setup requirements. Enable MusicBrainz search and metadata by
default. Keep other provider and worker services disabled until configured.

Let the administrator enable or disable MusicBrainz in System settings under
Music search. The setting controls artist and album search and album details.
It is enabled by default and respects the operator's read-only policy and host
provider restrictions. Existing provider requests can finish after a change.
When search is disabled, offer a link to Music search settings.

Secure mode is optional. Use Entra ID for one tenant/user pair in production.
Explicit local development uses `_anonymous` with a valid developer certificate
over direct loopback HTTPS. Missing or invalid secure configuration must fail;
never switch to anonymous HTTP after an authentication or TLS failure.
Multiple-user Entra authorization remains separate work.
Use MusicBrainz and Cover Art Archive for release metadata and artwork. Use
Soulseek for permitted complete-album transfers and explicitly configured
read-only sharing.

## Capabilities and Constraints

- Let the user choose the exact release and audio format for each album.
- Require a complete album from one peer.
- Default to MP3 320 kbps constant bitrate; allow FLAC.
- Preserve encoded audio without transcoding.
- Show names, tags, artwork, collisions, and replacement actions before approval.
- Retain replaced files until explicit recovery deletion.
- Require an explicit state-bound decision for restoration.
- Browse the primary library without modifying media. Backups are exact copies,
  not separate catalogs.
- Keep unknown coverage, offline observations, and pending backups visible.
- Keep questions and notifications in a persistent in-app inbox.
- Share Rust policy across worker, API, CLI, and local MCP adapters.
- Exclude playback, streaming, Plex integration, bulk cleanup, missing-track repair, multi-peer assembly, and runtime AI from V1.

## Connected Acquisition Recovery

The connected application has a paginated **Decisions** inbox. It retains pending
answers and saved answers whose jobs still await a recovery action. Question
details expose the actual artwork or pause-control relationship and current plan
state; prompt text is never used to select a recovery command. Saving an offered
answer and applying it are separate explicit actions. Both use the existing
version-bound, guarded backend commands. Neither starts a worker or a transfer.
Obsolete decisions are view-only.

The request page has a separate retained-album restore review for each
destination. It is not part of Library browsing or publication continuation.
Restore is available only after publication is complete at every destination.
A fresh preview verifies the retained original and the current files, with
filenames, sizes, and detailed hash evidence. Confirmation binds to this exact
state. Changed current files can be kept in recovery after a fresh preview and
approval; the retained original must still match its saved replacement review.
After restore starts, its approved state cannot change. Interrupted work checks
all saved folder positions before an explicit continuation. Restore failures
and destination-bound recovery questions remain visible across reloads without
changing the completed acquisition state. An answer alone does not approve or
move files. Destinations complete independently, without a cross-drive atomicity
guarantee. Historical publication receipts remain distinct from restore results.
The separate Recovery view lists journal-known retained versions, staged input,
normalization output and unfinished destination copies. It shows recorded logical
bytes, not a live filesystem allocation scan. A missing or offline item is not
reported as zero storage use. Request pages link to their filtered inventory.

After every required destination passes fresh verification, publication admits
automatic cleanup of its exact receipt-bound scratch. Backup-pending and failed
work keeps its retry input. Cleanup preserves approved evidence, durable receipts,
recovery folders, playback exports and unrelated files. Album completion and
cleanup completion are separate results. Interrupted cleanup needs explicit retry.

Deletion requires a fresh verified preview and separate irreversible confirmation
for one exact retained version at one destination. Approval binds the version,
root, directory, file identities and hashes, current album evidence and saved
state. Changed evidence blocks deletion. The journal preserves partial progress
and permits explicit continuation only with the same approval. Deletion intent
removes the restore option before any file is removed. Later restore-displaced
versions can be deleted, but restoring those versions remains separate work.

A safely paused, current, unanswered artwork question can use the request's
normal exact-JPEG preparation and approval interface. Answering requires the
approved cover; recovery rechecks its saved binding and transfer safety. Source
changes stay locked while paused. Generic questions without a supported browser
recovery action remain operator-controlled. A separate foreground production
worker now accepts bounded durable requests, with one acquisition pipeline and
one independent scan. Queue capacity is operator-controlled; requests can be
accepted offline. Interrupted requests recover from saved evidence. Failed work
and saved questions require explicit action. Source discovery remains
development-only. Windows SCM entry points and optional NSIS packaging reuse
these runtimes. Service setup is off by default; clone-and-run foreground use
does not require it. Linux candidate archives and restricted systemd units also
reuse these runtimes with manual setup and explicit readiness.
Native installed/reboot and complete Windows/Linux
acceptance remain open.

## System Configuration Form

The main host configuration file is operator-managed and read-only to
application components. Shared mutable output policy remains in SQLite.
See the [storage proposal](docs/storage-layout.md#main-configuration-ownership)
for the confirmed filename, defaults, coordinated restart, create-once setup,
and explicit fresh-setup policy. Host/startup settings belong in `config.json`;
shared administrator-controlled library policy remains in SQLite.
The configurable layout and external state binding remain incomplete.
Diagnostics shows redacted host configuration without host-edit controls.
Artwork size, accepted audio formats, preferred formats, quality priorities,
output templates and future tag rules are system-wide library policy, not
per-user preferences. All users share the same library. Only the system
administrator controls this policy. Do not add user-specific copies or overrides
of these settings.

The current production host authorizes one configured Entra tenant/object pair.
That identity controls administration; there is no general multi-user role model
yet. Explicit anonymous development access remains loopback-only and is not a
production administrator role. Before adding other production users, enforce
administrator-only system-setting writes in the backend. The read-only switch
is an additional operator restriction, not a replacement for authorization.

Show supported host and provider settings on Diagnostics with their configured states and
whether a change needs a process restart. Distinguish saved
configuration from the configuration currently active in each process. Never show
a saved change as active before it takes effect.

`system_settings_read_only` controls protected SQLite policy commands, not host
JSON ownership. It defaults to `true`. Each command checks both active and saved
policy. Only an operator can change it outside the UI. Host JSON remains
read-only even when this flag is `false`. Versioned shared-library output policy
remains in SQLite. Artist-photo bindings retain their separate guarded commands.
System settings is a route inside the main application, with its normal header
and navigation. Its cog opens shared output policy, account settings and library
folders. Folder cards show the primary/backup role, configured path and saved scan
status. Internal storage references stay in expandable safety details.
Registration offers only operator-selected folders and preserves native identity,
ancestry and overlap checks. Other folders and network shares need stopped,
validated operator setup first. Registration cannot create folders, move media,
replace existing roots or rebind legacy roots.

Editable primary-library paths use a Headless Tree folder dialog. Rust lists
local drives and bounded directory pages from retained, no-follow handles.
The browser never opens host or network files itself. Known private storage,
links and reparse points cannot be selected. A changed listing must be reloaded.
Selection only fills the path. Exact library inspection and approval remain required. Backup Save requests
automatic coordinated activation after blocking work finishes. Primary-library
activation remains a separate explicit action. Enter a Windows SMB share path or the absolute path
of a Linux SMB/NFS mount. Rust uses the application account's existing access.
The picker does not search for shares or grant a storage role.

At startup, check for a verified primary library and a saved shared output policy.
Show the setup wizard when either is missing or the primary is unavailable.
Backups and download providers are optional. An unavailable saved primary must be
restored, not replaced through the wizard. Failed setup reads remain errors.

The system output-settings API uses the existing immutable version history and rejects
stale versions. Existing plans keep their saved settings. Backend JSON changes
remain inactive until all components restart with the same validated file.

`ConfigurationService` owns backend JSON loading, inspection, validation, secret
merging for passive drafts, and revisions. Startup and API handlers use that service.
`GET /api/system/configuration` returns its immutable active startup snapshot and
a bounded, no-follow read of saved JSON. Secret-file paths and Entra identifiers
appear only as configured states. Both raw JSON revisions are hashed.

The read-only view covers the host, provider selections, optional cache and browser
assets, Entra configured states, TLS references, and acquisition settings.
`POST /api/system/configuration/validate` checks a draft without saving it.
`POST /api/system/configuration/sections/validate` checks selected draft sections.
`domus configuration-check <absolute-configuration-file>` validates saved JSON
without a listener. Validation reports errors and a failing exit status.
Normal authentication and development loopback/origin guards apply. Commands
require the exact Origin and CSRF header. A host without a configuration service
returns an explicit unavailable error.

Saved JSON remains inactive until coordinated restart. Changed JSON is unvalidated.
Startup checks remain required after passive validation. Validation can read local files, verify TLS, and query a
current-schema database. It does not migrate SQLite, create or bind roots, contact
providers, activate TLS, or start work. Referenced inputs can change after a check.
New cache or staging roots need separate operator setup.

Do not return saved passwords, tokens, private keys or other secret values to the
browser. Show only their configured state. Passive drafts use write-only
replacement instructions. Keep secret values out of logs, URLs and audit records.

Validate proposed changes with the same authoritative Rust rules used at startup.
Reject stale validation revisions. Never rewrite existing host JSON or create
configuration update locks or pending files from application commands.

Keep production authentication, guarded browser commands, TLS validation, native
root binding and other operational boundaries in force. A configuration edit must
not implicitly approve media work, rebind roots or change frozen plans, saved
settings versions, approvals or receipts. Identify restart-only changes and
changes that need a separate explicit operation.

Acceptance must cover safe viewing, valid and invalid passive drafts, redaction,
stale validation rejection and restart-required status. Host save and API-only
reload routes return `410 Gone` under either SQLite policy flag. They retain
normal browser command guards and cannot change files or the running host.

System configuration uses a sidebar within the normal application shell:
**Core application** contains General, Identity, TLS, and Storage/cache.
**Media > Music** contains Providers, Acquisition, Sharing, Output policy, and Library
roots. Other media categories can be added later; no Movies page is implemented.
The JSON storage format remains unchanged.

Sharing is a shared administrator policy. It defaults to None and also offers
All and Specific allowlist. Select only explicitly bound registered library
folders, with optional relative subfolders and public aliases. Sharing is
read-only and initially permits MP3, FLAC and JPEG. It uses the same account
session as acquisition. Resource limits are finite, validated and configurable.
Changing JSON never starts sharing or opens a listener. Stop all components,
edit and validate the file, then restart them. Listener address and port are
explicit; automatic port mapping remains disabled.

Keep operator-managed values and revision identifiers on the separate Diagnostics
page. Use a compact restart notice when saved backend changes need activation.
Use a section picker on narrow screens.

Typed section validation merges selected drafts with saved JSON in memory and
checks the complete candidate. It rejects duplicate or unknown sections and stale
whole-file revisions. It never saves the candidate. Music output saves retain their existing
immediate effect on new plans; existing plans retain frozen policy versions.
Library registration and scanning remain separate explicit operations.

**Refresh settings** reads saved JSON without activation. Stop the API and all
workers at safe boundaries before operator edits. Validate the file, then restart
all components with that file. Check active revisions and fresh worker
heartbeats. Managed certificate renewal and validated manual TLS material refresh
remain separate from host JSON activation.

## Future Conversational Workflow

The user requested a chat interface for album discovery, acquisition and library
checks. Example requests include "What are the 5 most recent albums from artist x",
"Get album x from y", "get those albums" and "Do I have any of these albums".
This interface is not implemented. The model/runtime integration and its relation
to the current V1 runtime-AI exclusion need a separate scope decision before
implementation. This direction does not add chat development to the first
local album test.

For that first test only, the user accepted the closest available complete
14-track Ramones source and an original placeholder cover. Exact pressing verification
remains unknown. This does not authorize silent edition substitution in the
production acquisition workflow.

## Service Contracts Independent of the UI

The user requires services to remain useful beyond the current browser workflow.
Treat the current UI as one client, not the service specification. Reuse the
existing in-process `application::services` contracts and `ServiceHost`; do not
introduce separate servers or a generic plugin framework for this requirement.

Each remote API integration must have a dedicated client type behind an interface
abstraction. In Rust, use a client struct and an application-owned trait at the
real I/O boundary. Reuse existing provider traits where they fit; do not add a
second interface with no distinct purpose. Alternate providers and test clients
must be replaceable through host registration, without changing callers.
Keep remote requests, protocol details, response parsing and transport limits
inside the client adapter. Keep workflow policy outside it. Use the shared cache
contract and normal provider budgets rather than per-client replacements.

Keep provider operations, application policy and transport adapters separate.
Discovery, metadata, artwork and source search must not require a browser page
or an acquisition plan merely because the current screen uses one. Keep approved
acquisition, preparation and publication behind their existing plan, permission,
claim and receipt checks. Reusable reads must never become a route around those
checks. Read services may still update bounded caches and provider budgets.

Use typed requests and results with explicit filters, limits, pagination,
provider-scoped IDs and capability information. Keep unsupported operations,
unknown metadata, partial results, provider errors and retry conditions visible.
Do not assume that every provider supports every filter. Share domain rules across
HTTP, CLI and future clients instead of implementing policy in React or handlers.
Keep credentials and native paths in trusted host configuration, not client tool
arguments. No public MCP endpoint is authorized by this requirement.

Separate administrator-controlled library defaults from explicit per-operation choices.
Per-album choices must stay within the system policy when accepted-format rules
are implemented; they must not become per-user policy overrides. Freeze effective
choices when creating an approved plan. Test service contracts without React and
test adapter mapping separately. Extend contracts compatibly where possible;
never silently reinterpret saved settings, approved plans or existing receipts.

## Shared Local Cache Service

The user requires one shared local cache service for provider adapters, APIs and
other application features. Do not build separate storage, expiry and eviction
implementations for each API client. Initial uses include album covers, artist
images and reusable provider responses.

The in-process cache contract and first file-based adapter are implemented.
`application::services::cache::Cache` has provider-scoped lookup, atomic storage,
invalidation and bounded expiry eviction. `infrastructure::cache::FileCache`
uses a separately reserved, private local root and holds one OS lock for each
complete operation. API and worker adapters can share that root. Schema 21
retains all existing native bindings and permits the
new cache root kind. An explicit `cache` setting in the HTTPS or read-service host
selects this adapter for MusicBrainz responses, CAA listings, original images and normalized JPEG
variants. There is no fallback to SQLite when this selected cache fails.
Configured source reads use the same exact-release cache. There is no new cache API or
automatic root creation. Hosts without `cache` retain legacy storage.

Use the simple file-based adapter behind the small in-process cache contract.
Keep callers independent of file layout so a later storage adapter can replace
the file implementation without changing provider or UI workflows. This is a
product requirement, not a new network service. Legacy hosts retain their
existing storage until an operator selects the shared cache.

Provide shared lookup, atomic storage, expiry, invalidation and bounded eviction.
Use provider-scoped logical keys and content digests, not caller-supplied native
paths. Keep cache files in application-owned local storage outside library roots.
Bound item sizes and total storage. Coordinate concurrent readers and writers;
never expose a partial write as a valid entry. Report misses, expired entries,
corruption and storage failures distinctly. Do not silently serve stale content.

Keep provider-specific freshness, HTTP validation and provenance rules in provider
adapters. Keep provider request budgets and backoff separate from cache storage;
every network request still needs its normal permit. Share cache mechanics, not
assumptions that all providers have the same policy. Do not add arbitrary URL
fetching, cache credentials or bypass image validation through the cache.

Keep evictable entries separate from immutable approved artwork evidence, exact
JPEG previews and acquisition receipts. Eviction must never remove evidence
required by an approved plan or recovery. Preserve existing evidence bindings,
freshness checks and provider limits when moving current caches to this service.
Test cache behavior independently of React and live providers.

## Tag Update, Retention and Removal Rules

Shared output settings configure Genre, Composer, Comment and Copyright for MP3
and FLAC. Each tag has an explicit Update, Retain or Remove action. Update uses
one fixed administrator-supplied value. Update and Remove can use Automatic or
Review mode. Retain always requires Review. All four default to Automatic Remove.
The existing release-derived tags and approved artwork stay locked.

Each new plan freezes its effective policy. Show fixed values, removal rules and
the review requirement before plan approval. Automatic rules execute under this
approval; they do not approve downloads, source selection, artwork or replacement.
Settings changes cannot alter saved plans or receipts. Legacy plans without tag
policy retain their original release-only behavior.

When any rule requires review, finish the sealed input transfers, then save an
exact per-track source/output snapshot and pause before normalization. One album
approval binds the complete manifest, plan, policy, source hashes and approved
cover. Applying that approval restores the validating state. Starting the worker
remains separate. Generic question answers cannot approve or resume tag work.
Automatic rules do not inspect discarded source text. The review labels these
source fields as not inspected, not absent.

Retain preserves decoded text without trimming, not original metadata bytes.
Accept one non-empty value per field within 4,096 UTF-8 bytes. Reject duplicates,
control characters, invalid encodings, unsupported variants and exceeded limits.
Missing fields remain absent. MP3 retention reads supported ID3v2.3/v2.4 fields;
it never falls back to ID3v1 or APE. Comment retention requires one comment with
an empty description and preserves its supported language code. FLAC uses
case-insensitive GENRE, COMPOSER, COMMENT and COPYRIGHT Vorbis field names.
Update comments use language `eng` and an empty description for MP3. Copyright
text must start with a four-digit year and a space.
The first release accepts unflagged ID3v2.3/v2.4 headers and frames, with Latin-1,
UTF-8 where permitted, or supported strict UTF-16 text. Flagged, compressed,
encrypted or ambiguous source metadata produces an explicit error when review
needs it. Metadata inspection is limited to 8 MiB and 1,024 entries.

Normalization still builds fresh metadata in private staging. It verifies the
resolved optional tags, required release metadata, exact cover and unchanged
encoded audio. Other source tags, ReplayGain, lyrics, ratings, arbitrary custom
fields, extra artwork and legacy containers are removed. Rule expressions,
per-track edits, extra formats and existing-library tag editing are not included.

## Image Size Setting and Cached Variants

The user requires an image-size setting with targets of 200 x 200, 400 x 400
(recommended) or 800 x 800 pixels. The album/artist image retrieval service must
produce the scaled variant before artwork is embedded in MP3 files or written
to the album folder. Album output settings now save one of these choices and
freeze it with each new plan. Configured shared-cache hosts retain the original
CAA image and reuse content-bound JPEG variants during preview preparation.
The application-owned `ImageService` now coordinates installed artwork retrieval
with a replaceable image-processing port. The HTTPS cover-download flow uses it.
Native processing uses bounded blocking work and the same strict normalizer and
variant cache as local/cache-only preparation. Persistence rechecks the exact
original, fresh CAA evidence, frozen target, processing profile and current plan.
The service does not approve images or add a new MCP tool. Artist-image provider
installation remains open. New settings recommend 400 x 400 pixels;
legacy settings without a saved size retain the previous 1200-pixel limit.

Treat the target as a bounding box. Preserve aspect ratio without cropping,
stretching or padding. Never enlarge an image. A square original can reach the
selected square size; a non-square or smaller original retains its proportions
and may produce smaller dimensions. Show the actual output dimensions.

The retrieval service must orchestrate original retrieval, strict validation,
color conversion and downscaling through the shared image-processing path.
Keep remote API clients focused on transport and provider details. Do not
duplicate resize logic in clients, UI components, MP3 writers or publication.
The same image-processing capability must be reusable for artist images when
an artist-image provider is installed.

Use the shared cache service to retain both the original image and scaled
variants. Bind each variant to the original content digest, target dimensions,
normalization version and all output-affecting choices, including any explicit
transparency background. Keep provider identity, provenance and freshness
bindings. Reuse a valid original to create another size without downloading it
again; do not reuse stale provider evidence as fresh acquisition authority.
Apply the same size, integrity and eviction limits to cached variants.

Freeze the selected target and processing version with each new plan and bind
approval to the exact resulting JPEG. Use the same approved bytes for embedded
artwork and `folder.jpg`. Settings changes must not silently replace existing
previews, approvals or receipts. A different target needs a new preview and
approval through a new plan version. Keep retained approved evidence separate
from evictable cached originals and variants.

Acceptance must cover all three targets, square and non-square originals,
smaller originals with no enlargement, cache reuse without another fetch,
variant-key separation and unchanged existing approvals. Verify that embedded
artwork and the folder image match the exact approved JPEG bytes.

## Planned System Audio Format and Quality Policy

The administrator controls accepted audio formats and quality options for the
shared library. These are system settings, not per-user preferences.
Use a multi-select for accepted format/bitrate combinations, plus one separate
preferred format/bitrate choice from that accepted set. An ordered list alone
does not satisfy this requirement. Include MP3 CBR, MP3 VBR, FLAC and M4A in the design. M4A is less preferred
by the user; recommend keeping it disabled by default. VBR is an encoding mode,
not a fixed bitrate. M4A is a container; distinguish AAC from lossless ALAC.

The System editor supports MP3 CBR at 128, 160, 192, 224, 256 and 320 kbps,
one MP3 VBR profile, and FLAC lossless. The preferred profile is a separate choice
inside the accepted set. FLAC has no fixed bitrate. MP3 VBR requires actual
audio-frame bitrate variation; it does not claim an encoder preset or an
average-bitrate target. MPEG-1 Layer III remains the supported MP3 variant.
Free-format MPEG and VBRI remain unsupported.

New settings still accept only MP3 320 CBR and FLAC by default and prefer
MP3 320 CBR. The administrator must explicitly accept additional profiles.
Legacy settings without an accepted set retain the two legacy choices, not all
new profiles. New plan preparation rejects profiles outside the saved accepted
set. New plans freeze the selected profile and audio-policy version. Existing
plans, source-review hashes and receipts retain their legacy behavior.
AAC and ALAC in M4A remain deferred and unavailable. Do not enable a new option
until source assessment, complete audio validation, metadata writing and output
verification support it without transcoding.

Use one Rust implementation of accepted and preferred format/quality policy.
Freeze the policy version and selected profile with each plan. Settings changes
must not change saved approvals. Recommend presenting a lower-priority match for
review, not starting it automatically. A different selected format requires a
new plan and approval; exact edition, complete single-peer album, source rights
and exact cover approval remain separate requirements.

Search may include extension terms such as `mp3`, `flac` or `m4a` as hints.
They are not typed suffix or bitrate filters in the current protocol request.
Always filter returned extensions and metadata locally. Group results by peer
and folder and assess the complete listing before ranking eligible sources under
the Edition Recommendation and Source-Ranking Policy below.
Missing bitrate or CBR/VBR metadata is unknown, not a match or a mismatch.
Keep partial searches and peer errors visible; a bounded search cannot prove
that the preferred quality is unavailable across the network.

## Edition Recommendation and Source-Ranking Policy

Issue #21 defines this V1 policy. The policy is approved; source-ranking runtime
implementation remains separate delivery work. This decision does not change
saved plans, approvals or receipts.

### Exact-edition selection

Show no edition recommendation star in V1. The user must select the exact
MusicBrainz release and review its ordered tracks. No edition is the default
recommendation. Provider order, release date, country, official status, artwork
and source availability do not establish a preferred pressing. These facts can
inform the user's choice, but must not create a star or select another edition.

Complete track mappings, filenames, advertised audio attributes and local-library
matches do not prove exact-edition identity. Keep source identity, actual encoding
and permitted-download evidence distinct.

### Source eligibility and order

Rank sources only for the exact edition and audio profile selected in the plan.
A candidate needs a complete folder listing from one peer and an unambiguous
mapping of every planned track. Do not rank individual search hits as eligible
sources before complete-folder assessment.

Known quality mismatches, missing or ambiguous tracks, unexpected audio,
unsupported files and other blocking assessment problems exclude a candidate
from the eligible list. Keep the candidate's rejection reasons visible. A failed
or incomplete folder read leaves eligibility unknown; it is not an eligible
source or proof that the album is absent. Never assemble an album from several
peers.

Use the following order for eligible sources:

| Evidence group              | Required evidence                                                                                                |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Matching advertised quality | Every planned track has a complete mapping and all advertised attributes required by the selected profile match. |
| Unknown advertised quality  | The mapping is complete, no known mismatch exists, and at least one required quality attribute is missing.       |

Missing bitrate or CBR/VBR attributes are unknown only when the selected profile
requires them. Do not require a fixed bitrate for FLAC. Advertised matches are
claims, not verified encoding. Neither group verifies the exact edition,
permission or actual audio quality.

Sources within one evidence group have equal rank. Use ascending peer username,
then folder identifier, only for stable display order. Do not label the first
tied source as better. Provider order, queue position, reported transfer speed,
filenames and local matches do not break a quality tie. Filename evidence can
support track mapping, but cannot prove a pressing or raise an eligible source's
rank.

Show partial-search limits and peer errors alongside the results. An empty
eligible list means no eligible source was found in the assessed results. It
does not prove network-wide unavailability.

### Audio policy, local matches and approvals

Accepted and preferred audio profiles remain shared administrator policy. Keep
other accepted profiles outside the selected plan's source ranking. Show them
in a separate alternatives list. Put the preferred profile first when it is an
alternative; all remaining accepted profiles have equal preference. Do not
invent a bitrate or format order among them. Apply the same source evidence
groups within each alternative profile.

A different selected profile requires a new plan and new approval. Do not change
the saved plan's selected profile or policy version when settings change. Do not
switch editions, profiles or approved sources automatically. Ranking or selecting
a result does not approve or start acquisition.

Local-library matches are informational. Keep the location, observation time,
coverage and stale or offline state visible. Names, saved MusicBrainz identifiers
and no-match results do not prove exact-edition identity, ownership, confirmed
absence or source quality. They do not create an edition star, exclude a remote
candidate or change its rank.

Keep explicit exact-edition and source selection. Source approval still requires
the user's exact-edition and permitted-download acknowledgement. Exact-JPEG cover
approval and the explicit start command remain separate. Artwork-provider edit
approval, a local match or a high source rank cannot replace any approval.

### Representative decision examples

These are policy cases for future isolated implementation tests, not evidence
that source ranking is already implemented.

| Case                                                                                               | Required result                                                                                                      |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Complete single-peer MP3 320 CBR mapping; every required advertised attribute matches              | Eligible in the matching-quality group. Encoding and edition remain unverified.                                      |
| The same mapping has missing bitrate or CBR/VBR evidence, with no known mismatch                   | Eligible in the unknown-quality group. Never label it a confirmed quality match.                                     |
| The plan selects MP3 320 CBR; one track advertises 256 kbps or VBR                                 | Exclude from eligible ranking. Show the quality mismatch.                                                            |
| A track is missing, a mapping is ambiguous, extra audio is present, or tracks are split over peers | Exclude from eligible ranking. Keep the assessment reasons; never combine peers.                                     |
| A folder read fails or returns only part of its listing                                            | Eligibility remains unknown. Show the error or incomplete state.                                                     |
| Equally ranked sources advertise different transfer speeds                                         | Equal rank. Use stable peer and folder display order only.                                                           |
| FLAC is preferred, but the saved plan selects accepted MP3 320 CBR                                 | Rank MP3 sources for that plan. Show FLAC separately; switching requires a new plan and approval.                    |
| Local names or MusicBrainz tags match, but observations are stale or coverage is incomplete        | Show an informational local match. Do not infer identity or absence, show a star, or change source rank.             |
| A catalog edition has the earliest date, most artwork or first provider position                   | No edition star. The user selects the exact edition.                                                                 |
| A bounded search finds no eligible source for the preferred profile                                | Report the result and search limits. Do not claim network-wide unavailability or start an alternative automatically. |

## Provider Throttling and Waiting

MusicBrainz and CAA use the existing shared durable catalog budget, with one
native-locked, single-use network permit at a time. Every permitted CAA redirect
hop uses that same budget. Each service host admits at most four running or
waiting network operations across both providers. Cache reads have separate
bounded admission. Valid cache hits do not need a network slot. Waiting callers
recheck the cache before claiming a request.

Each metadata operation has one total admission-wait allowance of 15 seconds,
including mandatory permit spacing and CAA hops. Network response time is
separately bounded. A longer known delay, a manual pause or full capacity returns
an explicit waiting condition. Failed network requests never retry automatically.
Browser search no longer uses a fixed gap as a substitute for server scheduling.

Save provider `Retry-After` evidence before reading the response body. Parsing,
body, cache and completion failures cannot replace a longer saved interval.
An abandoned owner retains the greater of its saved interval and the conservative
recovery delay. A new process waits the full saved interval. Unsupported intervals
remain paused until explicit review and acknowledgment, including after owner
exit. Started operations drain their durable response work after browser
disconnection; cancelled pending operations cannot start a request.

The connected application shows shared provider waiting while metadata loads.
It distinguishes active ownership with unknown completion time, timed backoff,
manual pause and capacity limits. Status observation is bounded and passive.
Timing is an estimate, not a promise that another request can start. Expiry never
retries metadata, acquisition or approval. Failed metadata refreshes do not present
retained results as current provider evidence or as successful empty results.

The current [MusicBrainz policy](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting)
documents an average one-request-per-second source-IP budget and a contact-bearing
User-Agent. The [CAA API](https://musicbrainz.org/doc/Cover_Art_Archive/API)
currently specifies no numeric limit, but documents throttling responses. Keep
the application's conservative shared budget for both. Coordination covers
callers using one local database, not unrelated installations sharing an IP.

Isolated fixtures cover concurrency, request spacing, cache reuse, bounded
admission, cancellation, header persistence, process exit and restart, clock
changes and manual pause recovery. Real process suspension, host sleep and live
provider acceptance remain separate evidence requirements. Simulated timing
and process-exit tests do not establish those results.

## Brand Commitments

The name is Domus Obscura. Use shadcn/ui and a very dark, futuristic cyberpunk
direction with bright but controlled accents. The user selected **Cover wall**:
artwork-led album rows on dark panels, with electric violet for selection and
primary actions. Keep album artwork untinted. Keep amber separate for warnings.
Do not add player, streaming, rating or recommendation controls from the visual
references.

Design **Music search and exact-edition review** first. Selecting an album keeps
its exact editions and review details visible beside the results. Spectral rail
was explored but is not the selected direction. Use poster-style headings with
clear sans-serif text for album names, edition facts, forms and tables. The user selected **Wall + inspector** for the Music screen. Keep artwork
browsing and the selected album's exact-edition review visible together.

## Core Functions

Music management is one core function, not the application shell. It contains
Music and Library. The user requested exploration of a global Queue across cores,
with shared concurrency control rather than independent unbounded core queues.
The scheduler design and limits still require a separate implementation decision.
TV and Movies are future core functions with similar
user goals but separate implementations. They are not part of the current
music-only V1 implementation.

Keep each core's domain rules, providers, data contracts and workflows separate.
Share application-level facilities only where their behavior is genuinely
common. Do not force TV episodes or movies into music releases, tracks or
music-specific acquisition states. Application navigation must have a level
above the pages of an individual core. The approved future direction is a
top-level application-mode switch with a mode-specific sidebar. The active
mode name remains visible and header search stays scoped to that mode.
If cross-media search is approved later, use an explicit All modes scope
without replacing active-mode search. Do not add a permanent top-level
navigation item for each core.

The application header spans the sidebar and content in every layout. Show the
application title once in that header, not again in the sidebar. Place the
mode switch near the application title and show only the selected mode's
navigation items in the sidebar.
Place global Queue and notifications at the top right. Place Account and App
settings at the bottom left. Future Chat remains a right-side panel entry only
after a real service exists. The design study does not change the V1 runtime-AI
exclusion.

Core-specific notifications identify their owning core and, when applicable,
their operation. Shared Queue and scheduling infrastructure coordinate bounded
operations without owning core
domain decisions. Each core keeps its plans, approvals, recovery state, and
completion rules. A later shared scheduler uses aggregate and per-core limits
and keeps waiting, paused, failed, and interrupted work outside active
concurrency. It must not block unrelated eligible work.

## Confirmed Interface Design (V1)

The user confirmed this design through an interactive proof of concept. It
lives in `docs/ui-poc/` (`structure.html`, run with `node docs/ui-poc/server.mjs`).
Its **Component library** page is the visual language. The production app
must be built from shared components so one change updates every screen.
This section replaces the earlier "Wall + inspector" direction where they differ.

### Structure and navigation

- Spotify-style, search-led layout with a violet streaming-card look.
- Header (the "Orbit" header, about 60 px): Back/Forward, Home, a prominent
  search box with an animated prompt, Queue, Notifications, and the Agent icon.
  The search box is the first thing the user must notice.
- Icon-only Media sidebar. Future focus areas (TV, Movies) are shown only as
  future items. Account and App settings stay at the bottom left.
- Full-page Artist and Album views, not a split inspector.
- Search shows grouped results (artists, albums).
- Page identity: Album is violet, Artist is coral, Request is amber-tinted.
- The Agent window stays visible when open. Slide-outs dock in the remaining space.
  The Agent is a design placeholder only. Runtime AI stays outside V1.

### Home

- One standard header per application focus area (only Media now). It is
  attractive and informative and tells the user to search to start finding media.
- A suggestions flip book that cycles artists and albums. It stays empty until
  a future suggestion service exists.
- Recent searches.
- The Download queue is a shared component with four forms: collapsed, summary,
  expanded full queue, and a thin queue card. It is collapsed or summary-only
  unless something needs the user. It is important only when there is a problem.

### Album and Artist pages

- Shared hero, artist card (`.ac`) and album card (`.bc`).
- The Album page offers an exact-edition dropdown without a recommendation star
  in V1. Follow the Edition Recommendation and Source-Ranking Policy.
- **Start Download** slide-out: no checkbox. The click is the approval.
  It shows live checks and a notice. An early click needs a server-side check.
  Each album is its own approval record, bound to its exact edition, cover and source.
- Never infer approval from artwork-provider edit approval or from the
  permitted-use acknowledgement.

### Queue

- Groups: "Needs your input", "In progress", "Finished".
- Status pills have an icon, one fixed width, centred text, a subtle tint,
  and extra internal padding. Verifying and Downloading are animated.
  The "Needs your input" pill has an exclamation icon everywhere.
- Finished shows 5 rows, with "Show all N" and "Clear finished". Clearing only
  tidies the list; albums stay in the library. Finished items should leave
  after 7 days. The connected app clears only the loaded queue page, including
  its finished rows behind "Show all". Other pages remain separate.
- Cancel asks for inline confirmation. A cancelled item vanishes at once.
  There is no Cancelled state. Files already saved stay.
  The real backend must never reset uncertain submissions on cancel.

### Notifications

- Problems only: "Needs attention" lists items that need input or have failed.
  The queue shows all download activity. There is no updates group.
- The bell dot shows only when something needs the user.
- Failed items offer "Open queue". Whether to add Retry is undecided.

### Request (review) page

- Hero with the amber tint. One card, "What you need to do", with Edition
  (fixed), Source and Cover rows. Each has Choose or Change. The cover list shows
  thumbnails.
- Approve, "Approve and review next (N)" and Cancel download sit in the status
  box under the rows. Approve buttons appear only when source and cover are
  chosen. Cancel download is always shown. "Approve and review next" appears
  only when other items need input.
- No output preview, no checkbox, no "View album page".

### Known UI issues (acceptable for V1)

- Narrow-screen layouts need substantial clean-up.
- The Agent-open layout is not fully checked.
- Only Chromium was checked.
- Some breadcrumbs and lists still use `/` instead of `•`.
- Radii are not fully consistent (target: 8 px buttons, 14 px cards, 999 px pills).
- A failed-notification card and the empty Notifications state were not visually checked.

## Evidence on Hand

The connected local Music browser now lives in `frontend/app`. It extends the
saved proof of concept with real guarded HTTPS requests, exact-release plans,
separate source and cover approvals, explicit one-shot acquisition and
state-bound publication decisions. See `docs/local-development.md` for setup
and remaining limits.
The request page can search Cover Art Archive for the frozen exact release and
download a selected image through the installed provider service. It retains CAA
evidence and requires separate permission acknowledgement and exact JPEG approval.
Local cover upload remains available.
It is not the complete V1 application. The local setup creates a developer
certificate but never changes browser trust or enables a live account.

The connected UI now shares the approved Orbit header, Home focus header and
collapsible queue, grouped queue page, fixed-width icon status pills and fixed-size
artist/album cards. Notifications show only loaded-page problems and link to saved
decisions. Recent searches are bounded to twelve entries in the current browser
session. Album preparation opens in a native dialog styled as the download
slide-out. Safe cancellation uses one shared, explicit inline-confirmation
component and never hides an active request before server confirmation.
The request retains frozen edition/destination details in an expandable section.
The start click supplies the publication acknowledgement; the extra publication
checkbox is removed. Each existing album folder needs its own exact skip,
separate-copy, or replacement decision before work starts. Saved plan, source
and exact-cover approvals are still independent.

The connected UI keeps up to 25 exact album selections across Search, Artist and
Album navigation. One batch prepares independent plans atomically; job creation
remains separate. A lost batch response locks selection until saved plans are
checked. A lost job-creation response never creates another job automatically.
Review-next starts only the current album after its own edition, source and exact
JPEG approvals. Navigation cannot approve another album. Selection lives in
browser application state; prepared plans and approvals remain in SQLite.

The selection is a bottom tray with cover count and a drawer. Its step rail
(Choose, Prepare, Approve each, Start) shows where the batch is. The request
review uses the same step rail for the edition, source, cover and start
approvals. The steps only show state; each approval stays a separate command.

The retained-screen comparison is recorded in `frontend/app/README.md`.
The separate generated browser workflow host uses fresh private temporary state,
not the production router or live providers. Desktop and narrow Chromium cases
cover search-to-publication, unchanged encoded audio, required tags, the approved
JPEG, Library reads, revision-bound settings, paused decisions, backup continuation,
retained restore and irreversible recovery deletion. Failure checks include stale
previews, atomic batch rejection, lost responses and unavailable metadata.
Windows/Linux CI is wired separately. Local Windows evidence does not establish
Linux, production authentication, live-provider, installed-service or complete V1
acceptance. The approved issue #21 policy excludes an edition recommendation
star from V1.

The queue uses only the retained cover approved for its exact current plan.
Missing covers remain placeholders; image failures have an explicit unavailable
state. Finished-list dismissal is durable and version-bound. The server filters
finished entries after seven days from completion, not request creation.
Clearing is atomic for the selected loaded-page rows and never deletes media,
jobs, approvals or recovery receipts. Backup-pending and failed work remain visible.
These controls affect the shared queue, not a per-user queue.

Search now groups Artists and Albums with independent results, errors, manual
reloads and page cursors. Initial reads run in sequence through shared server admission.
The server still enforces the shared provider budget and any longer backoff;
the browser never retries automatically. Artist pages load the exact provider
identity instead of using a generic heading or inferring a name from releases.
Wikimedia Commons is the installed optional artist-photo provider. It is disabled
by default and requires the shared file cache. The administrator links an exact
MusicBrainz artist ID to one Commons `File:` title. There is no name search or
automatic identity match. Local library artists without that provider identity
keep their existing placeholders.

Source selection uses the saved/active backend configuration flow. Photo links
are separate versioned SQLite records. An explicit check shows the exact photo,
credit and rights. Saving requires the exact preview confirmation and a
permitted-use acknowledgment. Links survive cache eviction. Changed source
content or rights require another check and save.

Photos use the shared strict JPEG/PNG normalizer with 200, 400 or 800 pixel
bounds. The default is 400. They keep their aspect ratio without cropping,
padding, stretching or enlargement. Artist pages and search cards show a
same-origin JPEG with creator, credit, source, license and change notices.
Supported rights are CC0 1.0, CC BY 3.0/4.0 and CC BY-SA 3.0/4.0 with canonical
license URLs and complete credit. Other rights, including personality and
privacy rights, can still apply. Artist photos never approve album covers.

Album pages now offer an exact-edition dropdown backed by release-group browsing.
Each result must belong to the requested group. Pagination uses actual provider
rows. The current exact edition remains visible on other pages. Unofficial
editions require an explicit filter. Selection opens the exact release without
creating or approving work. The approved Edition Recommendation and Source-Ranking
Policy shows no edition star in V1; provider ordering is not a recommendation.

The request now keeps the plan, source, cover and explicit start controls in one
amber review surface. Missing source and cover editors open for review. Approved
details remain available without repeating approval. Received inputs have a
separate retained-input label, not an invented source acknowledgement.
Transfer and publication receipts remain outside the approval surface.
Transfer receipts have bounded 50-row pages. Separate whole-plan saved counts
keep large albums independent of the visible page and retain planned, uncertain
submission, active and received states. Retained-input continuation requires the
complete count to match the frozen plan; it does not bypass worker checks or
authorize a transfer retry.
Stale or failed reads block commands. Saved decisions still require separate
answer and recovery actions.
Requests also expose bounded, read-only saved event history for the exact plan.
Old or unversioned events are not assigned to the current plan. History reads
cannot approve, resume or retry work.
The request review shows the exact files in each existing destination beside
the proposed complete album. Skip cancels the request. Separate copy keeps the
existing folder unchanged. Replacement requires an explicit decision bound to
the plan version, native root and exact file manifest. The publisher moves the
verified old folder into hidden retained storage before it publishes the new
complete folder. It never merges or repairs tracks. Stale files or destination
identities reject the decision without displacing the folder.

The replacement journal recovers interrupted folder switches. Retained folders
and temporary restore folders stay out of library scans, direct refresh and
sharing. After all destinations complete, the request can restore the reviewed
original folder. Restore checks the exact current publication and retained
folder, journals each no-replace rename, and retains the displaced publication.
It does not delete retained data.

Requests with an existing publication journal expose a separate publication
recovery confirmation. It uses retained normalized files and the exact saved
run and destination decisions. It never downloads or normalizes again. An
offline backup remains pending; retry uses its saved decision only when the
reviewed files and root identity still match. Current plan approval, worker
fencing, staging lock and destination identity checks remain authoritative.
The foreground API stops admitting local operations on shutdown and drains the
active operation through result recording instead of abandoning its blocking
task. Ctrl+C is supported; Linux SIGTERM is wired to the same path. Forced
termination and native service-manager acceptance remain unverified.

The read-only Library screen offers location-scoped Artists, Albums and Folders.
MP3 at any supported header bitrate and FLAC receive bounded tag inspection.
Other audio formats remain visible as unsupported. Artists use Album Artist,
with Track Artist as the fallback. Separate folders remain separate album entries,
even when their tags match. This does not change output layout or acquisition rules.
File details show saved tags, identifiers, header properties and inspection errors.
Album folders list assets; indexed JPEG previews use checked native handles and
strict bounded image decoding. Embedded covers are not extracted.

Saved-index refresh is passive. The separate **Library scans** page starts one
primary-first scan, followed by every registered backup. It also controls an
optional versioned schedule, off by default. Scheduled scans require the running
background worker. Missed intervals do not create a burst of catch-up work.
Changing a schedule does not cancel an already admitted scan.
Scans update the index without copying, replacing or deleting media.
Backup comparisons report relative-path, entry-type and size differences only
when both saved scans have complete coverage. They do not prove equal contents.
Failed enumeration cannot confirm absence. Production requests show their exact
worker request state and require explicit retry after failure. The system-settings
edit policy and browser command guards apply. Browsing and Settings do not offer
per-folder scan actions. Existing CLI/internal direct-folder refresh remains
available without renewing complete-location coverage.
Changing a resource key immediately
hides the old resource until the new read starts. This also protects request
and provider views from showing another resource's saved result as current.
Discovery shows possible saved-tag matches for one selected location at a time.
Comparison trims outer whitespace and ignores case, but preserves punctuation.
Matches, provider IDs and no-match responses do not prove an exact edition,
ownership or absence. Coverage and observation times remain visible. Follow the
approved Edition Recommendation and Source-Ranking Policy for issue #21; physical
scanning and memory acceptance remain issue #23.
An explicit root-availability check opens only the configured root through the
existing no-follow boundary and verifies its saved native binding. It does not
scan, update coverage or authorize later writes. Missing, inaccessible, unbound
or replaced roots remain errors; cached browsing remains available.

This remains a partial port: source-ranking implementation and other retained V1
work remain open. The original HTML study is unchanged. The confirmed policy above
supersedes its edition recommendation star for V1; otherwise the study remains
authoritative.

Generated regression tests cover anonymous HTTPS approval through local MP3
normalization/publication, exact folders/filenames, all required tags and unchanged
encoded audio. Separate generated protocol-socket tests cover MP3/FLAC receive
through publication. This is not new live-account acceptance.

Issue #1 records the approved product scope. The current implementation is a local foundation, not the complete web application. One user-approved live 14-track MP3 test passed acquisition, normalization and private playback export on Windows. Independent checks verified names, tags, artwork and output receipts. The user confirmed clear first-track playback and the test cover in the desktop player. Exact pressing verification and production deployment remain unverified.

## Product Principles

- Keep each decision explainable and tied to unchanged inputs.
- Prefer verified files over success-shaped progress messages.
- Preserve existing content before replacement.
- Keep resource use bounded.
- Use simple code and one implementation of each policy.

## Accessibility & Inclusion

Support keyboard use, visible focus, clear text status, narrow screens, and reduced motion. Do not use color or glow as the only status cue.
