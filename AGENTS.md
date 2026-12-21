# Domus Obscura - Agent instructions

## Core principles

Domus is a personal home-media application for a small home environment, not an enterprise system. Design for people with little or no technical experience.

- Put simplicity first in interfaces, code, architecture, infrastructure, CI/CD, and operations. Build only what current requirements need; defer speculative features, abstractions, and scale.
- Choose the simplest solution that meets the required security, privacy, data integrity, and accessibility boundaries. Discuss trade-offs instead of adding enterprise complexity by default. Do not silently weaken existing safeguards.
- Reuse existing code, components, styles, and patterns for equivalent needs before creating new ones. Avoid duplicate logic and one-off styles without a clear need.
- Keep naming, style, and behavior consistent. Prefer small, clear code. If a design needs a long explanation, simplify it first; retain necessary instructions and warnings.
- Use familiar words and controls in user-facing workflows. Keep necessary backend complexity inside the application instead of exposing it to users.
- Add instructions only for necessary project-specific rules or deviations. Do not repeat guidance without a clear need.

Apply the frontend-specific rules in `docs/ui-guide.md` and `.github/instructions/frontend-ui.instructions.md`.

## Commands

Use the pins in rust-toolchain.toml, .node-version and package.json.
On Windows, the launcher selects a complete installed MSVC environment.
It accepts the stable Rust alias only at the exact pinned version.

```powershell
.\dev.ps1 bootstrap
.\dev.ps1 dev
.\dev.ps1 test backend_configuration
.\dev.ps1 contracts
.\dev.ps1 check
.\dev.ps1 build
.\dev.ps1 smoke
.\dev.ps1 browser
.\dev.ps1 scale
.\dev.ps1 scale-physical
```

On Linux, use the same task names. For example:

```sh
cargo task bootstrap
cargo task dev
cargo task test backend_configuration
cargo task contracts
cargo task check
cargo task build
```

For documentation-only changes, run the formatter check.
For frontend changes, run both commands:

```sh
pnpm format:check
pnpm --dir frontend run check
```

Read [scale evidence](docs/physical-scan-scale.md) before physical checks.
Local fixtures must stay within 4,096 files and 1 GiB of run storage.
Full-size fixtures are Azure-only and require separate resource/cost approval.

## Layout

| Path                                  | Purpose                                            |
| ------------------------------------- | -------------------------------------------------- |
| crates/domus/src/domain               | Paths, jobs, editions and output policy            |
| crates/domus/src/application          | Application services and use cases                 |
| crates/domus/src/infrastructure       | SQLite, native files, providers and guarded API    |
| crates/native-*                       | Native file security, deletion and SQLite bridges  |
| crates/domus/migrations               | Ordered SQLite schema changes                      |
| crates/domus/tests                    | Isolated workflows, fixtures and scale checks      |
| frontend/app                          | Connected React application                        |
| frontend/src/generated                | Rust-generated TypeScript contracts                |
| frontend/local-test; frontend/browser | Sample-data harness; connected workflow tests      |
| xtask                                 | Shared tasks and native JPEG setup                 |
| PRODUCT.md; docs/ui-poc               | Product scope; approved UI study/Component library |

## Changing a shared rule - Checklist

1. Read PRODUCT.md and the relevant detailed operational rules.
2. Change the authoritative Rust rule and add an isolated regression test.
3. **Regenerate affected TypeScript contracts.**
4. **Run the targeted test, then the full check before delivery.**
5. Run the separate pagination scale task after index or query changes.
6. Update directly related documentation and the linked issue.

## CI Pipeline

- **Check and build** runs contracts, rustfmt, Clippy with denied warnings, Rust/example tests, Prettier, frontend types/tests, builds, smoke, connected browser workflows and platform packaging checks on Windows and Linux.
- **Million-record pagination** and **Small physical scan evidence** run separately on both systems.
- **Docker distribution** checks Linux images; Windows host checks and release publication use separate gates.
- **CodeQL Advanced** analyzes Actions, JavaScript/TypeScript, Python and Rust.
- Report local and current-commit remote results separately. Do not report configured CI as passed without a successful remote run.

## Conventions

| Concern                    | Rule                              |
| -------------------------- | --------------------------------- |
| Rust                       | rustfmt; four-space indentation   |
| Frontend and documentation | Prettier; two-space indentation   |
| Text files                 | UTF-8; LF; final newline          |
| Lockfiles                  | Cargo.lock and one pnpm-lock.yaml |

## Required reading and permission boundaries

- Read [detailed operations](docs/agent-operations.md) before CLI, provider, worker, publication, recovery, authentication, configuration or MCP changes.
- Read [developer commands](docs/developer-workflow.md) for real-application lifecycle and manual Copilot shortcuts. Use explicit local selectors for developer lifecycle tasks.
- Keep native and Docker SQLite state separate. Fresh persistent setup and live startup effects need separate approval.
- Read [local development](docs/local-development.md) for explicit development HTTPS. The generated browser harness is not a production mode.
- Read [UI guide](docs/ui-guide.md) before screen changes. Record decisions in [UI decisions](docs/ui-decisions.md).
- Read [Docker distribution](docs/docker.md), [Windows operations](docs/windows-services.md) or [Linux operations](docs/linux-services.md) before changing the corresponding packaging or host behavior.
- Use generated or permitted fixtures without live credentials or peer downloads for local checks.
- Get separate approval for live downloads, existing-library writes, external configuration, software installation and public exposure.
- Do not deploy or call this foundation the complete V1 application.
- Preserve user-authored guidance and the approved UI study.
- Do not modify the previous music-organizer repository.
