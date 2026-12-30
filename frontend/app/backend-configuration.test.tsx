import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BackendConfigurationState } from "../src/generated/BackendConfigurationState";
import {
  BackendConfiguration,
  DiagnosticsPage,
  sharingWorkerEvidence,
  ManagedCertificateStatus,
} from "./BackendConfiguration";
import { useResource } from "./hooks";
import { ArtistPhotoManager } from "./Catalog";

vi.mock("./hooks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./hooks")>()),
  useResource: vi.fn(),
}));

const configuration: BackendConfigurationState["active"] = {
  production_worker: null,
  environment: "development",
  system_settings_read_only: false,
  services: {
    discovery: ["musicbrainz"],
    metadata: ["musicbrainz"],
    artwork: ["cover-art-archive"],
    acquisition: ["soulseek"],
    artist_images: [],
  },
  cache: { root: "generated-cache", item_bytes: 9437184, total_bytes: 134217728, entries: 64 },
  database: "generated-database",
  listen: "127.0.0.1:8443",
  origin: "https://localhost:8443",
  tenant_id_configured: false,
  object_id_configured: false,
  client_id_configured: false,
  client_secret_file_configured: false,
  certificate_file: "generated-certificate",
  private_key_file_configured: true,
  tls_mode: "manual",
  managed_tls: null,
  browser_assets: "generated-browser",
  local_acquisition: null,
};
const state: BackendConfigurationState = {
  active: configuration,
  saved: configuration,
  active_revision: "a".repeat(64),
  saved_revision: "a".repeat(64),
  restart_required: false,
  saved_requires_validation: false,
  changed_sections: [],
};
function render(data: BackendConfigurationState | undefined, error?: Error, loading = false) {
  vi.mocked(useResource).mockImplementation((_load, key) => ({
    data:
      key === "music-search-settings:0"
        ? { version: 1, enabled: true, host_enabled: true, discovery_enabled: true }
        : data,
    error,
    loading,
    refresh: vi.fn(),
  }));
  return renderToStaticMarkup(<BackendConfiguration />);
}
beforeEach(() => {
  vi.mocked(useResource).mockReset();
  vi.unstubAllGlobals();
});

