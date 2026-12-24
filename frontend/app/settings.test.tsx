import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Settings } from "./Catalog";
import { LibraryFolders } from "./LibraryFolders";
import { InsetSubcard, TextField } from "./components/ui";
import type { Location } from "../src/generated/Location";
import type { LibrarySetup } from "../src/generated/LibrarySetup";
import { defaultAudioSettings as settings } from "./test-fixtures/audio";

describe("text field notes", () => {
  it("adds the note to existing accessible descriptions", () => {
    const markup = renderToStaticMarkup(
      <TextField id="location" aria-describedby="other-description" note="Enter a host path." />,
    );
    expect(markup).toContain('aria-describedby="other-description location-note"');
    expect(markup).toContain('id="location-note"');
  });

  describe("inset subcards", () => {
    it("uses a labelled section for content and a disabled fieldset for controls", () => {
      const section = renderToStaticMarkup(
        <InsetSubcard title="Current folder">D:\Music</InsetSubcard>,
      );
      const fieldset = renderToStaticMarkup(
        <InsetSubcard title="Accepted audio profiles" as="fieldset" disabled>
          <input type="checkbox" />
        </InsetSubcard>,
      );
      expect(section).toContain('<section class="inset-subcard" aria-label="Current folder">');
      expect(section).toContain("<h3>Current folder</h3>");
      expect(fieldset).toContain('<fieldset class="inset-subcard" disabled="">');
      expect(fieldset).toContain("<legend>Accepted audio profiles</legend>");
    });
  });

  it("keeps an existing description without a note", () => {
    const markup = renderToStaticMarkup(
      <TextField id="location" aria-describedby="other-description" />,
    );
    expect(markup).toContain('aria-describedby="other-description"');
    expect(markup).not.toContain('id="location-note"');
  });
});

function render(props: Partial<React.ComponentProps<typeof Settings>> = {}) {
  return renderToStaticMarkup(
    <Settings
      settings={settings}
      locations={[]}
      policy={{ read_only: true }}
      onSaved={() => {}}
      onReload={() => {}}
      {...props}
    />,
  );
}

