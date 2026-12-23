import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { SoulseekAccount } from "./SoulseekAccount";
import { useResource } from "./hooks";

vi.mock("./hooks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./hooks")>()),
  useResource: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(useResource).mockReset();
});

it("keeps passwords write-only and distinguishes storage from connection and capabilities", () => {
  vi.mocked(useResource).mockReturnValue({
    data: {
      available: true,
      reason: null,
      configured: false,
      username: null,
      revision: "a".repeat(64),
      request_token: null,
    },
    error: undefined,
    loading: false,
    refresh: vi.fn(),
  });
  const markup = renderToStaticMarkup(<SoulseekAccount disabled={false} />);
  expect(markup).toContain('type="password"');
  expect(markup).toContain('autoComplete="new-password"');
  expect(markup).not.toContain("It does not sign in or enable downloads.");
  expect(markup).toContain(">Save</button>");
  expect(markup).not.toContain("Restart and apply account");
});

it("blocks entry for read-only or stale account status and does not call it current", () => {
  for (const disabled of [false, true]) {
    vi.mocked(useResource).mockReturnValue({
      data: {
        available: true,
        reason: null,
        configured: true,
        username: "configured-fixture",
        revision: "a".repeat(64),
        request_token: null,
      },
      error: disabled ? undefined : new Error("Refresh failed"),
      loading: false,
      refresh: vi.fn(),
    });
    const markup = renderToStaticMarkup(<SoulseekAccount disabled={disabled} />);
    expect(markup).toContain('type="password"');
    expect(markup).toMatch(/type="password"[^>]*disabled/);
    if (!disabled) {
      expect(markup).not.toContain("An account is configured on this host");
      expect(markup).not.toContain("configured-fixture");
      expect(markup).not.toContain('placeholder="••••••••"');
    }
  }
});

it("shows the saved username and only a fixed password placeholder", () => {
  vi.mocked(useResource).mockReturnValue({
    data: {
      available: true,
      reason: null,
      configured: true,
      username: "configured-fixture",
      revision: "a".repeat(64),
      request_token: null,
    },
    error: undefined,
    loading: false,
    refresh: vi.fn(),
  });
  const markup = renderToStaticMarkup(<SoulseekAccount disabled={false} />);
  expect(markup).toContain('value="configured-fixture"');
  expect(markup).toMatch(/type="password"[^>]*placeholder="••••••••"[^>]*value=""/);
  expect(markup).toContain("Leave unchanged to keep the saved password.");
  expect(markup).toMatch(/type="submit"[^>]*disabled/);
});