describe("operator-owned host configuration", () => {
  it("keeps host diagnostics out of settings under either policy", () => {
    for (const readOnly of [false, true]) {
      const value = { ...configuration, system_settings_read_only: readOnly };
      const markup = render({ ...state, active: value, saved: value });
      expect(markup).not.toContain("generated-browser");
      expect(markup).not.toContain("Active revision");
      expect(markup).not.toContain("Host settings are managed outside the app");
      expect(markup).not.toContain("Library folder changes can restart");
      expect(markup).toContain("Configuration sections");
      expect(markup).toContain('aria-label="Refresh settings"');
      expect(markup).toContain('class="design-card-header"');
      expect(markup).not.toContain("<form");
      expect(markup).not.toContain("Save changes");
      expect(markup).not.toContain(">Reload</button>");
    }
  });
  it("keeps host summaries and revisions out of every settings section", () => {
    for (const section of [
      "general",
      "identity",
      "tls",
      "storage",
      "music_search",
      "music_artwork",
      "music_artist_photos",
      "music_acquisition",
      "music_sharing",
    ]) {
      vi.stubGlobal("location", { hash: `#/settings?section=${section}` });
      const markup = render(state);
      expect(markup).not.toContain('href="#/diagnostics"');
      expect(markup).not.toContain("Saved revision");
      expect(markup).not.toContain(state.active_revision);
      expect(markup).not.toContain("Queue capacity");
      expect(markup).not.toContain("generated-database");
    }
  });
  it.each([
    ["general", "General settings define the server address and browser access."],
    ["identity", "Identity settings define Microsoft Entra sign-in and administrator access."],
    ["tls", "TLS settings define how the server secures HTTPS connections."],
    ["storage", "Storage and cache settings define where application data is kept."],
    ["music_search", "Music search services find artists, albums and tracks."],
    ["music_artwork", "Album artwork services provide artwork for exact album releases."],
    ["music_artist_photos", "Artist photo services provide photos of artists."],
    ["music_acquisition", "Manage the Soulseek account used for music acquisition."],
    [
      "music_sharing",
      "Sharing settings define which library folders can be shared through Soulseek.",
    ],
  ])("describes the %s settings section", (section, description) => {
    vi.stubGlobal("location", { hash: `#/settings?section=${section}` });
    expect(render(state)).toContain(`<p class="muted">${description}</p>`);
  });
  it("does not show retained diagnostics after a failed refresh", () => {
    render(state, new Error("Refresh failed"));
    const markup = renderToStaticMarkup(<DiagnosticsPage />);
    expect(markup).toContain("Refresh failed");
    expect(markup).not.toContain("generated-browser");
    expect(markup).not.toContain(state.active_revision);
  });
  it("keeps saved and active revisions distinct on the separate diagnostics page", () => {
    const changed = {
      ...state,
      saved: { ...configuration, origin: "https://localhost:9443" },
      saved_revision: "b".repeat(64),
      restart_required: true,
      saved_requires_validation: true,
      changed_sections: ["general" as const],
    };
    const markup = render(changed);
    expect(markup).toContain("Saved host settings are not active");
    expect(markup).toContain("coordinated restart is required");
    expect(markup).not.toContain("https://localhost:9443");
    expect(markup).not.toContain("https://localhost:8443");
    const diagnostics = renderToStaticMarkup(<DiagnosticsPage />);
    expect(diagnostics).toContain("https://localhost:9443");
    expect(diagnostics).toContain("https://localhost:8443");
    expect(diagnostics).toContain(changed.saved_revision);
    expect(diagnostics).toContain(changed.active_revision);
    expect(diagnostics).toContain("does not confirm the separate worker configuration");
  });
  it("labels retained values after refresh failure or while refreshing", () => {
    expect(render(state, new Error("Refresh failed"))).toContain("last loaded values are shown");
    expect(render(state, undefined, true)).toContain("Refreshing settings");
    expect(render(undefined)).toContain("Loading settings");
  });
  it("keeps SQLite output and library controls separate from host ownership", () => {
    vi.mocked(useResource).mockReturnValue({
      data: state,
      error: undefined,
      loading: false,
      refresh: vi.fn(),
    });
    const markup = renderToStaticMarkup(
      <BackendConfiguration
        output={
          <form aria-label="Shared SQLite policy">
            <button>Save output policy</button>
          </form>
        }
        roots={<button>Register library root</button>}
      />,
    );
    expect(markup).toContain("Save output policy");
    expect(markup).toContain("Register library root");
  });
  it("only enables artist photo management with fresh, writable configuration", () => {
    const enabled: BackendConfigurationState["active"] = {
      ...configuration,
      services: { ...configuration.services, artist_images: ["wikimedia-commons"] },
    };
    vi.mocked(useResource).mockReturnValue({
      data: { ...state, active: enabled },
      error: undefined,
      loading: false,
      refresh: vi.fn(),
    });
    const writable = renderToStaticMarkup(<ArtistPhotoManager artistId="artist-id" />);
    expect(writable).toContain('value="artist-id"');
    expect(writable).not.toContain('<fieldset disabled="">');

    vi.mocked(useResource).mockReturnValue({
      data: { ...state, active: enabled, saved: { ...enabled, system_settings_read_only: true } },
      error: undefined,
      loading: false,
      refresh: vi.fn(),
    });
    expect(renderToStaticMarkup(<ArtistPhotoManager artistId="artist-id" />)).toContain(
      '<fieldset disabled="">',
    );

    vi.mocked(useResource).mockReturnValue({
      data: { ...state, active: enabled },
      error: new Error("Configuration unavailable"),
      loading: false,
      refresh: vi.fn(),
    });
    const failed = renderToStaticMarkup(<ArtistPhotoManager artistId="artist-id" />);
    expect(failed).toContain("Configuration unavailable");
    expect(failed).toContain("Retry photo settings");
    expect(failed).not.toContain("Check and save a photo");
  });
  it("uses the same music section names and order in navigation and the picker", () => {
    vi.mocked(useResource).mockReturnValue({
      data: state,
      error: undefined,
      loading: false,
      refresh: vi.fn(),
    });
    const markup = renderToStaticMarkup(<BackendConfiguration output={<div />} roots={<div />} />);
    const expected = [
      "Libraries",
      "Soulseek",
      "Music files",
      "Music search",
      "Album artwork",
      "Artist photos",
      "Sharing",
    ];
    const picker = markup.match(/<optgroup label="Media · Music">(.*?)<\/optgroup>/)?.[1] ?? "";
    const nav = markup.match(/<nav class="configuration-navigation".*?<\/nav>/)?.[0] ?? "";
    expect(
      [...picker.matchAll(/<option[^>]*>([^<]+)<\/option>/g)].map((match) => match[1]),
    ).toEqual(expected);
    expect(
      [
        ...nav.matchAll(
          /<span>(Libraries|Soulseek|Music files|Music search|Album artwork|Artist photos|Sharing)<\/span>/g,
        ),
      ].map((match) => match[1]),
    ).toEqual(expected);
  });
  it("shows Album artwork as a placeholder without provider controls", () => {
    vi.stubGlobal("location", { hash: "#/settings?section=music_artwork" });
    const markup = render(state);
    expect(markup).toContain("<h2>Album artwork</h2>");
    expect(markup).toContain("Settings are not available yet.");
    expect(markup).not.toContain("Artist photo links");
  });
  it("shows the MusicBrainz switch in Music search", () => {
    vi.stubGlobal("location", { hash: "#/settings?section=music_search" });
    const markup = render(state);
    expect(markup).toContain("Enable MusicBrainz");
    expect(markup).toContain('role="switch"');
    expect(markup).not.toContain("Settings are not available yet.");
  });
  it("explains when MusicBrainz cannot be changed under a read-only policy", () => {
    vi.stubGlobal("location", { hash: "#/settings?section=music_search" });
    const active = { ...configuration, system_settings_read_only: true };
    const markup = render({ ...state, active, saved: active });
    expect(markup).toContain("System settings are read-only.");
    expect(markup).toMatch(/<input[^>]*disabled[^>]*role="switch"/);
  });
  it("shows guarded artist photo controls in the Artist photos section", () => {
    vi.stubGlobal("location", { hash: "#/settings?section=music_artist_photos" });
    const enabled = {
      ...state,
      active: {
        ...configuration,
        services: {
          ...configuration.services,
          artist_images: ["wikimedia-commons" as const],
        },
      },
      saved: {
        ...configuration,
        services: {
          ...configuration.services,
          artist_images: ["wikimedia-commons" as const],
        },
      },
    };
    const markup = render(enabled);
    expect(markup).toContain("<h2>Artist photos</h2>");
    expect(markup).toContain("Artist photo links");
    expect(markup).toContain("MusicBrainz artist ID");
    expect(markup).toContain("Commons File title");
  });
  it("disables artist photo writes when configuration is read-only", () => {
    vi.stubGlobal("location", { hash: "#/settings?section=music_artist_photos" });
    const enabledReadOnly = {
      ...state,
      active: {
        ...configuration,
        system_settings_read_only: true,
        services: {
          ...configuration.services,
          artist_images: ["wikimedia-commons" as const],
        },
      },
    };
    const markup = render(enabledReadOnly);
    expect(markup).toContain("Artist photo links");
    expect(markup).toMatch(/<fieldset[^>]*disabled[^>]*>/);
  });
  it.each([
    ["music_musicbrainz", "Music search"],
    ["music_cover_art_archive", "Album artwork"],
    ["music_wikimedia", "Artist photos"],
    ["music_providers", "Artist photos"],
  ])("opens the purpose-based section for the previous %s link", (section, title) => {
    vi.stubGlobal("location", { hash: `#/settings?section=${section}` });
    expect(render(state)).toContain(`<h2>${title}</h2>`);
  });
  it("keeps sharing values out of settings and shows production worker diagnostics", () => {
    vi.stubGlobal("location", { hash: "#/settings?section=music_sharing" });
    const markup = render(state);
    expect(markup).not.toContain('href="#/diagnostics"');
    expect(markup).not.toContain("Worker sharing status");
    expect(markup).not.toContain("API configuration snapshot");
    expect(markup).not.toContain("Shared folders");
    expect(renderToStaticMarkup(<DiagnosticsPage />)).toContain("Worker sharing status");

    vi.stubGlobal("location", {
      hash: "#/settings?section=music_sharing",
    });
    const production = {
      ...state,
      active: { ...configuration, environment: "production" as const },
      saved: { ...configuration, environment: "production" as const },
    };
    expect(render(production)).not.toContain("Shared folders");
    vi.mocked(useResource)
      .mockReturnValueOnce({ data: production, error: undefined, loading: false, refresh: vi.fn() })
      .mockReturnValueOnce({
        data: {
          worker: {
            online: true,
            stopping: false,
            active_revision: production.saved_revision,
          },
        },
        error: undefined,
        loading: false,
        refresh: vi.fn(),
      });
    const diagnostics = renderToStaticMarkup(<DiagnosticsPage />);
    expect(diagnostics).toContain("Shared folders");
    expect(diagnostics).toContain(
      "The worker heartbeat confirms this saved configuration revision",
    );
  });
  it("moves acquisition details to diagnostics and keeps the account form", () => {
    vi.stubGlobal("location", { hash: "#/settings?section=music_acquisition" });
    const value = {
      ...configuration,
      production_worker: {
        queue_capacity: 7,
        sharing: null,
        acquisition: {
          staging_root: "generated-staging",
          credentials_file_configured: true,
          server: "8.8.8.8:2242",
          acknowledge_plaintext_login: true,
        },
      },
    };
    const markup = render({ ...state, active: value, saved: value });
    const headerStart = markup.indexOf("<h2>Soulseek</h2>");
    const accountStart = markup.indexOf("<h3>Soulseek account</h3>");
    expect(headerStart).toBeGreaterThan(-1);
    expect(accountStart).toBeGreaterThan(headerStart);
    expect(markup).not.toContain("generated-staging");
    expect(markup).not.toContain("Queue capacity");
    expect(markup).toMatch(/<input[^>]*type="password"[^>]*disabled/);
    const diagnostics = renderToStaticMarkup(<DiagnosticsPage />);
    expect(diagnostics).toContain("generated-staging");
    expect(diagnostics).toContain("Queue capacity");
    expect(diagnostics).toContain("value hidden");
    expect(diagnostics).not.toContain("<form");
  });
});

