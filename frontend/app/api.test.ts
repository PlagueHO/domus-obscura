import { afterEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ApiError, errorText, query, request, subscribeProvider, getProviderSnapshot } from "./api";

function routeDomain(path: string): string {
  const segments = path.split("/").filter(Boolean);
  return segments.length >= 2 ? `/${segments[0]}/${segments[1]}` : path;
}

afterEach(() => vi.unstubAllGlobals());

describe("same-origin client", () => {
  it("centralizes frontend HTTP calls in api.ts", () => {
    const offenders: string[] = [];

    const scan = (directory: string) => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
          scan(path);
        } else if (
          (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) &&
          !entry.name.includes(".test.")
        ) {
          const source = readFileSync(path, "utf8");
          const directTransport =
            source.includes("fetch(") ||
            source.includes("XMLHttpRequest") ||
            source.includes("WebSocket") ||
            source.includes("EventSource") ||
            source.includes("axios.");
          if (directTransport && entry.name !== "api.ts" && entry.name !== "client.ts") {
            offenders.push(path);
          }
        }
      }
    };

    scan(dirname(fileURLToPath(import.meta.url)));
    scan(join(dirname(fileURLToPath(import.meta.url)), "../local-test/src"));
    expect(offenders).toEqual([]);
  });

  it("uses only routes in the API inventory", () => {
    const appDirectory = dirname(fileURLToPath(import.meta.url));
    const inventoryPath = join(appDirectory, "../src/api-routes.json");
    const inventory = JSON.parse(readFileSync(inventoryPath, "utf8")) as {
      routes: Array<{ path: string }>;
    };
    const inventoryDomains = new Set(inventory.routes.map((route) => routeDomain(route.path)));
    const usedDomains = new Set<string>();

    const scan = (directory: string) => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
          scan(path);
        } else if (
          (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) &&
          !entry.name.includes(".test.")
        ) {
          const source = readFileSync(path, "utf8");
          for (const match of source.matchAll(/\/api\/[A-Za-z0-9_-]+/g)) {
            usedDomains.add(routeDomain(match[0]));
          }
        }
      }
    };

    scan(appDirectory);
    scan(join(appDirectory, "../local-test/src"));

    const unregistered = [...usedDomains].filter((path) => !inventoryDomains.has(path));
    expect(unregistered).toEqual([]);
  });

  it.each(["active", "saturated", "paused", "backoff"])(
    "retains typed provider state %s without retry",
    async (state) => {
      const fetch = vi
        .fn()
        .mockResolvedValue(
          Response.json({ error: "Waiting", provider_state: state }, { status: 503 }),
        );
      vi.stubGlobal("fetch", fetch);
      await expect(request("/api/discovery/artists?query=fixture")).rejects.toMatchObject({
        providerState: state,
        retryAfterSeconds: null,
      });
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it("shares passive status reads and stops them when metadata settles", async () => {
    vi.useFakeTimers();
    let finish!: (value: Response) => void;
    const metadata = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    const fetch = vi.fn((path: string) =>
      path === "/api/discovery/status"
        ? Promise.resolve(
            Response.json({
              state: "backoff",
              retry_after_seconds: 2,
              known_retry_after_seconds: 2,
              failures: 1,
            }),
          )
        : metadata.then((response) => response.clone()),
    );
    vi.stubGlobal("fetch", fetch);
    const unsubscribe = subscribeProvider(() => {});
    const secondSubscriber = subscribeProvider(() => {});
    try {
      const first = request("/api/discovery/artists?query=fixture");
      const second = request("/api/discovery/releases?query=fixture");
      await vi.advanceTimersByTimeAsync(2100);
      expect(fetch.mock.calls.filter(([path]) => path === "/api/discovery/status")).toHaveLength(2);
      expect(fetch.mock.calls.filter(([path]) => path !== "/api/discovery/status")).toHaveLength(2);
      expect(getProviderSnapshot().status?.known_retry_after_seconds).toBe(2);
      finish(Response.json({ items: [] }));
      await Promise.all([first, second]);
      expect(getProviderSnapshot().pending).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(30000);
      expect(fetch).toHaveBeenCalledTimes(4);
    } finally {
      unsubscribe();
      secondSubscriber();
      vi.useRealTimers();
    }
  });

  it("shows failed status observation and does not poll after failure or retry metadata", async () => {
    vi.useFakeTimers();
    let finish!: (value: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    const fetch = vi.fn((path: string) =>
      path === "/api/discovery/status"
        ? Promise.resolve(Response.json({ error: "Status unavailable" }, { status: 503 }))
        : pending,
    );
    vi.stubGlobal("fetch", fetch);
    const unsubscribe = subscribeProvider(() => {});
    try {
      const work = request("/api/discovery/artists?query=fixture");
      await vi.advanceTimersByTimeAsync(20000);
      expect(getProviderSnapshot().error).toBeInstanceOf(ApiError);
      expect(fetch).toHaveBeenCalledTimes(2);
      finish(Response.json({ items: [] }));
      await work;
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      unsubscribe();
      vi.useRealTimers();
    }
  });

  it("limits passive observation to 30 reads without retrying pending metadata", async () => {
    vi.useFakeTimers();
    let finish!: (value: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    const fetch = vi.fn((path: string) =>
      path === "/api/discovery/status"
        ? Promise.resolve(
            Response.json({
              state: "active",
              retry_after_seconds: 1,
              known_retry_after_seconds: null,
              failures: 0,
            }),
          )
        : pending,
    );
    vi.stubGlobal("fetch", fetch);
    const unsubscribe = subscribeProvider(() => {});
    try {
      const work = request("/api/discovery/artists?query=fixture");
      await vi.advanceTimersByTimeAsync(60000);
      expect(fetch.mock.calls.filter(([path]) => path === "/api/discovery/status")).toHaveLength(
        30,
      );
      expect(fetch.mock.calls.filter(([path]) => path !== "/api/discovery/status")).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);
      finish(Response.json({ items: [] }));
      await work;
    } finally {
      unsubscribe();
      vi.useRealTimers();
    }
  });

  it("aborts an in-flight status read when the last subscriber leaves", async () => {
    vi.useFakeTimers();
    let finish!: (value: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    let statusSignal: AbortSignal | undefined;
    const fetch = vi.fn((path: string, options: RequestInit) => {
      if (path !== "/api/discovery/status") return pending;
      statusSignal = options.signal ?? undefined;
      return new Promise<Response>((_, reject) => {
        statusSignal?.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError")),
        );
      });
    });
    vi.stubGlobal("fetch", fetch);
    const unsubscribe = subscribeProvider(() => {});
    try {
      const work = request("/api/discovery/artists?query=fixture");
      await vi.advanceTimersByTimeAsync(1000);
      unsubscribe();
      expect(statusSignal?.aborted).toBe(true);
      await vi.advanceTimersByTimeAsync(30000);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(getProviderSnapshot().error).toBeUndefined();
      finish(Response.json({ items: [] }));
      await work;
    } finally {
      unsubscribe();
      vi.useRealTimers();
    }
  });

  it("saves shared system settings with PUT, a frozen expected version and command guards", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json(8));
    vi.stubGlobal("fetch", fetch);
    const body = { expected_version: 7, settings: { artwork_size: "recommended" } };
    expect(await request("/api/settings", { method: "PUT", body })).toBe(8);
    const options = fetch.mock.calls[0]?.[1] as RequestInit;
    expect(options.method).toBe("PUT");
    expect(new Headers(options.headers).get("x-domus-csrf")).toBe("1");
    expect(options.credentials).toBe("same-origin");
    expect(JSON.parse(options.body as string)).toEqual(body);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([403, 409, 500])("does not retry a rejected settings save (%s)", async (status) => {
    const fetch = vi
      .fn()
      .mockResolvedValue(Response.json({ error: "Settings could not be saved." }, { status }));
    vi.stubGlobal("fetch", fetch);
    await expect(
      request("/api/settings", { method: "PUT", body: { expected_version: 7 } }),
    ).rejects.toMatchObject({ status, message: "Settings could not be saved." });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("posts plan approval with no body or content type", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);
    await request("/api/jobs/1/plans/2/approve", { method: "POST" });
    const options = fetch.mock.calls[0]?.[1] as RequestInit;
    expect(options.method).toBe("POST");
    expect(options.body).toBeUndefined();
    expect(new Headers(options.headers).get("x-domus-csrf")).toBe("1");
    expect(new Headers(options.headers).has("Content-Type")).toBe(false);
  });

  it("does not apply a client timeout to long source operations", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ peers: [] }));
    vi.stubGlobal("fetch", fetch);
    await request("/api/local/source-search", { body: { release_id: "release" } });
    const options = fetch.mock.calls[0]?.[1] as RequestInit;
    expect(options.signal).toBeUndefined();
  });

  it.each([
    [
      "/api/source-candidates/3/approve",
      {
        plan_version: 2,
        review_sha256: "review",
        acknowledge_exact_edition_and_permitted_download: true,
      },
    ],
    ["/api/jobs/1/plans/2/artwork/approve", { candidate_id: 4, sha256: "jpeg" }],
  ])("preserves JSON for source and artwork approval: %s", async (path, body) => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);
    await request(path, { body });
    const options = fetch.mock.calls[0]?.[1] as RequestInit;
    expect(new Headers(options.headers).get("Content-Type")).toBe("application/json");
    expect(JSON.parse(options.body as string)).toEqual(body);
  });
  it("sends credentials but no command headers on reads", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ object_id: "_anonymous" }));
    vi.stubGlobal("fetch", fetch);
    expect(await request("/api/session")).toEqual({ object_id: "_anonymous" });
    const options = fetch.mock.calls[0]?.[1] as RequestInit;
    expect(options.credentials).toBe("same-origin");
    expect(options.redirect).toBe("error");
    expect(new Headers(options.headers).has("x-domus-csrf")).toBe(false);
    expect(options.body).toBeUndefined();
  });

  it("sends the exact CSRF guard and handles an empty 202 response", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetch);
    await expect(
      request("/api/jobs/1/plans/2/run", {
        body: { source_candidate: 3, acknowledge_new_only_publication: true },
      }),
    ).resolves.toBeUndefined();
    const options = fetch.mock.calls[0]?.[1] as RequestInit;
    const headers = new Headers(options.headers);
    expect(options.method).toBe("POST");
    expect(headers.get("x-domus-csrf")).toBe("1");
    expect(headers.has("Origin")).toBe(false);
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(JSON.parse(options.body as string).source_candidate).toBe(3);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps raw cover bytes and the same command guard", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ id: 5 }));
    vi.stubGlobal("fetch", fetch);
    const file = new File([new Uint8Array([1, 2, 3])], "cover.png", { type: "image/png" });
    await request("/api/jobs/1/plans/2/artwork/local?acknowledge_permitted_use=true", { file });
    const options = fetch.mock.calls[0]?.[1] as RequestInit;
    expect(options.body).toBe(file);
    expect(new Headers(options.headers).get("Content-Type")).toBe("application/octet-stream");
    expect(new Headers(options.headers).get("x-domus-csrf")).toBe("1");
  });

  it("shows server errors and never retries a rejected command", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(Response.json({ error: "The plan changed." }, { status: 409 }));
    vi.stubGlobal("fetch", fetch);
    await expect(request("/api/jobs/1/plans/2/approve", { body: {} })).rejects.toMatchObject({
      status: 409,
      message: "The plan changed.",
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each(["1", "120", "4294967295"])(
    "retains the service retry interval %s without retrying",
    async (retryAfter) => {
      const fetch = vi
        .fn()
        .mockResolvedValue(
          Response.json(
            { error: "MusicBrainz is rate limited or temporarily unavailable" },
            { status: 503, headers: { "Retry-After": retryAfter } },
          ),
        );
      vi.stubGlobal("fetch", fetch);
      await expect(request("/api/discovery/artists?query=Ramones")).rejects.toMatchObject({
        status: 503,
        retryAfterSeconds: Number(retryAfter),
      });
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["", "-1", "1.5", "later", "4294967296"])(
    "does not invent a retry interval for an unsupported header: %s",
    async (retryAfter) => {
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValue(
            Response.json(
              { error: "Unavailable" },
              { status: 503, headers: { "Retry-After": retryAfter } },
            ),
          ),
      );
      await expect(request("/api/discovery/artists?query=Ramones")).rejects.toMatchObject({
        retryAfterSeconds: null,
      });
    },
  );

  it("preserves unauthorized state instead of selecting anonymous mode", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json({ error: "Sign in is required." }, { status: 401 })),
    );
    await expect(request("/api/session")).rejects.toBeInstanceOf(ApiError);
    await expect(request("/api/session")).rejects.toMatchObject({ status: 401 });
  });

  it("handles non-JSON errors without losing the HTTP status", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Bad gateway", { status: 502 })));
    await expect(request("/api/session")).rejects.toMatchObject({
      status: 502,
      message: "Request failed (502).",
    });
    expect(errorText(null)).toBe("The request failed.");
  });

  it.each([
    "https://example.test/api/jobs",
    "//example.test/api/jobs",
    "/auth/login",
    "/api\\jobs",
    "/api/jobs#fragment",
  ])("rejects non-API or ambiguous request paths: %s", async (path) => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(request(path)).rejects.toThrow("Only same-origin API paths");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("encodes provider text as query values", () => {
    const encoded = query({ query: "Artist & Album / ?", limit: 24 });
    expect(new URLSearchParams(encoded).get("query")).toBe("Artist & Album / ?");
    expect(new URLSearchParams(encoded).get("limit")).toBe("24");
  });
});