describe("system library settings", () => {
  it("shows first-run setup as a popover and reuses the library folder control", () => {
    const setup: LibrarySetup = {
      primary_id: null,
      primary_error: null,
      output_configured: false,
      folders: [],
    };
    const markup = render({
      librarySetup: setup,
      locations: [],
      policy: { read_only: false },
    });
    expect(markup).toContain('class="first-run-dialog"');
    expect(markup).toContain("Configure your Music library");
    expect(markup).toContain("Primary library");
    expect(markup).toContain("Backup libraries");
    expect(markup).toContain("No primary folder selected.");
    expect(markup).not.toContain('href="#/setup"');
  });

  it("keeps an offline saved primary configured and offers setup reload", () => {
    const setup: LibrarySetup = {
      primary_id: 1,
      primary_error: "The saved library is offline.",
      output_configured: false,
      folders: [],
    };
    const markup = render({
      librarySetup: setup,
      locations: [],
      policy: { read_only: false },
    });
    expect(markup).toContain("Configure your Music library");
    expect(markup).toContain("The saved library could not be verified");
    expect(markup).toContain("Check setup again");
  });

  it("offers eligible host folder registration from the shared folder card", () => {
    const setup: LibrarySetup = {
      primary_id: null,
      primary_error: null,
      output_configured: false,
      folders: [
        {
          root_id: "main",
          display_path: "D:\\Music",
          paired: false,
          location_id: null,
        },
      ],
    };
    const markup = renderToStaticMarkup(
      <LibraryFolders
        locations={[]}
        setup={setup}
        readOnly={false}
        disabled={false}
        onChanged={() => {}}
      />,
    );
    expect(markup).toContain("D:\\Music");
    expect(markup).toContain("Select a configured folder");
    expect(markup).toContain("Use as primary");
  });

  it.each([true, undefined])("shows saved values without enabling writes (%s)", (readOnly) => {
    const markup = render({
      policy: readOnly === undefined ? undefined : { read_only: readOnly },
    });
    expect(markup).toContain("This form is read-only.");
    expect(markup).toContain("MP3");
    expect(markup).toContain("400 × 400 px");
    expect(markup).toContain("&lt;Album Artist&gt;");
    expect(markup).toContain("&lt;Title&gt;.&lt;ext&gt;");
    expect(markup).not.toContain("<form");
  });

  it.each([
    ["small", "200 × 200 px"],
    ["large", "800 × 800 px"],
    [null, "Legacy · up to 1200 × 1200 px"],
  ] as const)("shows the saved artwork target %s", (artworkSize, label) => {
    const markup = render({
      settings: { ...settings, settings: { ...settings.settings, artwork_size: artworkSize } },
    });
    expect(markup).toContain(label);
  });

  it("enables typed editing only with explicit permission", () => {
    const markup = render({ policy: { read_only: false } });
    expect(markup).toContain("<form");
    expect(markup).toContain(">Save</button>");
    expect(markup).toContain("Manage the application and shared Music library.");
    expect(markup).toContain("<h2>Music files</h2>");
    expect(markup).toContain(
      "Set audio formats, artwork size, file names and tag rules for new music.",
    );
    expect(markup).toContain("Manage the primary library and backup folders.");
    expect(markup).toContain("400 × 400 px · Recommended");
    expect(markup).not.toContain("Legacy ·");
    expect(markup).toContain('value="&lt;Title&gt;.&lt;ext&gt;"');
  });

  it.each([true, false])(
    "uses library folder subcards for music settings (read-only: %s)",
    (readOnly) => {
      const markup = render({ policy: { read_only: readOnly } });
      for (const title of [
        "Audio profiles",
        "Preferred profile and artwork",
        "File names",
        "Tag policy",
        "Primary library",
        "Backup libraries",
      ]) {
        expect(markup).toContain(
          `<section class="subcard" aria-label="${title}"><header class="subcard-header"><h3>${title}</h3>`,
        );
      }
    },
  );

  it("shows separate accepted and preferred combinations and root configuration", () => {
    const markup = render({ policy: { read_only: false } });
    expect(markup).toContain(
      '<fieldset class="inset-subcard"><legend>Accepted audio profiles</legend>',
    );
    expect(markup).toContain("Preferred audio profile");
    expect(markup.match(/type="checkbox"/g)).toHaveLength(8);
    expect(markup.match(/type="checkbox"[^>]*checked/g)).toHaveLength(2);
    expect(markup).toContain("320 kbps CBR");
    expect(markup).toContain("Lossless (no fixed bitrate)");
    expect(markup).toContain("MP3 VBR requires actual bitrate variation.");
    expect(markup).toContain("M4A is not supported.");
    expect(markup).not.toContain('value="m4a"');
    expect(markup).toMatch(/<option value="mp3_cbr320" selected/);
    expect(markup).not.toMatch(/<option value="mp3_cbr128"/);
    expect(markup).toContain("No primary folder selected.");
    expect(markup).toContain("Add backup");
    expect(markup).not.toContain("Use as primary");
    expect(markup).not.toContain("Server folder path");
    expect(markup).not.toContain("Read-only library indexing");
    expect(markup).toContain('href="#/library-scans"');
  });

  describe("unified library folder settings", () => {
    const locations: Location[] = [
      {
        id: 1,
        root: "primary",
        display_path: "D:\\Music",
        kind: "main",
        coverage: "complete",
        observed_at: null,
        last_error: null,
        native_identity: "primary-id",
        scan_only: false,
      },
      {
        id: 2,
        root: "backup",
        display_path: "E:\\Music",
        kind: "backup",
        coverage: "incomplete",
        observed_at: null,
        last_error: null,
        native_identity: "backup-id",
        scan_only: false,
      },
    ];

    it("uses one Save and accessible backup removal without the old Check controls", () => {
      const markup = renderToStaticMarkup(
        <LibraryFolders
          locations={locations}
          setup={undefined}
          readOnly={false}
          disabled={false}
          onChanged={() => {}}
        />,
      );
      expect(markup).toContain("D:\\Music");
      expect(markup).toContain("E:\\Music");
      expect(markup).toContain('aria-label="Backup folders"');
      expect(markup).toContain('aria-label="Remove E:\\Music" title="Remove E:\\Music"');
      expect(markup).toContain('aria-label="Edit primary folder" title="Edit primary folder"');
      expect(markup.match(/>Save<\/button>/g)).toHaveLength(1);
      const backupHeader = markup.indexOf("<h3>Backup libraries</h3>");
      const backupHeaderEnd = markup.indexOf("</header>", backupHeader);
      expect(markup.slice(backupHeader, backupHeaderEnd)).toContain(
        'aria-label="Add backup" title="Add backup"',
      );
      expect(markup).not.toContain("Check backup changes");
      expect(markup).not.toContain("Restart and apply");
      expect(markup).not.toContain("Save waits for unfinished work");
      expect(markup).not.toContain("View Library scans");
    });

    it.each([
      { readOnly: true, disabled: false },
      { readOnly: false, disabled: true },
    ])("disables every folder command while writes are unavailable (%j)", (props) => {
      const markup = renderToStaticMarkup(
        <LibraryFolders locations={locations} setup={undefined} {...props} onChanged={() => {}} />,
      );
      const buttons = markup.match(/<button\b[^>]*>/g) ?? [];
      expect(buttons.length).toBeGreaterThan(0);
      expect(buttons.every((button) => button.includes("disabled"))).toBe(true);
      expect(markup).toContain("Status unavailable");
      expect(markup).not.toContain("Last full scan completed");
    });
  });

  it("requires a preferred choice within the accepted combinations", () => {
    const markup = render({
      policy: { read_only: false },
      settings: {
        ...settings,
        policy: { ...settings.policy, accepted: ["flac_lossless"] },
      },
    });
    expect(markup).toContain("Choose an accepted profile");
    expect(markup).toContain("Select at least one accepted profile");
    expect(markup).toMatch(/<button[^>]*type="submit"[^>]*disabled/);
  });

  it("shows legacy accepted choices and hides all root writes in read-only mode", () => {
    const markup = render({
      settings: { ...settings, settings: { ...settings.settings, accepted_formats: null } },
    });
    expect(markup).toContain("MP3");
    expect(markup).toContain("Lossless");
    expect(markup).not.toContain("Register library root");
    expect(markup).not.toContain("<form");
  });

  it("uses the effective Rust policy rather than the legacy codec fields", () => {
    const markup = render({
      settings: {
        ...settings,
        policy: {
          version: 1,
          accepted: ["mp3_cbr128", "mp3_vbr", "flac_lossless"],
          preferred: "mp3_cbr128",
        },
      },
    });
    expect(markup).toContain("128 kbps CBR");
    expect(markup).toContain("MP3 · VBR (actual bitrate variation)");
    expect(markup).not.toContain("320 kbps");
  });

  it("shows read failures instead of reporting missing setup", () => {
    const markup = render({
      settings: undefined,
      policy: undefined,
      error: new Error("Setup is unavailable."),
    });
    expect(markup).toContain('role="alert"');
    expect(markup).toContain("Setup is unavailable.");
    expect(markup).toContain("Refresh settings");
  });

  it("disables cached editors during a failed or pending refresh", () => {
    for (const props of [{ loading: true }, { error: new Error("Refresh failed.") }]) {
      const markup = render({ policy: { read_only: false }, ...props });
      expect(markup).toMatch(/<button[^>]*type="submit"[^>]*disabled/);
      expect(markup).toMatch(/<input[^>]*disabled/);
    }
  });

  it("keeps loading distinct from missing configuration", () => {
    const markup = render({ settings: undefined, loading: true });
    expect(markup).toContain("Loading system output settings");
    expect(markup).toContain("Loading library folders");
    expect(markup).not.toContain("Run local setup.");
  });
});
