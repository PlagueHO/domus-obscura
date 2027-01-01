import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Location } from "../src/generated/Location";
import type { LibrarySetup } from "../src/generated/LibrarySetup";
import {
  LibraryFolderList,
  LibraryFolderRegistration,
  libraryFolder,
  needsLibrarySetup,
} from "./LibrarySetup";

const primary: Location = {
  id: 1,
  root: "storage-root:main",
  display_path: "\\\\plagueserver\\Music",
  kind: "main",
  coverage: "complete",
  observed_at: 1,
  last_error: null,
  native_identity: "fixture",
};
const setup: LibrarySetup = {
  primary_id: 1,
  primary_error: null,
  output_configured: true,
  folders: [
    { root_id: "main", display_path: "\\\\plagueserver\\Music", paired: false, location_id: 1 },
  ],
};

describe("library setup", () => {
  it("uses the saved path and plain role instead of an internal storage key", () => {
    expect(libraryFolder(primary)).toBe("\\\\plagueserver\\Music");
    expect(libraryFolder({ ...primary, display_path: "\\\\?\\UNC\\server\\Music" })).toBe(
      "\\\\server\\Music",
    );
    const markup = renderToStaticMarkup(<LibraryFolderList locations={[primary]} />);
    expect(markup).toContain("<h3>Primary library</h3>");
    expect(markup).toContain("Last full scan completed");
    expect(markup).not.toContain("Bound root");
    expect(markup).not.toContain("<strong>storage-root:");
  });

  it("lists the primary library first with a named status icon", () => {
    const markup = renderToStaticMarkup(
      <LibraryFolderList
        locations={[
          { ...primary, id: 2, kind: "backup", coverage: "incomplete", observed_at: null },
          primary,
        ]}
      />,
    );
    expect(markup.indexOf("Primary library")).toBeLessThan(markup.indexOf("Backup library"));
    expect(markup).toContain('title="Scanned"');
    expect(markup).toContain('title="Needs attention"');
  });

  it("registers only selected folders and offers no path field or separate backup scan", () => {
    const markup = renderToStaticMarkup(
      <LibraryFolderRegistration
        setup={{
          ...setup,
          folders: [
            ...setup.folders,
            { root_id: "copy", display_path: "D:\\Backup", paired: false, location_id: null },
          ],
        }}
        locations={[primary]}
        disabled={false}
        onChanged={() => {}}
      />,
    );
    expect(markup).toContain("D:\\Backup");
    expect(markup).toContain("Add backup library");
    expect(markup).not.toContain("<input");
    expect(markup).not.toContain('value="false:main"');
    expect(markup).not.toContain(">Scan ");
    expect(markup).toContain("Stop the API and workers");
  });

  it("keeps automatic scan failures distinct from current coverage in scan details", () => {
    const markup = renderToStaticMarkup(
      <LibraryFolderList
        locations={[
          {
            ...primary,
            coverage: "scanning",
            automatic_scan: {
              location_id: primary.id,
              state: "complete",
              last_error: "The automatic scan stopped.",
            },
          },
        ]}
      />,
    );
    expect(markup).toContain("Automatic scan: Needs attention");
    expect(markup).toContain("The automatic scan stopped.");
    expect(markup).toContain("Scan in progress");
    expect(markup).toContain("The folder remains active.");
  });

  it("requires a verified primary and output policy, not provider accounts or a backup", () => {
    expect(needsLibrarySetup(setup)).toBe(false);
    expect(needsLibrarySetup({ ...setup, primary_id: null })).toBe(true);
    expect(needsLibrarySetup({ ...setup, primary_error: "offline" })).toBe(false);
    expect(needsLibrarySetup({ ...setup, output_configured: false })).toBe(true);
  });
});
