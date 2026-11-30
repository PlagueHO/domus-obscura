import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StartupGate, startStartupCheck } from "./Startup";

const identity = {
  tenant_id: "_development",
  object_id: "_anonymous",
  client_id: "_development",
  expires_at: 253402300799,
};
let stop: (() => void) | undefined;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("backend startup gate", () => {
  it("renders only the full-screen wait before the session succeeds", () => {
    const children = vi.fn(() => <p>Application controls</p>);
    const markup = renderToStaticMarkup(<StartupGate>{children}</StartupGate>);
    expect(markup).toContain('class="startup-screen"');
    expect(markup).toContain('role="status"');
    expect(markup).toContain("Please wait while we check the backend.");
    expect(markup).not.toContain("Application controls");
    expect(children).not.toHaveBeenCalled();
  });

  it("accepts a valid session once and clears its deadline", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json(identity));
    vi.stubGlobal("fetch", fetch);
    const report = vi.fn();
    stop = startStartupCheck(report);
    await vi.advanceTimersByTimeAsync(0);
    expect(report).toHaveBeenCalledExactlyOnceWith({ state: "ready", identity });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      "/api/session",
      expect.objectContaining({ method: "GET", credentials: "same-origin", redirect: "error" }),
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it("retries a failed connection without overlapping a pending read", async () => {
    let finish!: (response: Response) => void;
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          }),
      );
    vi.stubGlobal("fetch", fetch);
    const report = vi.fn();
    stop = startStartupCheck(report);
    await vi.advanceTimersByTimeAsync(999);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(report).not.toHaveBeenCalled();
    finish(Response.json(identity));
    await vi.advanceTimersByTimeAsync(0);
    expect(report).toHaveBeenCalledExactlyOnceWith({ state: "ready", identity });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops repeated connection failures at the exact 30-second deadline", async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetch);
    const report = vi.fn();
    stop = startStartupCheck(report);
    await vi.advanceTimersByTimeAsync(29999);
    expect(report).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(30);
    await vi.advanceTimersByTimeAsync(1);
    expect(report).toHaveBeenCalledExactlyOnceWith({
      state: "failed",
      error: expect.objectContaining({ message: expect.stringContaining("30 seconds") }),
    });
    await vi.advanceTimersByTimeAsync(30000);
    expect(fetch).toHaveBeenCalledTimes(30);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("aborts a stalled request and ignores a response after its deadline", async () => {
    let finish!: (response: Response) => void;
    let signal!: AbortSignal;
    vi.stubGlobal(
      "fetch",
      vi.fn((_path, options: RequestInit) => {
        signal = options.signal!;
        return new Promise<Response>((resolve) => {
          finish = resolve;
        });
      }),
    );
    const report = vi.fn();
    stop = startStartupCheck(report);
    await vi.advanceTimersByTimeAsync(29999);
    expect(signal.aborted).toBe(false);
    expect(report).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(signal.aborted).toBe(true);
    expect(report).toHaveBeenCalledTimes(1);
    finish(Response.json(identity));
    await vi.advanceTimersByTimeAsync(0);
    expect(report).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([401, 403, 429, 500, 503])("shows HTTP %s immediately without retry", async (status) => {
    const fetch = vi
      .fn()
      .mockResolvedValue(Response.json({ error: "database is busy; retry later" }, { status }));
    vi.stubGlobal("fetch", fetch);
    const report = vi.fn();
    stop = startStartupCheck(report);
    await vi.advanceTimersByTimeAsync(0);
    expect(report).toHaveBeenCalledExactlyOnceWith({
      state: "failed",
      error: expect.objectContaining({ status, message: `Request failed (${status}).` }),
    });
    await vi.advanceTimersByTimeAsync(30000);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([401, 503])("preserves HTTP %s when its error body stalls", async (status) => {
    let body!: ReadableStreamDefaultController<Uint8Array>;
    let signal!: AbortSignal;
    const response = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          body = controller;
          controller.enqueue(new TextEncoder().encode('{"error":'));
        },
      }),
      { status, headers: { "Content-Type": "application/json", "Retry-After": "5" } },
    );
    const fetch = vi.fn((_path, options: RequestInit) => {
      signal = options.signal!;
      return Promise.resolve(response);
    });
    vi.stubGlobal("fetch", fetch);
    const report = vi.fn();
    stop = startStartupCheck(report);
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(report).toHaveBeenCalledExactlyOnceWith({
        state: "failed",
        error: expect.objectContaining({ status, retryAfterSeconds: 5 }),
      });
      expect(signal.aborted).toBe(true);
      await vi.advanceTimersByTimeAsync(30000);
      expect(report).toHaveBeenCalledTimes(1);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      body.close();
    }
  });

  it.each([
    null,
    {},
    { ...identity, tenant_id: "" },
    { ...identity, object_id: 1 },
    { ...identity, client_id: null },
    { ...identity, expires_at: "253402300799" },
    { ...identity, expires_at: -1 },
    { ...identity, expires_at: 1.5 },
  ])("rejects an invalid successful session response %j", async (value) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(value)));
    const report = vi.fn();
    stop = startStartupCheck(report);
    await vi.advanceTimersByTimeAsync(0);
    expect(report).toHaveBeenCalledExactlyOnceWith({
      state: "failed",
      error: expect.objectContaining({ message: expect.stringContaining("invalid session") }),
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("shows malformed JSON as a failure rather than a connection retry", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response("<html>Not JSON</html>"));
    vi.stubGlobal("fetch", fetch);
    const report = vi.fn();
    stop = startStartupCheck(report);
    await vi.advanceTimersByTimeAsync(0);
    expect(report).toHaveBeenCalledExactlyOnceWith({
      state: "failed",
      error: expect.any(SyntaxError),
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels retry timers on unmount", async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetch);
    const report = vi.fn();
    stop = startStartupCheck(report);
    await vi.advanceTimersByTimeAsync(0);
    stop();
    await vi.advanceTimersByTimeAsync(30000);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(report).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps a cancelled attempt from changing the result of an explicit retry", async () => {
    let finish!: (response: Response) => void;
    const fetch = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce(Response.json(identity));
    vi.stubGlobal("fetch", fetch);
    const oldReport = vi.fn();
    const cancel = startStartupCheck(oldReport);
    cancel();
    const newReport = vi.fn();
    stop = startStartupCheck(newReport);
    await vi.advanceTimersByTimeAsync(0);
    finish(Response.json({ ...identity, object_id: "old-session" }));
    await vi.advanceTimersByTimeAsync(0);
    expect(oldReport).not.toHaveBeenCalled();
    expect(newReport).toHaveBeenCalledExactlyOnceWith({ state: "ready", identity });
    expect(vi.getTimerCount()).toBe(0);
  });
});
