import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { BackendConfigurationState } from "../src/generated/BackendConfigurationState";
import type { BackendCertificateStatus } from "../src/generated/BackendCertificateStatus";
import type { ConfigurationSection } from "../src/generated/ConfigurationSection";
import type { WorkerStatus } from "../src/generated/WorkerStatus";
import type { LocalStatus } from "../src/generated/LocalStatus";
import { request } from "./api";
import { useResource } from "./hooks";
import {
  Alert,
  Button,
  HeaderIconAction,
  HeaderCard,
  SettingsSaveTarget,
  Subcard,
} from "./components/ui";
import { Icon } from "./components/Media";
import type { Location } from "../src/generated/Location";
import { RootAvailability } from "./Library";
import { libraryFolder, libraryRole } from "./LibrarySetup";
import { SoulseekAccount } from "./SoulseekAccount";
import { ArtistPhotoBindings } from "./ArtistPhotoBindings";
import { MusicSearchSettings } from "./MusicSearchSettings";
import { configurationSections } from "./backend-configuration-state";

const providerSections = [
  {
    id: "music_search",
    title: "Music search",
    description: "Music search services find artists, albums and tracks.",
  },
  {
    id: "music_artwork",
    title: "Album artwork",
    description: "Album artwork services provide artwork for exact album releases.",
  },
  {
    id: "music_artist_photos",
    title: "Artist photos",
    description: "Artist photo services provide photos of artists.",
  },
] as const;
type Section =
  ConfigurationSection | "music_output" | "music_roots" | (typeof providerSections)[number]["id"];
const configured = (value: boolean) => (value ? "Configured · value hidden" : "Not configured");
const RefreshContext = createContext<{ busy: boolean; refresh: () => void } | undefined>(undefined);

export function ConfigurationCard({ title, children }: { title: string; children: ReactNode }) {
  const refresh = useContext(RefreshContext);
  return (
    <HeaderCard
      title={title}
      className="configuration-section"
      actions={
        refresh && (
          <HeaderIconAction
            label="Refresh settings"
            disabled={refresh.busy}
            onClick={refresh.refresh}
          >
            <Icon name="refresh" />
          </HeaderIconAction>
        )
      }
    >
      {children}
    </HeaderCard>
  );
}

