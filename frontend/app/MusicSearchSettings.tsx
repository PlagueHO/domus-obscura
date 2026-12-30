import { useId, useState } from "react";
import type { MusicSearchState } from "../src/generated/MusicSearchState";
import type { SaveMusicSearch } from "../src/generated/SaveMusicSearch";
import { request } from "./api";
import { useCommand, useResource } from "./hooks";
import { Alert, SettingsRow, SettingsSaveButton, Subcard, Switch } from "./components/ui";

export function MusicSearchSettings({
  readOnly,
  refreshKey,
}: {
  readOnly: boolean;
  refreshKey: number;
}) {
  const resource = useResource(
    (signal) => request<MusicSearchState>("/api/system/music-search", { signal }),
    `music-search-settings:${refreshKey}`,
  );
  return (
    <>
      <Alert error={resource.error} />
      {resource.loading && <p role="status">Loading music search settings…</p>}
      {resource.data && !resource.error && !resource.loading && (
        <MusicSearchForm
          key={resource.data.version}
          settings={resource.data}
          readOnly={readOnly}
          refresh={resource.refresh}
        />
      )}
    </>
  );
}

function MusicSearchForm({
  settings,
  readOnly,
  refresh,
}: {
  settings: MusicSearchState;
  readOnly: boolean;
  refresh: () => void;
}) {
  const [enabled, setEnabled] = useState(settings.enabled);
  const command = useCommand();
  const formId = useId();
  const blocked = readOnly || !settings.host_enabled || command.busy;
  return (
    <form
      id={formId}
      onSubmit={(event) => {
        event.preventDefault();
        void command.run(async () => {
          const body: SaveMusicSearch = { expected_version: settings.version, enabled };
          await request<MusicSearchState>("/api/system/music-search", { method: "PUT", body });
          window.dispatchEvent(new Event("domus-music-search-changed"));
          refresh();
        });
      }}
    >
      <Subcard title="MusicBrainz">
        <SettingsRow
          label="Enable MusicBrainz"
          hint="Search for artists and albums and load album details."
        >
          {(control) => (
            <Switch
              {...control}
              checked={enabled && settings.host_enabled}
              onChange={setEnabled}
              disabled={blocked}
            />
          )}
        </SettingsRow>
      </Subcard>
      {!settings.host_enabled && (
        <p>MusicBrainz is disabled in the host configuration. Ask the operator to enable it.</p>
      )}
      {readOnly && <p>System settings are read-only. Ask the operator to enable editing.</p>}
      <Alert error={command.error} />
      <SettingsSaveButton
        form={formId}
        type="submit"
        disabled={blocked || enabled === settings.enabled}
        busy={command.busy}
      >
        Save
      </SettingsSaveButton>
    </form>
  );
}
