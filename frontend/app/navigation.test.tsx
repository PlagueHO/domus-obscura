import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApplicationSidebar } from "./components/ApplicationSidebar";
import { musicQueryFromRoute } from "./MusicSearchScope";

const sidebar = (collapsed = false, route = "/components") => (
  <ApplicationSidebar
    route={route}
    settingsOpen={false}
    accountOpen={false}
    onAccountToggle={() => {}}
    collapsed={collapsed}
    onToggleCollapse={() => {}}
  />
);
const groupNames = (markup: string) =>
  [...markup.matchAll(/<details[^>]* name="([^"]+)"/g)].map((match) => match[1]);

describe("application navigation shell", () => {
  it("shows Music, TV shows and Movies as one exclusive group", () => {
    const markup = renderToStaticMarkup(sidebar());
    const names = groupNames(markup);
    expect(names).toHaveLength(3);
    expect(new Set(names).size).toBe(1);
    expect(markup.match(/<details[^>]* open=""/g)).toHaveLength(1);
    for (const label of ["Music", "TV shows", "Movies"]) {
      expect(markup).toContain(`<summary class="side-link" aria-label="${label}"`);
    }
    expect(markup).not.toContain("Media type");
    expect(markup).not.toContain("<select");
  });

  it("keeps utilities outside the groups", () => {
    const markup = renderToStaticMarkup(sidebar());
    const utilities = markup.slice(markup.indexOf("sidebar-utilities"));
    for (const label of ["Diagnostics", "System settings", "Account"]) {
      expect(utilities).toContain(`aria-label="${label}"`);
    }
    expect(markup).not.toContain("Component library");
    expect(markup.match(/Coming later/g)).toHaveLength(4);
  });

  it("uses a download icon and link for finding new music", () => {
    const markup = renderToStaticMarkup(sidebar());
    const download = markup.match(/<a href="#\/"[^>]*aria-label="Download"[^>]*>(.*?)<\/a>/)?.[1];
    const music = markup.match(/<summary[^>]*aria-label="Music"[^>]*>(.*?)<\/summary>/)?.[1];
    expect(download).toBeDefined();
    expect(renderToStaticMarkup(sidebar(false, "/"))).toMatch(
      /<a href="#\/"[^>]*aria-current="page"/,
    );
    expect(music).toBeDefined();
    expect(download?.match(/<path d="([^"]+)"/)?.[1]).not.toBe(
      music?.match(/<path d="([^"]+)"/)?.[1],
    );
  });

  it("gives each sidebar on one page its own group name", () => {
    const [first, second] = renderToStaticMarkup(
      <>
        {sidebar()}
        {sidebar()}
      </>,
    )
      .split("</aside>")
      .map((part) => groupNames(part)[0]);
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(first).not.toBe(second);
  });

  it("names the collapse control for the collapsed state", () => {
    const markup = renderToStaticMarkup(sidebar(true));
    expect(markup).toContain('aria-label="Expand sidebar"');
    expect(markup).toContain('data-collapsed="true"');
  });

  it("marks Download and Library only on their own pages", () => {
    const download = /<a href="#\/"[^>]*aria-current="page"/;
    const library = /<a href="#\/library"[^>]*aria-current="page"/;
    for (const route of ["/", "/search?q=x", "/album/1", "/request/1/1"]) {
      expect(renderToStaticMarkup(sidebar(false, route))).toMatch(download);
    }
    expect(renderToStaticMarkup(sidebar(false, "/library"))).toMatch(library);
    expect(renderToStaticMarkup(sidebar(false, "/library?view=folders"))).toMatch(library);
    for (const route of ["/library", "/queue", "/recovery"]) {
      expect(renderToStaticMarkup(sidebar(false, route))).not.toMatch(download);
    }
  });

  it("restores Library search from default and explicit Explore links", () => {
    const search = { scope: "library", term: "Saved artist" };
    expect(musicQueryFromRoute("/library?q=Saved%20artist")).toEqual(search);
    expect(musicQueryFromRoute("/library?location=1&view=explore&q=Saved+artist")).toEqual(search);
    expect(musicQueryFromRoute("/library?view=folders&q=Saved+artist")).toBeNull();
  });
});