export function BackendConfiguration({
  output,
  roots,
  onRefreshRelated,
  onArtistPhotoChanged,
  onDismiss,
  relatedLoading = false,
}: {
  output?: ReactNode;
  roots?: ReactNode;
  onRefreshRelated?: () => void;
  onArtistPhotoChanged?: ((artistId: string) => void) | undefined;
  onDismiss?: (() => void) | undefined;
  relatedLoading?: boolean;
}) {
  const resource = useResource(
    (signal) => request<BackendConfigurationState>("/api/system/configuration", { signal }),
    "backend-configuration",
  );
  const [section, setSection] = useState<Section>(() => {
    const requested =
      typeof location === "undefined"
        ? null
        : new URLSearchParams(location.hash.split("?")[1]).get("section");
    if (requested === "music_soulseek") return "music_acquisition";
    if (requested === "music_musicbrainz") return "music_search";
    if (requested === "music_cover_art_archive") return "music_artwork";
    if (requested === "music_wikimedia" || requested === "music_providers")
      return "music_artist_photos";
    return requested === "music_roots" || requested === "music_output"
      ? requested
      : (providerSections.find(({ id }) => id === requested)?.id ??
          configurationSections.find(({ id }) => id === requested)?.id ??
          "general");
  });
  const content = useRef<HTMLDivElement>(null);
  const [saveFooter, setSaveFooter] = useState<HTMLDivElement | null>(null);
  const [saveActions, setSaveActions] = useState<HTMLDivElement | null>(null);
  const saveTarget =
    saveFooter && saveActions ? { footer: saveFooter, actions: saveActions } : null;
  const [serviceRefresh, setServiceRefresh] = useState(0);
  useEffect(() => {
    content.current?.scrollTo(0, 0);
  }, [section]);
  const state = resource.data;
  const fresh = !resource.error && !resource.loading;
  const policyReadOnly =
    !state || state.active.system_settings_read_only || state.saved.system_settings_read_only;
  const currentSection = [...configurationSections, ...providerSections].find(
    ({ id }) => id === section,
  );
  const musicOrder: readonly Section[] = [
    "music_roots",
    "music_acquisition",
    "music_output",
    "music_search",
    "music_artwork",
    "music_artist_photos",
    "music_sharing",
  ];
  const musicNavigation: { id: Section; title: string }[] = [
    ...configurationSections.filter(
      ({ group, id }) => group === "Media · Music" && id !== "music_providers",
    ),
    ...providerSections,
    ...(roots ? [{ id: "music_roots" as const, title: "Libraries" }] : []),
    ...(output ? [{ id: "music_output" as const, title: "Music files" }] : []),
  ];
  musicNavigation.sort((a, b) => musicOrder.indexOf(a.id) - musicOrder.indexOf(b.id));
  const select = (value: string) => {
    const target = [...configurationSections, ...providerSections].find(({ id }) => id === value);
    if (target) setSection(target.id);
    else if (value === "music_output" || value === "music_roots") setSection(value);
  };
  const navigation = (id: Section, label: string) => (
    <Button
      key={id}
      variant="ghost"
      type="button"
      aria-current={section === id ? "page" : undefined}
      onClick={() => setSection(id)}
    >
      <span>{label}</span>
      {state?.changed_sections.some((value) => value === id) && <small>Restart required</small>}
    </Button>
  );
  return (
    <RefreshContext.Provider
      value={{
        busy: resource.loading || relatedLoading,
        refresh: () => {
          resource.refresh();
          setServiceRefresh((value) => value + 1);
          onRefreshRelated?.();
        },
      }}
    >
      <div className="configuration-layout">
        <label className="configuration-section-picker">
          Settings section
          <select value={section} onChange={(event) => select(event.target.value)}>
            {["Core application", "Media · Music"].map((group) => (
              <optgroup key={group} label={group}>
                {(group === "Media · Music"
                  ? musicNavigation
                  : configurationSections.filter((value) => value.group === group)
                ).map(({ id, title }) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <nav className="configuration-navigation" aria-label="Configuration sections">
          <div className="configuration-group">
            <div className="configuration-group-label">
              <Icon name="settings" />
              Core application
            </div>
            {configurationSections
              .filter(({ group }) => group === "Core application")
              .map(({ id, title }) => navigation(id, title))}
          </div>
          <div className="configuration-group">
            <div className="configuration-group-label">
              <Icon name="music" />
              Media
            </div>
            <div className="configuration-subgroup">Music</div>
            <div className="configuration-subgroup-items">
              {musicNavigation.map(({ id, title }) => navigation(id, title))}
            </div>
          </div>
        </nav>
        <div className="configuration-pane">
          <SettingsSaveTarget.Provider value={saveTarget}>
            <div
              ref={content}
              className="configuration-content"
              role="region"
              aria-label="Settings content"
              tabIndex={0}
            >
              <div className="configuration-messages">
                <Alert error={resource.error} />
                {state?.restart_required && (
                  <div className="configuration-notice" role="status">
                    <div>
                      <strong>Saved host settings are not active</strong>
                      <p>
                        A coordinated restart is required. Refresh only reads the file; it does not
                        apply changes.
                      </p>
                    </div>
                  </div>
                )}
                {Boolean(resource.error) && state && (
                  <p role="status">
                    The saved settings could not be checked. The last loaded values are shown.
                  </p>
                )}
                {resource.loading && state && (
                  <p role="status">Refreshing settings. The last loaded values are shown.</p>
                )}
              </div>
              <div hidden={!currentSection}>
                <ConfigurationCard title={currentSection?.title ?? "Settings"}>
                  <p className="muted">{currentSection?.description}</p>
                  {!state && !resource.error && <p role="status">Loading settings…</p>}
                  {section === "music_acquisition" && (
                    <div className="subcard-stack">
                      <Subcard title="Soulseek account">
                        <div className="soulseek-card-content">
                          <SoulseekAccount
                            disabled={policyReadOnly || !fresh}
                            refreshKey={serviceRefresh}
                          />
                        </div>
                      </Subcard>
                    </div>
                  )}
                  {section === "music_artist_photos" && state && (
                    <ArtistPhotoBindings
                      readOnly={policyReadOnly || !fresh}
                      enabled={state.active.services.artist_images.includes("wikimedia-commons")}
                      onChanged={onArtistPhotoChanged}
                      refreshKey={serviceRefresh}
                    />
                  )}
                  {section === "music_search" && state && (
                    <MusicSearchSettings
                      readOnly={policyReadOnly || !fresh}
                      refreshKey={serviceRefresh}
                    />
                  )}
                  {section === "music_artwork" && <p>Settings are not available yet.</p>}
                </ConfigurationCard>
              </div>
              <div hidden={section !== "music_output"}>
                <SettingsSaveTarget.Provider value={section === "music_output" ? saveTarget : null}>
                  {output}
                </SettingsSaveTarget.Provider>
              </div>
              <div hidden={section !== "music_roots"}>
                <SettingsSaveTarget.Provider value={section === "music_roots" ? saveTarget : null}>
                  {roots}
                </SettingsSaveTarget.Provider>
              </div>
            </div>
          </SettingsSaveTarget.Provider>
          <div
            ref={setSaveFooter}
            className="settings-save-footer"
            role="group"
            aria-label="Settings save actions"
          >
            <div className="settings-save-actions" ref={setSaveActions}>
              {onDismiss && (
                <Button
                  variant="secondary"
                  width="medium"
                  icon={<Icon name="close" />}
                  onClick={onDismiss}
                >
                  Close
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </RefreshContext.Provider>
  );
}

export function DiagnosticsPage({ locations = [] }: { locations?: Location[] }) {
  const resource = useResource(
    (signal) => request<BackendConfigurationState>("/api/system/configuration", { signal }),
    "backend-configuration",
  );
  const state = !resource.error && !resource.loading ? resource.data : undefined;
  return (
    <>
      <header className="page-heading">
        <h1>Diagnostics</h1>
        <p>
          Inspect saved host settings and the API startup snapshot. This page cannot change them.
        </p>
      </header>
      <Alert error={resource.error} />
      {resource.loading && <p role="status">Loading diagnostics…</p>}
      <Button variant="secondary" disabled={resource.loading} onClick={resource.refresh}>
        Refresh diagnostics
      </Button>
      {locations.length > 0 && (
        <HeaderCard title="Library folders">
          {locations.map((location) => (
            <section key={location.id}>
              <h3>{libraryRole(location)}</h3>
              <p className="muted">{libraryFolder(location)}</p>
              <RootAvailability id={location.id} />
            </section>
          ))}
        </HeaderCard>
      )}
      {state && (
        <>
          <HeaderCard title="Configuration revisions">
            <p>The API startup snapshot does not confirm the separate worker configuration.</p>
            {state.restart_required && (
              <p role="status">
                Saved host settings differ. Validate them before restarting all components.
              </p>
            )}
            <dl className="properties">
              <dt>API startup revision</dt>
              <dd>
                <code>{state.active_revision}</code>
              </dd>
              <dt>Saved revision</dt>
              <dd>
                <code>{state.saved_revision}</code>
              </dd>
            </dl>
          </HeaderCard>
          {configurationSections.map(({ id, title }) => (
            <HeaderCard key={id} title={title}>
              <h3>Saved host settings</h3>
              <SectionSummary configuration={state.saved} section={id} />
              {state.restart_required && (
                <>
                  <h3>API startup snapshot</h3>
                  <SectionSummary configuration={state.active} section={id} />
                </>
              )}
              {id === "tls" &&
                state.active.environment !== "single_user" &&
                state.active.tls_mode === "azure_dns" && (
                  <ManagedCertificateStatus revision={state.active_revision} />
                )}
              {id === "music_sharing" && <SharingWorkerStatus revision={state.saved_revision} />}
            </HeaderCard>
          ))}
        </>
      )}
    </>
  );
}

export function sharingWorkerEvidence(
  worker: WorkerStatus | undefined,
  revision: string,
  fresh: boolean,
): string {
  if (!fresh) return "Worker sharing status is unknown. Refresh the status before relying on it.";
  if (!worker) return "Worker sharing status is unknown. The API has no worker status snapshot.";
  if (!worker.online)
    return "The worker is offline or its heartbeat is stale. Saved sharing settings are not confirmed active.";
  if (worker.stopping)
    return "The worker is stopping. Saved sharing settings are not confirmed active.";
  if (worker.active_revision !== revision)
    return "The worker runs a different configuration revision. Stop all components, validate the configuration, then restart them.";
  return "The worker heartbeat confirms this saved configuration revision. This does not prove that peers can connect or that every folder is available.";
}

export function ManagedCertificateStatus({ revision }: { revision: string }) {
  const resource = useResource(
    (signal) => request<BackendCertificateStatus>("/api/system/certificates/status", { signal }),
    `managed-certificate:${revision}`,
    15000,
  );
  const fresh =
    !resource.loading && !resource.error && resource.data?.configuration_revision === revision;
  const value = fresh ? resource.data?.certificate : undefined;
  const time = (seconds: number | null) => {
    if (seconds === null) return "Not recorded";
    const date = new Date(seconds * 1000);
    return Number.isSafeInteger(seconds) && !Number.isNaN(date.getTime())
      ? date.toLocaleString()
      : "Invalid timestamp. Use local recovery.";
  };
  return (
    <div>
      <h3>Active certificate status</h3>
      {!value ? (
        <p role="status">Certificate status is unknown. Refresh before relying on it.</p>
      ) : (
        <>
          <dl className="properties">
            <dt>Lifecycle phase</dt>
            <dd>{value.phase.replaceAll("_", " ")}</dd>
            <dt>Certificate expiry</dt>
            <dd>{time(value.expires_at)}</dd>
            <dt>Renewal time</dt>
            <dd>{time(value.renew_at)}</dd>
            <dt>Next attempt</dt>
            <dd>{time(value.next_attempt)}</dd>
            <dt>Last success</dt>
            <dd>{time(value.last_success)}</dd>
          </dl>
          {value.expires_at !== null && value.expires_at * 1000 <= Date.now() && (
            <p role="alert">The active certificate has expired. Use local recovery.</p>
          )}
          {value.recovery_required && <p role="alert">Local certificate recovery is required.</p>}
          {value.cleanup_pending && (
            <p role="status">DNS cleanup is pending. The recorded certificate is retained.</p>
          )}
        </>
      )}
      <Alert error={resource.error} />
      <Button variant="ghost" disabled={resource.loading} onClick={resource.refresh}>
        Refresh certificate status
      </Button>
    </div>
  );
}

function SharingWorkerStatus({ revision }: { revision: string }) {
  const status = useResource(
    (signal) => request<LocalStatus>("/api/local/status", { signal }),
    `sharing-worker:${revision}`,
    5000,
  );
  const fresh = !status.loading && !status.error && status.data !== undefined;
  return (
    <div>
      <p role="status">{sharingWorkerEvidence(status.data?.worker, revision, fresh)}</p>
      {fresh && status.data?.worker?.active_revision && (
        <p>
          Worker revision: <code>{status.data.worker.active_revision}</code>.
        </p>
      )}
      <Alert error={status.error} />
      <Button variant="ghost" disabled={status.loading} onClick={status.refresh}>
        Refresh worker status
      </Button>
    </div>
  );
}

function SectionSummary({
  configuration: value,
  section,
}: {
  configuration: BackendConfigurationState["active"];
  section: ConfigurationSection;
}) {
  const acquisition = value.production_worker?.acquisition ?? value.local_acquisition;
  const rows: [string, ReactNode][] =
    section === "general"
      ? [
          [
            "Access mode",
            value.environment === "single_user"
              ? "Single user · anonymous HTTP"
              : value.environment === "development"
                ? "Development · anonymous HTTPS"
                : "Production · Entra HTTPS",
          ],
          ["Listen address", value.listen],
          ["Browser origin", value.origin],
          ["Browser assets", value.browser_assets ?? "Not configured"],
        ]
      : section === "identity"
        ? value.environment === "single_user"
          ? [["Authentication", "Disabled. Saved Entra references are inactive."]]
          : [
              ["Entra tenant", configured(value.tenant_id_configured)],
              ["Authorized Entra object", configured(value.object_id_configured)],
              ["Entra client", configured(value.client_id_configured)],
              ["Entra secret file", configured(value.client_secret_file_configured)],
            ]
        : section === "tls"
          ? value.environment === "single_user"
            ? [["TLS", "Not enabled. Single-user HTTP needs no certificate or Azure setup."]]
            : value.tls_mode === "azure_dns"
              ? [
                  ["Certificate source", "Let's Encrypt with Azure DNS"],
                  ["ACME environment", value.managed_tls?.environment ?? "Not configured"],
                  ["Certificate state", value.managed_tls?.state_directory ?? "Not configured"],
                  ["Azure DNS zone", value.managed_tls?.zone ?? "Not configured"],
                  ["DNS tenant", configured(value.managed_tls?.tenant_id_configured ?? false)],
                  ["DNS client", configured(value.managed_tls?.client_id_configured ?? false)],
                  [
                    "DNS secret file",
                    configured(value.managed_tls?.client_secret_file_configured ?? false),
                  ],
                ]
              : [
                  ["TLS certificate file", value.certificate_file ?? "Not configured"],
                  ["TLS private-key file", configured(value.private_key_file_configured)],
                ]
          : section === "storage"
            ? [
                ["Local database", value.database],
                [
                  "Provider cache",
                  value.cache ? "Shared private file cache" : "Legacy SQLite cache",
                ],
                ...(value.cache
                  ? ([
                      ["Cache root", value.cache.root],
                      ["Maximum cache item", `${value.cache.item_bytes} bytes`],
                      ["Maximum cache storage", `${value.cache.total_bytes} bytes`],
                      ["Maximum cache entries", value.cache.entries],
                    ] satisfies [string, ReactNode][])
                  : []),
              ]
            : section === "music_providers"
              ? [
                  ["Discovery providers", value.services.discovery.join(", ") || "Disabled"],
                  ["Metadata providers", value.services.metadata.join(", ") || "Disabled"],
                  ["Artwork providers", value.services.artwork.join(", ") || "Disabled"],
                  ["Acquisition providers", value.services.acquisition.join(", ") || "Disabled"],
                  ["Artist photo source", value.services.artist_images.join(", ") || "Disabled"],
                ]
              : section === "music_sharing"
                ? [
                    ["Access", value.production_worker?.sharing?.policy.access ?? "none"],
                    ["Shared folders", value.production_worker?.sharing?.policy.roots.length ?? 0],
                    [
                      "Allowlist usernames",
                      value.production_worker?.sharing?.policy.allowlist.join(", ") || "None",
                    ],
                    ["Peer listener", value.production_worker?.sharing?.listen ?? "Not configured"],
                    [
                      "Account",
                      value.production_worker?.sharing?.account
                        ? configured(
                            value.production_worker.sharing.account.credentials_file_configured,
                          )
                        : "Use production acquisition account",
                    ],
                    [
                      "Activation",
                      "Stop all components, edit and validate the file, then restart them.",
                    ],
                    ...(value.production_worker?.sharing?.policy.roots.map(
                      (root) =>
                        [`Public alias · binding ${root.binding_id}`, root.alias] satisfies [
                          string,
                          ReactNode,
                        ],
                    ) ?? []),
                  ]
                : [
                    ["Production worker", value.production_worker ? "Configured" : "Disabled"],
                    ["Queue capacity", value.production_worker?.queue_capacity ?? "Not configured"],
                    [
                      "Development acquisition",
                      value.local_acquisition ? "Configured · development only" : "Disabled",
                    ],
                    ...(acquisition
                      ? ([
                          ["Private staging root", acquisition.staging_root],
                          [
                            "Soulseek credential file",
                            configured(acquisition.credentials_file_configured),
                          ],
                          ["Soulseek server", acquisition.server],
                          [
                            "Plaintext login acknowledgement",
                            acquisition.acknowledge_plaintext_login
                              ? "Acknowledged"
                              : "Not acknowledged",
                          ],
                        ] satisfies [string, ReactNode][])
                      : []),
                  ];
  return (
    <dl className="properties">
      {rows.map(([name, content]) => (
        <div className="configuration-property" key={name}>
          <dt>{name}</dt>
          <dd>{content}</dd>
        </div>
      ))}
    </dl>
  );
}