describe("current runtime evidence", () => {
  it("uses the fresh worker heartbeat rather than the API snapshot", () => {
    const worker = {
      online: true,
      stopping: false,
      active_revision: state.saved_revision,
      capacity: 64,
      unfinished: 0,
      active: 0,
    };
    expect(sharingWorkerEvidence(worker, state.saved_revision, true)).toContain(
      "heartbeat confirms",
    );
    expect(sharingWorkerEvidence(worker, "another-revision", true)).toContain(
      "different configuration revision",
    );
    expect(sharingWorkerEvidence(worker, state.saved_revision, false)).toContain("unknown");
    expect(
      sharingWorkerEvidence({ ...worker, online: false }, state.saved_revision, true),
    ).toContain("offline");
    expect(
      sharingWorkerEvidence({ ...worker, stopping: true }, state.saved_revision, true),
    ).toContain("stopping");
    expect(sharingWorkerEvidence(undefined, state.saved_revision, true)).toContain("unknown");
  });
  it("hides certificate dates after a failed refresh or a changed configuration key", () => {
    const certificate = {
      phase: "ready",
      active_generation: 1,
      expires_at: 2000000000,
      renew_at: 1900000000,
      next_attempt: null,
      attempts: 0,
      last_success: 1800000000,
      recovery_required: false,
      cleanup_pending: false,
    };
    for (const resource of [
      { data: { configuration_revision: "other", certificate }, loading: false, error: undefined },
      {
        data: { configuration_revision: "current", certificate },
        loading: false,
        error: new Error("Refresh failed"),
      },
    ]) {
      vi.mocked(useResource).mockReturnValue({ ...resource, refresh: vi.fn() });
      const markup = renderToStaticMarkup(<ManagedCertificateStatus revision="current" />);
      expect(markup).toContain("Certificate status is unknown");
      expect(markup).not.toContain("Certificate expiry");
    }
  });
});
