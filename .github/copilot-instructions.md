# Domus Obscura - Copilot instructions

## Core principles

Domus is a personal home-media application for a small home environment, not an enterprise system. Design for people with little or no technical experience.

- Put simplicity first in interfaces, code, architecture, infrastructure, CI/CD, and operations. Build only what current requirements need; defer speculative features, abstractions, and scale.
- Choose the simplest solution that meets the required security, privacy, data integrity, and accessibility boundaries. Discuss trade-offs instead of adding enterprise complexity by default. Do not silently weaken existing safeguards.
- Reuse existing code, components, styles, and patterns for equivalent needs before creating new ones. Avoid duplicate logic and one-off styles without a clear need.
- Keep naming, style, and behavior consistent. Prefer small, clear code. If a design needs a long explanation, simplify it first; retain necessary instructions and warnings.
- Use familiar words and controls in user-facing workflows. Keep necessary backend complexity inside the application instead of exposing it to users.
- Add instructions only for necessary project-specific rules or deviations. Do not repeat guidance without a clear need.

Apply the frontend-specific rules in `docs/ui-guide.md` and `.github/instructions/frontend-ui.instructions.md`.

See AGENTS.md for layout and commands.

## Security

- Keep domain inputs separate from native filesystem paths.
- Accept library-relative identifiers through LibraryPath.
- Reject root escapes, alternate streams, symlinks, and Windows reparse traversal.
- Keep scan iteration and metadata on directory handles. Open every path component separately without following links; never restore checked-path-then-open access.
- Bind configured media and staging roots to native handle identity and ancestry. Require explicit binding after legacy upgrades; never accept a copied owner marker as a replacement root.
- Keep the local file-id patch limited to the borrowed-file high-resolution query. Preserve its provenance and both licenses. Never fall back to short Windows file IDs.
- Keep SQLite on local disk.
- Keep application state outside configured library roots.
- Use parameterized SQL.
- Keep filesystem and network I/O outside database transactions.
- Reject stale job ownership, leases, states, and plan versions.
- Use the returned JobClaim for mutations; never use a worker name as a claim.
- Keep saved settings and plan bodies immutable.
- Recheck indexed observation bindings before approved work.
- Keep incomplete observations distinct from confirmed absence.
- Keep media mutations out of library browsing.
- Require Entra in production. With no host configuration, construct explicit single_user anonymous HTTP on loopback only. Explicit development keeps anonymous HTTPS. Preserve loopback peer, Host, Origin and command guards. Never switch a failed secure configuration to anonymous mode. Never add a public MCP endpoint.
- Bind login state to one browser and consume it before token exchange.
- Keep pending PKCE secrets and nonces out of SQLite.
- Authorize the signed Entra tenant/object pair, not email or display names.
- Keep runtime private-key operations out of the RSA verification dependency.
- Keep Entra traffic on the fixed HTTPS authority with redirects and retries disabled.
- Validate new TLS material before activation. Never disable client certificate checks.
- Keep bearer credentials out of SQLite, URLs, logs, and serializable DTOs.
- Rotate browser sessions atomically and preserve the old session if creation fails.
- Require the exact Origin and x-domus-csrf header for browser commands.
- Use the guarded TLS listener so connection, parser, and handshake limits stay active.
- Keep event replay bounded and check the session before each streamed event.
- Preserve the browser-harness isolation rules in docs/agent-operations.md.
- Keep blocking SQLite and file work outside async executor threads.
- Keep API preview loopback-only until the public acceptance boundary is complete.
- Keep secrets, tokens, state, music, and recovery data out of Git.
- Preserve the transfer, staging, artwork and media-output rules in .github/instructions/media-providers.instructions.md.
- Keep shared-cache keys provider-scoped and content-bound. Never fall back to SQLite when a selected file cache fails.
- Keep evictable cache entries separate from immutable plans, approved JPEGs and receipts.
- Keep backend configuration inspection passive and redacted. Never use PreparedServer::load as an effect-free validator; it can migrate SQLite and bind cache roots.
- Keep active startup configuration separate from saved, unvalidated JSON. Enforce system_settings_read_only on each command; never let the UI disable it.

## Purpose

Build a personal home-media application with Rust, React, and SQLite. V1 acquires exact complete-album editions and provides read-only library browsing on Windows and Linux.

## Code Style

- Keep domain policy independent of transport and infrastructure.
- Put orchestration in application use cases.
- Use infrastructure adapters for SQLite and filesystem details.
- Add traits only at real I/O or testing boundaries.
- Return typed errors through domus::Result.
- Follow crates/domus/src/domain/paths.rs for portable identifiers and typed validation errors.
- Record scan failures durably instead of hiding unreadable coverage.
- Keep queues, pages, scan batches, and decoding work bounded.
- Add useful rustdoc for ownership, concurrency, invariants, and recovery.
- Treat the rough 30% teaching-documentation aim as qualitative.
- Do not add filler comments or a numeric documentation gate.

## Naming

| Element                 | Convention | Example          |
| ----------------------- | ---------- | ---------------- |
| Rust modules/functions  | snake_case | scan_location    |
| Rust types              | PascalCase | LibraryPath      |
| React components        | PascalCase | OutputPreview    |
| Database tables/columns | snake_case | scan_directories |
| Persisted job states    | snake_case | backup_pending   |

## Rust and React Patterns

- Keep each business rule in one Rust implementation.
- Generate shared TypeScript contracts with ts-rs.
- Do not edit generated declarations.
- Keep preview rendering distinct from template execution.
- Display filename replacements without changing valid tag text.
- Keep resource keys bound to the exact selected entity. Never show retained data as a new entity or current evidence after a failed refresh.

## Testing

- Use fresh temporary directories and SQLite databases in workflow tests.
- Check required outcomes rather than proxy metrics.
- Distinguish generated-record scale evidence from physical scanning and process-memory evidence.
