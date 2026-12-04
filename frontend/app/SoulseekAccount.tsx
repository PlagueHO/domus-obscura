import { useId, useRef, useState } from "react";
import type { SoulseekAccountStatus } from "../src/generated/SoulseekAccountStatus";
import type { SaveSoulseekAccount } from "../src/generated/SaveSoulseekAccount";
import { ApiError, request } from "./api";
import { useCommand, useResource } from "./hooks";
import { Alert, SettingsRow, SettingsSaveButton } from "./components/ui";

const endpoint = "/api/system/soulseek-account";
const isRejected = (error: unknown) =>
  error instanceof ApiError && error.status >= 400 && error.status < 500;

export function SoulseekAccount({
  disabled,
  refreshKey = 0,
}: {
  disabled: boolean;
  refreshKey?: number;
}) {
  const formId = useId();
  const status = useResource(
    (signal) => request<SoulseekAccountStatus>(endpoint, { signal }),
    `soulseek-account:${refreshKey}`,
  );
  const [saved, setSaved] = useState<{
    base: SoulseekAccountStatus | undefined;
    value: SoulseekAccountStatus;
  }>();
  const [usernameDraft, setUsername] = useState<string>();
  const [password, setPassword] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [notice, setNotice] = useState(false);
  const pending = useRef<SaveSoulseekAccount | undefined>(undefined);
  const command = useCommand();
  const current =
    !status.loading && !status.error
      ? saved?.base === status.data
        ? saved?.value
        : status.data
      : undefined;
  const username = usernameDraft ?? current?.username ?? "";
  const available = !disabled && current?.available;
  const dirty = username !== (current?.username ?? "") || password !== "";
  const canSave =
    available &&
    !command.busy &&
    (uncertain || (dirty && username && (current?.configured || password)));

  async function save() {
    if (!current) return;
    const body = pending.current ?? {
      expected_revision: current.revision,
      request_token: crypto.randomUUID().replaceAll("-", ""),
      username,
      password: password || null,
    };
    pending.current = body;
    setNotice(false);
    let rejected = false;
    try {
      let result: SoulseekAccountStatus;
      try {
        result = await request<SoulseekAccountStatus>(endpoint, {
          body,
          signal: AbortSignal.timeout(10_000),
        });
      } catch (error) {
        if (isRejected(error)) {
          rejected = true;
          throw error;
        }
        result = await request<SoulseekAccountStatus>(endpoint, {
          signal: AbortSignal.timeout(5000),
        });
        if (result.request_token !== body.request_token) throw error;
      }
      if (result.request_token !== body.request_token) {
        rejected = true;
        throw new ApiError(
          409,
          "Another administrator changed the account. Refresh settings before saving again.",
        );
      }
      setSaved({ base: status.data, value: result });
      status.refresh();
      setUsername(undefined);
      setPassword("");
      setUncertain(false);
      setNotice(true);
      pending.current = undefined;
      body.password = null;
    } catch (error) {
      if (rejected) {
        pending.current = undefined;
        body.password = null;
        setUncertain(false);
      } else {
        setUncertain(true);
      }
      throw error;
    }
  }

  return (
    <section className="soulseek-account" aria-label="Soulseek account credentials">
      <Alert error={status.error || command.error} />
      {status.loading && <p role="status">Loading account settings…</p>}
      {current?.reason && <p role="status">{current.reason}</p>}
      {uncertain && (
        <p role="status">Save is not confirmed. Select Save account to retry the same request.</p>
      )}
      {notice && !dirty && current && <p role="status">Account saved.</p>}
      <form
        id={formId}
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          if (canSave) void command.run(save);
        }}
      >
        <SettingsRow label="Username">
          {(control) => (
            <input
              {...control}
              name="soulseek-username"
              value={username}
              required
              maxLength={30}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              disabled={command.busy || uncertain || !available}
              onChange={(event) => {
                setUsername(event.target.value);
                setNotice(false);
              }}
            />
          )}
        </SettingsRow>
        <SettingsRow
          label="Password"
          hint={current?.configured ? "Leave unchanged to keep the saved password." : undefined}
        >
          {(control) => (
            <input
              {...control}
              name="soulseek-password"
              type="password"
              value={password}
              placeholder={current?.configured ? "••••••••" : undefined}
              required={!current?.configured}
              maxLength={128}
              autoComplete="new-password"
              disabled={command.busy || uncertain || !available}
              onChange={(event) => {
                setPassword(event.target.value);
                setNotice(false);
              }}
            />
          )}
        </SettingsRow>
        <p>Saving stores the account. It does not sign in or enable downloads.</p>
        <SettingsSaveButton form={formId} type="submit" disabled={!canSave} busy={command.busy}>
          Save account
        </SettingsSaveButton>
      </form>
    </section>
  );
}
