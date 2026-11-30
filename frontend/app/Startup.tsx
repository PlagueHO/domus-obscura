import { useEffect, useRef, useState, type ReactNode } from "react";
import type { SessionIdentity } from "../src/generated/SessionIdentity";
import { request } from "./api";
import { StartupState } from "./components/ui";

type StartupStatus =
  | { state: "checking" }
  | { state: "ready"; identity: SessionIdentity }
  | { state: "failed"; error: unknown };

function isSessionIdentity(value: unknown): value is SessionIdentity {
  return (
    typeof value === "object" &&
    value !== null &&
    "tenant_id" in value &&
    typeof value.tenant_id === "string" &&
    value.tenant_id.length > 0 &&
    "object_id" in value &&
    typeof value.object_id === "string" &&
    value.object_id.length > 0 &&
    "client_id" in value &&
    typeof value.client_id === "string" &&
    value.client_id.length > 0 &&
    "expires_at" in value &&
    typeof value.expires_at === "number" &&
    Number.isSafeInteger(value.expires_at) &&
    value.expires_at > 0
  );
}

/** Only this initial read retries connection failures; HTTP errors remain failures. */
export function startStartupCheck(report: (status: StartupStatus) => void): () => void {
  const controller = new AbortController();
  let retry: ReturnType<typeof setTimeout> | undefined;
  const deadline = setTimeout(() => {
    finish({
      state: "failed",
      error: new Error(
        "The backend did not respond within 30 seconds. Check the service, then retry.",
      ),
    });
  }, 30000);

  function stop() {
    controller.abort();
    clearTimeout(deadline);
    clearTimeout(retry);
  }

  function finish(status: StartupStatus) {
    if (controller.signal.aborted) return;
    stop();
    report(status);
  }

  async function check() {
    try {
      const identity = await request<unknown>("/api/session", {
        signal: controller.signal,
        readErrorBody: false,
      });
      if (!isSessionIdentity(identity)) {
        throw new Error("The backend returned an invalid session response. Check the service.");
      }
      finish({ state: "ready", identity });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof TypeError) {
        retry = setTimeout(() => void check(), 1000);
      } else {
        finish({ state: "failed", error });
      }
    }
  }

  void check();
  return stop;
}

export function StartupGate({ children }: { children: (identity: SessionIdentity) => ReactNode }) {
  const [status, setStatus] = useState<StartupStatus>({ state: "checking" });
  const [attempt, setAttempt] = useState(0);
  const screen = useRef<HTMLElement>(null);
  useEffect(() => startStartupCheck(setStatus), [attempt]);
  useEffect(() => {
    if (status.state === "failed") screen.current?.focus();
  }, [status.state]);

  if (status.state === "ready") return children(status.identity);
  return (
    <main className="startup-screen" ref={screen} tabIndex={-1} aria-labelledby="startup-title">
      <div className="startup-content">
        <h1 id="startup-title">Domus Obscura</h1>
        <StartupState
          error={status.state === "failed" ? status.error : undefined}
          onRetry={() => {
            setStatus({ state: "checking" });
            setAttempt((value) => value + 1);
          }}
        />
      </div>
    </main>
  );
}
