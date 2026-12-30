# Developer workflow

This guide explains how to build, run, stop, and check the real connected
application during development. It covers Aspire, native processes, and Docker.
It also describes shared settings, manual checks, and Copilot app shortcuts.
The application is a foundation, not a complete V1 release or an installed service.

## Choose an approach

| Approach                                                                  | Use it for                                                      | State                      |
| ------------------------------------------------------------------------- | --------------------------------------------------------------- | -------------------------- |
| [Aspire](#aspire-local-development)                                       | The dashboard and frontend hot reload.                          | Native local state.        |
| [Native lifecycle](#native-lifecycle)                                     | Running the app without Aspire or Docker.                       | Native local state.        |
| [Docker](#separate-docker-persistent-state)                               | Working with the Linux container image.                         | A separate Linux volume.   |
| [Single-user launch](../README.md#single-user-launch-without-cloud-setup) | Direct application launch without developer lifecycle controls. | Local application storage. |
| [Sample-data harness](../README.md#try-the-local-test-harness)            | Trying generated sample data, not the connected application.    | Temporary state.           |

Aspire and the native lifecycle use the same
[native configuration and setup](#select-native-persistent-state). Docker does
not share their SQLite state. Use [manual application tests](#manual-application-test)
to check the selected approach.

## Application storage

The root contains `config.json` and `state/state.db`. Optional private application
data also defaults under this root. Media libraries are separate.

| Launch                     | Default application root                                              |
| -------------------------- | --------------------------------------------------------------------- |
| Windows developer tasks    | `%LOCALAPPDATA%\domus-dev`                                            |
| Linux developer tasks      | `$XDG_DATA_HOME/domus-dev`, or `$HOME/.local/share/domus-dev`         |
| Windows direct application | `%LOCALAPPDATA%\DomusObscura`                                         |
| Linux direct application   | `$XDG_DATA_HOME/domus-obscura`, or `$HOME/.local/share/domus-obscura` |
| Docker on either host      | `/storage/application` inside a Docker-managed Linux volume           |

Set `DOMUS_ROOT` to change the native root. For direct application commands,
`--storage-root` or an explicit configuration file takes precedence.
The API and worker can both use `DOMUS_ROOT`. A worker requires an existing
configuration and never creates state. Developer and direct defaults are
separate to avoid accidentally using retained application state for development.
For production, use `serve --require-config` with `DOMUS_ROOT`, or pass the
configuration file explicitly. Both reject missing configuration.

Docker sets `DOMUS_ROOT` inside its container. A host `DOMUS_ROOT` does not
change the Docker volume. In particular, Docker Desktop stores that volume in
its Linux storage, not necessarily under a Windows directory. Windows bind-mounted
SQLite state is not supported. None of these roots is a media library.

## Before you start

Run Windows tasks from the repository in PowerShell 7 through `dev.ps1`.
Run Linux tasks through `cargo task`. Use the pinned tools in the
[build prerequisites](../README.md#build-tools). Missing tools are errors, not
permission to install them. `node scripts/developer-command.mjs <task>` selects
the same launcher for Copilot app shortcuts.

Fresh persistent setup, retained-state startup, live provider access,
existing-library writes, and certificate trust changes need separate approval.
Do not treat startup as approval for a media operation.

Debug developer commands trust the generated `frontend/dist-app` files in this
checkout. They still reject links and media-root overlap. Production and other
asset paths retain the normal file-permission checks. Private application
state and credentials keep their existing checks.

## Aspire local development

Aspire runs the real connected application, not the sample-data harness.
The C# AppHost uses the official Rust hosting integration to run Cargo.
The native Rust supervisor still owns the API and configured worker.
Vite provides React and CSS hot reload through the guarded Rust listener.
Production hosting and the existing native commands do not change.

### Prerequisites and entry point

Use the repository Rust, Node.js, pnpm, CMake and native JPEG prerequisites.
The AppHost additionally requires .NET SDK `10.0.403` and Aspire CLI `17.0.2`.
The SDK pin applies only to `dev/AppHost`. Its roll-forward policy is disabled.
The AppHost pins `Aspire.Hosting.AppHost` to `17.0.2` and
`Aspire.Hosting.Rust` to `17.0.2-preview.1.26615.6`.
The official Rust package is a preview, not a stable Rust integration.
Its exact transitive dependencies are locked in `packages.lock.json`.
No launcher installs tools, browsers or certificates.

On Windows, start Aspire:

```powershell
aspire run
```

Run this command from the repository root. Direct startup prepares the same
native control helper and build environment as `dev-aspire`. It selects the
existing developer configuration using `DOMUS_DEV_CONFIG`, then `DOMUS_ROOT`,
then the default developer root. `DOMUS_DEV_CONFIG` must be an absolute path.
Direct startup does not create fresh state. For a fresh root, use
`.\dev.ps1 dev-aspire` on Windows or `cargo task dev-aspire` on Linux.

The default root is `%LOCALAPPDATA%\domus-dev` on Windows and
`$XDG_DATA_HOME/domus-dev` on Linux. If `XDG_DATA_HOME` is unset, Linux uses
`$HOME/.local/share/domus-dev`. Set `DOMUS_ROOT` to use a different private root:

```sh
export DOMUS_ROOT="$HOME/domus-development"
cargo task dev-aspire
```

For a fresh root, the launcher describes the setup and asks for confirmation.
It refuses existing setup targets without a configuration.

You can pass an absolute configuration path to `dev-aspire` to override the root.

The launcher checks the exact tool pins and passively validates configuration.
The `dev-aspire-doctor` task runs the prerequisite checks separately. The
launcher builds the ordinary application when its native helper is missing and
refreshes the private helper and browser assets on every launch.

It rejects production authentication mode. Startup itself can migrate SQLite
and activate configured services, so retained-state startup still needs approval.
Fresh setup, live providers, existing-library writes and trust changes remain
separate actions.

Direct startup opens the dashboard while it prepares native dependencies.
The frontend and Rust processes wait for passive configuration validation.
`AddRustApp` runs the locked Cargo build with `development-aspire`.
Build output and role-prefixed API/worker console output appear under **domus**.
The launcher copies the built native control binary into private temporary
storage. This keeps status and drain commands available while Cargo replaces
its output binary. Start AppHost with `aspire run`, not `dotnet run`.

### Dashboard, editing and shutdown

Open the dashboard login link printed by Aspire. Treat that link as a secret.
Dashboard, resource service and authenticated telemetry receivers bind only to
`127.0.0.1`, on ports `18888` through `18891`. Vite receives a separate
loopback port. Do not enable anonymous dashboard or telemetry access.
Open the application URL on **domus**, not the Vite endpoint on **frontend**.
HTTPS configurations keep their existing certificates and validation rules.

**domus** builds and runs the Rust supervisor. **frontend** runs Vite for
development assets. **api** and the optional **worker** are Rust child processes
observed by the supervisor. They have no independent lifecycle controls.
**Ready** requires the API session,
active configuration revision, development assets and configured worker heartbeat.
The AppHost refreshes these checks while running. **Degraded** means a dependency
failed after startup; inspect the role's readiness property for the reason.
**Starting**, **Stopping**, **Stopped** and **Failed** are separate states.
Readiness does not confirm that every library share or database request responds.

The API checks library availability without holding its shared database queue.
A stalled check reports an unknown library status and does not block unrelated
database reads. Checks for different roots can run independently. At most four
checks run at once, and checks for the same root wait for the earlier check.
If all four checks stall, further checks wait until a slot is free.

Edit connected React or CSS source while the application runs. Vite updates the
browser without restarting Rust. The Rust listener retains peer, Host, Origin,
session and command CSRF checks. Only development assets and the exact HMR
WebSocket path pass to Vite. Cookies and bearer credentials are not forwarded.
Arbitrary Vite filesystem requests are blocked. The two exact exceptions are
Vite's installed environment module and the shared `OutputPreview.tsx` component.
The development content policy uses per-response nonces and permits Vite's
local blob worker. Ordinary static content policy is unchanged.

After a Rust edit, select **Restart** on **domus**. It first drains the worker,
then the API. Only confirmed shutdown permits Cargo to rebuild and restart.
Before creating native children, the supervisor waits for a launch permission
through its private control channel. This lets Aspire cancel a Cargo build
without interrupting application work. A failed build can be stopped and retried.
Use **Stop** on **domus**, or Ctrl+C in the AppHost terminal, for the same drain.
Do not terminate Cargo, the API or worker independently.
Launch-owned stop requests cannot stop a different supervisor.
Approved library-folder activation remains inside the native supervisor.

On Windows, `aspire stop` from another terminal stops the selected AppHost and
its launching process tree. If `dev-aspire` is running in the foreground, that
terminal can return exit code `1` even when Aspire records a clean exit and
native drain succeeds. Prefer Ctrl+C in the foreground terminal. To keep the
dashboard and its launching terminal open, use **Stop** on **domus** instead.

An unconfirmed shutdown blocks restart and AppHost cleanup.
Native exit code `2` means startup failed after every child exit was confirmed.
Other unexpected native exits do not prove a safe drain.
Inspect native logs and retained state before recovery. Do not force-kill
processes, delete stable locks or start a second AppHost to bypass this condition.
If Vite fails, assets return an explicit error and native readiness becomes
**Degraded**. The API does not silently serve an old bundle. Restart **frontend**,
then reload the application; readiness recovers automatically.
If a loopback port is occupied, identify its owner instead of stopping an
unrelated process. Change dashboard ports only as a reviewed local launch change.

### Request telemetry

The optional Rust feature exports request spans, correlated structured logs,
`domus.http.server.requests` and `http.server.request.duration` under **api**.
Use **Traces**, **Structured logs** and **Metrics** in the dashboard.
The duration metric uses seconds with the
[OpenTelemetry HTTP histogram boundaries](https://opentelemetry.io/docs/specs/semconv/http/http-metrics/#metric-httpserverrequestduration),
starting at five milliseconds. Dashboard percentiles are bucket estimates,
not exact request timings. Only declared API route templates, bounded
methods and response status codes are recorded. Request bodies, raw URLs,
queries, headers, account identities, media metadata and native paths are excluded.
Console build output is separate from this structured telemetry.
Workers provide observed status and role-prefixed console logs, not request spans.

The OTLP exporter accepts only the authenticated IPv4 loopback HTTP/protobuf
receiver supplied by Aspire. Signal-specific environment settings cannot redirect
exports or replace the approved authentication header. Queues and export batches
are bounded. Each export has a three-second timeout and does not retry.
Shutdown requests a five-second flush for each provider.
Normal non-Aspire runs do not activate telemetry or Vite.

The pinned CLI can also read dashboard telemetry:

```powershell
aspire otel spans api --apphost dev\AppHost\AppHost.csproj --limit 10
aspire otel logs api --apphost dev\AppHost\AppHost.csproj --limit 10
```

### Isolated checks and evidence

```powershell
.\dev.ps1 dev-aspire-check
.\dev.ps1 test --lib --features development-aspire
pwsh -NoProfile -File dev\AppHost\test-slow-start.ps1
```

On Linux, use the same task arguments with `cargo task`.
The separate PowerShell check uses generated state to verify that the dashboard
starts during delayed configuration validation. It requires PowerShell 7.
The generated check uses fresh private temporary state and disabled providers.
It builds browser assets directly into the private fixture, so asset permission
checks do not depend on checkout ACLs or a previous frontend build.
It uses an installed Playwright Chromium, or installed Edge on Windows.
It does not install a browser or use the sample-data harness.
It checks real React and CSS hot reload, preserved component state, same-origin
API guards, native process continuity, live Vite readiness and recovery, duplicate ownership, stale-owner rejection,
generated library configuration activation, occupied-port startup failure,
stop during startup, safe Restart, Stop and AppHost shutdown.
It also injects a Cargo build failure before checking normal startup.
Controlled delayed and failed control replies check that unconfirmed drain
cannot release the lifecycle operation. A delayed lifecycle operation also
checks that readiness clears and native roles show **Stopping** before drain.
The native owner confirms successful child exits; observed process handles
check only that the old processes have exited.
Successful fixture state is removed.
Failed fixture state is retained for inspection. Check process ownership before
removing it. A failed isolated check prints only the AppHost exception and stack
from the Aspire log. Do not publish raw Aspire logs because they can contain
login links. The telemetry check uses `DOMUS_ASPIRE_CLI` when the launcher sets
an explicit CLI path.

Windows has local connected hot-reload, configuration activation, Vite recovery,
Cargo build-failure recovery, occupied-port failure and normal lifecycle evidence.
An external Windows `aspire stop` was reproduced: the foreground launcher exited
with code `1` while Aspire recorded exit `0`, native drain succeeded and
`aspire ps` found no remaining AppHost.
The generated Windows check also passed after removing the native helper. The
launcher rebuilt the ordinary application and then completed the integration.
The telemetry check generates its own session request and reports bounded,
redacted CLI diagnostics if dashboard signals are unavailable.
The full repository check passed with `RUST_TEST_THREADS=2`.
Ordinary startup, folder-picker and backup-library browser checks passed at
desktop and narrow widths.
The authenticated dashboard received real request spans and structured logs.
Its Metrics screen showed the request counter increase by 12 after 12 generated
session requests. The duration table showed P50/P90/P99 observations after a
safe Rust restart and 20 further requests. This check found and corrected the
SDK's default histogram boundaries, which grouped fast requests into a
five-second bucket. The corrected table showed five-millisecond estimates,
with one ten-millisecond P99 estimate. The receiver regression now checks the
exported duration boundaries. All five focused development tests passed again.
Authenticated trace/log/metric export also has a local receiver regression test.
The CI workflow configures the same AppHost and generated checks on Windows and
Linux. Configuration is not proof of a successful remote run.
Native Linux execution remains unverified.
Controlled replies do not replace a real delayed-work shutdown fault test.
This feature is local developer tooling, not deployment or complete V1 acceptance.

Sources: [Rust hosting](https://aspire.dev/integrations/frameworks/rust/rust-host/),
[pinned Rust package](https://www.nuget.org/packages/Aspire.Hosting.Rust/17.0.2-preview.1.26615.6),
[Aspire 17 project SDK change](https://aspire.dev/diagnostics/aspire012/),
and [Rust OpenTelemetry](https://opentelemetry.io/docs/languages/rust/).

## Select native persistent state

Keep machine-specific selectors in your local shell environment, outside Git.
The configuration for these tasks is `config.json` directly under the selected
application root. On Windows, the default is `%LOCALAPPDATA%\domus-dev`. On
Linux, it is `$XDG_DATA_HOME/domus-dev`, falling back to
`$HOME/.local/share/domus-dev`. Set `DOMUS_ROOT` to select a different root.
You can also pass one absolute configuration path to inspection and lifecycle
tasks. An explicit configuration path takes precedence.

Earlier Windows developer tasks used `%LOCALAPPDATA%\DomusDev` by default.
Set `DOMUS_ROOT` to that path to keep using its existing state. The new default
does not move or automatically select that state.

Earlier developer launchers used `DOMUS_DEV_ROOT` as the parent of an
`application` folder. This variable is no longer used. To reuse that state,
set `DOMUS_ROOT` to the `application` folder itself. No files are moved.

```powershell
.\dev.ps1 dev
```

On Linux, use the default or select a different root:

```sh
export DOMUS_ROOT="$HOME/domus-development"
cargo task dev
```

For a fresh root, `dev` describes the state it will create and asks for
confirmation. It creates the root only when its existing ancestor is private.
For an existing configuration, `dev` reuses it. It never replaces existing setup
targets. To perform setup separately, build first and explicitly confirm:

```powershell
.\dev.ps1 dev-build
.\dev.ps1 dev-setup --confirm-fresh
```

On Linux, use `cargo task dev-setup --confirm-fresh`. Stop if setup fails.

Setup creates private application storage, editable shared system policy, and
a scan-only worker. It does not create or select a media library. MusicBrainz
search and metadata are enabled. Other providers, downloads, and sharing stay
disabled. It uses `single_user` HTTP on
`127.0.0.1:8080`. It does not change certificate trust.

Setup refuses a nonempty root without `config.json`.
Inspect the retained contents and choose a new approved target or follow an
explicit recovery procedure. Do not delete, overwrite, or adopt existing state
to make setup succeed.

For a different port, or fresh optional developer HTTPS, use the existing wrapper:

```powershell
.\scripts\local-setup.ps1 -Directory D:\NewDomusSetup -SingleUserHttp -Port 8081
.\scripts\local-setup.ps1 -Directory C:\NewDomusHttps -Port 8443
```

These are alternatives, not commands to run on an existing setup. HTTPS creates
a fresh 90-day self-signed certificate without trusting it. Browser trust remains
a separate operator action. Do not disable certificate checks.

Select and bind generated media through the existing
[storage procedure](storage.md#inspecting-an-additional-root) after review.
For existing developer certificates, use
[manual HTTPS setup](local-development.md#manual-setup-on-linux-or-with-an-existing-developer-certificate).

`single_user` means anonymous HTTP on direct loopback. Explicit `development`
means anonymous HTTPS with valid TLS. Production still requires Entra and TLS.
A failed secure configuration never falls back to anonymous HTTP.

### Inspect native configuration

After fresh setup, or when using an existing configuration, run:

```powershell
.\dev.ps1 dev-inspect
```

On Linux, use `cargo task dev-inspect`. The task returns redacted configuration
and passive validation. It does not create state, migrate SQLite, bind roots,
contact providers, or open listeners. Failure is not an invitation to reset
state. Passive validation does not prove startup or library availability.

## Native lifecycle

After [selecting and inspecting native state](#select-native-persistent-state),
start the application:

```powershell
.\dev.ps1 dev
```

The `dev` task builds the browser and application, then starts the native
supervisor with the selected configuration. It asks before creating fresh
developer state. Use `dev-run` to start the selected configuration without a
build.

In another terminal, use the same state selectors to check or stop it:

```powershell
.\dev.ps1 dev-status
.\dev.ps1 dev-logs
.\dev.ps1 dev-stop
.\dev.ps1 dev-restart
```

Use the same task names with `cargo task` on Linux. Run status, logs, stop, or
restart in a second terminal. `dev-run` and `dev-restart` remain in the foreground.
Stop requests are accepted during readiness checks and drain any children already
started.
Copilot opens the URL only after the launcher emits `Domus ready: <actual-origin>`.
Readiness checks the exact built index bytes, anonymous session, active API
configuration revision, and configured worker heartbeat. A running process is
not sufficient.

The private supervisor starts separate API and configured worker processes.
An embedded `local_acquisition` configuration does not also start a production
worker. Duplicate supervisor ownership and occupied ports fail. Control uses a
current-user Windows named pipe or private Unix socket, not an HTTP endpoint.
No PID file is used as authority. Application children do not inherit Copilot
GitHub credential variables.

Stop drains the worker first, then the API. Ctrl+C requests the same drain.
Restart waits for confirmed shutdown before starting with the saved configuration.
A control timeout leaves shutdown unconfirmed; do not start another instance.
No routine force kill is sent. Review durable intent and receipts after an
unexpected exit. Native logs retain only the last 100 bounded lines in supervisor
memory; they are not a durable job history. Oversized lines produce a diagnostic
and are discarded without closing the child's output pipe. Disconnected or
unresponsive status/log clients do not trigger application shutdown. Control
replies have a five-second timeout.
After a crash, inspect an occupied
Unix control socket and verify that its owner has stopped before explicit cleanup.
Never delete stable application lock files.

Stop all state users before operator edits to host JSON. Other host settings
remain operator-managed. Confirmed library folder changes in Settings are a
narrow exception and require the native supervisor. Account saves use private
application settings, not host JSON or supervisor activation.
System policy commands remain gated by the current read-only flag.
Use the [operator maintenance boundary](operator-guide.md#stop-and-exclude-all-state-users)
for migrations, backups, recovery, and external configuration changes.

## Separate Docker persistent state

Docker uses a local Linux volume, not the native Windows SQLite directory.
Windows bind-mounted state, secrets, cache, and staging are not supported.
Use Linux Engine or Docker Desktop in Linux-container mode with supported host
networking. Docker Desktop requires 4.34 or later and an explicitly enabled
host-network feature. Settings changes need separate approval.

The default persistent deployment name is `domus-obscura-dev`. Set
`DOMUS_DEV_DOCKER_PROJECT` to select a different name. Do not reuse another
project's name. A reviewed `DOMUS_DEV_COMPOSE_OVERRIDE` can select an additional absolute
Compose file for approved media/pairing and health configuration.

Check the prerequisites and build the image:

```powershell
.\dev.ps1 dev-docker-doctor
.\dev.ps1 docker-build
```

For a new deployment, review the target volume and obtain separate approval.
Then run the fresh setup once:

```powershell
.\dev.ps1 dev-docker-setup --confirm-fresh
```

Skip fresh setup for retained state. Review its configuration and startup
effects before starting it:

```powershell
.\dev.ps1 dev-docker-run
```

Use the same selectors for the other lifecycle tasks:

```powershell
.\dev.ps1 dev-docker-status
.\dev.ps1 dev-docker-logs
.\dev.ps1 dev-docker-stop
.\dev.ps1 dev-docker-restart
```

On Linux, export the same selectors and use `cargo task <task>`.
The selected named volume retains `/storage/application/config.json` and
`/storage/application/state/state.db`. Setup is explicit and refuses retained
configuration. Lifecycle tasks never remove volumes. Build/check uses `uv` and
installed Python 3.14 without automatic Python downloads.
`docker-build` and `docker-check` use `DOMUS_IMAGE` unless an explicit `--image`
argument overrides it. They forward verification arguments to the existing
Docker checker without shell interpolation.

Run validates stopped configuration, waits for the API and configured worker,
then verifies the actual host browser response and exact configuration revision.
Status also checks host readiness. Logs are bounded to the last 100 lines.
Stop sends SIGTERM to exact selected container IDs and waits for normal exit.
A drain timeout fails without SIGKILL and prevents restart. Do not substitute
`docker compose down --volumes`, which deletes retained state.
Failed or unknown container exits also prevent restart until operator inspection.
Setup and lifecycle tasks do not pull images or build them implicitly.

For HTTPS, the selected public CA must also be available to the container health
probe through `DOMUS_HEALTH_CA`. The task derives the actual health URL from saved
configuration. HTTPS probes validate certificates and never follow redirects.
The local native binary must be built for the host readiness check.

Windows media requires the already implemented
[native adapter and paired client](docker.md#configure-the-native-foreground-adapter).
Pairing material, native adapter startup, media registration, and topology
assurances are explicit operator steps. The developer commands do not create or
start an adapter automatically. Missing adapters fail instead of falling back to
guest paths. Linux media uses the documented checked mount layout. Neither mode
copies native database bindings or approves writes to an existing library.

## Shared application settings

### Configure library folders in Settings

Open **System settings > Library folders**. Select the **Edit primary folder**
icon beside the primary path or **Add backup** below the backup table. Both actions open the same
location dialog. A first primary and backups can be saved in the same draft.
Select **Browse…** to open the current folder and navigate directories.
If the path is blank, the picker opens the first available root. On Windows,
use the drive selector to change drives. You can also enter an existing
absolute folder path on the application host in the location dialog.
The dialog reads through Rust, not through a browser-local file picker. It
blocks links, reparse points and known private application storage. **Select**
only fills the path; it does not approve or register the folder.
Directory pages scan at most 128 entries. The dialog holds at most 2048 displayed
folders. Enter a more specific path when that limit is reached. Closing the
dialog releases its continuation. Listings expire after three minutes and are
discarded on the next browser request. Changed listings must be reloaded.
Listings from another server instance cannot be continued.

Use `.\dev.ps1 -TaskArgs @('browser','folder-picker.spec.ts')` on Windows to
check this dialog with generated browser fixtures. On Linux, use
`cargo task browser folder-picker.spec.ts`. The browser task forwards selectors
to Playwright and keeps the private fixture asset setup.

For Windows SMB, enter a UNC path such as `\\server\Music` in the location
dialog. For Linux SMB or NFS, enter a mounted path such as `/mnt/music` there.
The account that runs the Rust
API must have read access. If opening a share fails, check the exact path,
host connectivity and that account's access. The picker does not discover
shares, save SMB/NFS credentials or mount shares. A successful browse does
not approve the path for library operations.

The folder review marks a recognized SMB/NFS filesystem as **scan only**.
The host must provide the required directory identities.
An unsupported identity or changed binding fails without treating files as missing.
Scan-only folders cannot be acquisition or recovery destinations. A scan-only
primary prevents album acquisition because every plan requires a writable primary.

#### Change the primary library in Settings

For a primary, enter or browse for a path, then select **Update**. For a backup,
select **Add**. Both commands check the complete proposed draft without saving it.
An invalid or inaccessible path keeps the dialog open with a useful error.
Repeat to add several folders. **Remove** marks a configured backup for removal;
**Undo** restores that row before Save. Removing an unsaved addition drops it
from the draft. Confirm any exact storage relationships that Domus cannot verify.
Known overlaps and duplicates always fail.

Select **Cancel** to discard an unsaved draft and restore the saved folders.
This action does not change saved activation or uncertain Save recovery.
Select the footer **Save** once for all primary and backup changes. The native supervisor
observes this durable approval even when the browser closes. It waits for
unfinished work, closes new-work admission at idle, rechecks the approved
selection, stops the worker and API, publishes configuration, and restarts both.
No separate restart action is needed. New work remains available while waiting,
so continuous work can delay activation. Failed or paused work needs an explicit
finish, cancellation, or recovery; Save does not perform those actions.
You can cancel a saved batch before activation starts.
The browser reports success only after it reads matching API and worker runtime
evidence. A failed or lost read leaves activation unconfirmed.

No media is moved, copied, replaced, or deleted. The previous primary retains
its location ID, native binding, index, plans, and receipts for history and
recovery. It is not made a backup. Normal library lists and new plans use only
current folders. After activation, each added or changed folder gets a persistent
single-location scan request. Unchanged folders and removed folders are not scanned
by this change. Restored backups are scanned again without deleting their history.
The normal scan schedule remains unchanged.
Rows distinguish waiting, queued, scanning, failed, and incomplete coverage.
Without an available worker, the scan stays pending. A scan failure leaves the
folder change active. Use **Library scans** for an explicit scan retry.
Removing a backup retires its current membership, not its files, storage binding,
index, plans, or receipts. Adding the same verified folder again restores its
original backup identity and history. A replaced folder is not rebound.

Unfinished jobs, worker requests, scans, and recovery operations block activation.
Primary changes also wait without interrupting unfinished work.
A failed recheck before configuration publication leaves the configuration
unchanged. Uncertain publication or activation leaves the application stopped;
inspect the retained change and `.domus-primary-<id>.pending` evidence before
restarting. Do not remove stable locks or infer success from a lost HTTP response.
Startup can finish only the exact published, approved activation.

This flow requires the native application supervisor. Paired media, Docker and
installed services require their separate operator procedure. You can still
register an eligible folder that the operator already selected on the host.

### Configure the Soulseek account in Settings

Open **System settings > Acquisition**. The account form shows the saved username
and a fixed mask when a password is configured. The mask is not the stored password.
Leave Password untouched to retain it, or enter a replacement. **Save**
stores the account immediately and leaves both fields visible. There is no
separate apply or restart action. New clients resolve current saved settings at
construction. Existing clients pin their immutable credential file for ongoing
work and reconnects. Saving never cancels work, signs in, tests a connection,
enables acquisition, or enables sharing. Explicit operator account-file
references still take precedence over application-managed account settings.

## Manual application test

1. Inspect the selected configuration. Review authentication and startup effects.
2. Start the selected application. Open only its reported loopback URL.
3. Browse saved Library pages. Refresh the index view without starting a scan.
   An empty fresh library is not proof that existing media was indexed.
4. Inspect System settings, the queue, and Decisions. Fresh setup enables
   MusicBrainz search and metadata. Host configuration is read-only to the application.
5. After approval for a generated-fixture policy change, save one shared setting.
   Stop and restart. Check that the saved value and library binding remain.
6. Stop the application. Confirm normal process/container exit. Retain state.

Catalog search, artwork requests, source discovery, and account login can contact
live providers. Scans change the index. Downloads, publication, replacement,
restore, and recovery deletion have separate approvals and recovery boundaries.
Do not perform them as implicit startup tests.

Use `test developer`, `test backend_configuration`, `check`, `build`, and `smoke`
for native checks. Use `docker-check` for isolated generated-volume checks.
For Windows HTTP and private Linux-volume checks without native media pairing:

```powershell
.\dev.ps1 -TaskArgs @('docker-check', '--windows-private-volume-host', '--report', 'target\docker-development.json')
```

This diagnostic does not mount Windows media. It is not complete Windows
external-media or release acceptance. On Linux, `cargo task docker-check` checks
the native host. `cargo task docker-check --engine-only --volume-media` selects
only the private-volume Engine diagnostic.

The existing connected browser and sample harness tests remain separate evidence.
Report native Windows, native Linux, Docker Engine, and Windows host browser/media
results separately. Missing Docker Engine or host settings block container proof,
not native proof.

## Verified local scope for #73

This section records historical local evidence. It does not describe the
current state of a developer's machine.

The separately approved native setup created only the new
`D:\DomusDev\application` and `D:\DomusDev\developer-library` targets.
The real browser bytes, anonymous API identity, and exact worker revision passed.
Native restart retained shared settings and the generated library binding.
Read-only browsing returned an empty library. The queue was empty.
Normal stop ended all owned application processes.

The nine original top-level entries in `D:\DomusDev` retained their attributes,
lengths, and write timestamps. This is metadata evidence, not a recursive byte
audit. No legacy configuration, credentials, or media were adopted.

Docker Desktop ran with its existing settings. The local image build passed its
Linux archive and health checks. The separate `domus-development-73` deployment
used only the `domus-development-73_application` Linux volume.
Windows host readiness, status, logs, restart, and worker-before-API stop passed.
Removing the stopped API/worker containers and creating new containers retained
the exact shared settings, configuration revision, and built browser hash.
The private-volume host diagnostic passed all 14 generated checks and cleanup.

The Unix supervisor also passed two runs inside the Linux guest. Separate
same-volume control containers verified readiness, status, bounded logs, normal
drain, retained settings, and socket cleanup. This is not native Linux-host proof.

At the end of that check, the native application and retained Docker API/worker
containers were stopped. Their approved persistent state remained. Temporary diagnostic containers and
volumes were removed. The image was built from uncommitted local source.
These results are developer evidence, not release or complete V1 acceptance.

Rendered browser interaction and actual Copilot shortcut execution remain
unverified. Browser diagnostics found an old running Native Host that did not
match the current Plugin. Restarting Edge is the required browser remediation.
No browser repair, host software installation, certificate trust change, Docker
settings change, native media pairing, provider access, or existing-library write
was performed.
Native Linux-host and external Windows-media acceptance remain separate checks.

## Copilot app shortcuts

Review and accept `.github/github-app.yml` in the app. All scripts are manual.
There are no session creation/archive triggers. The fresh-setup shortcuts still
require prior target review and separate operator approval for their effects.
Local environment selectors must be available to the app's script process.

Task names use `Category: Action`, grouped under Native, Docker, and Workspace.
Use **Workspace: Check repository** for automated checks. Use
**Native: Build application**, then **Native: Run application** for the real
application. If it is already running, use **Native: Restart application safely**.
These labels do not change commands, local state selectors, or approval rules.

Configuration and URL detection follow the
[official Copilot repository reference](https://docs.github.com/copilot/reference/github-copilot-app-reference/repository-configuration).
Docker requirements follow the
[official host networking reference](https://docs.docker.com/engine/network/drivers/host/).
