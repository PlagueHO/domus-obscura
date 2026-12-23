import { useEffect, useRef, useState } from "react";
import { hotkeysCoreFeature, selectionFeature, syncDataLoaderFeature } from "@headless-tree/core";
import { useTree } from "@headless-tree/react";
import type { HostFolderEntry } from "../src/generated/HostFolderEntry";
import type { HostFolderPage } from "../src/generated/HostFolderPage";
import { request } from "./api";
import { useCommand, useResource } from "./hooks";
import {
  Alert,
  Button,
  DialogFooter,
  DialogHeader,
  HeaderIconAction,
  InsetSubcard,
  Subcard,
} from "./components/ui";
import { Icon } from "./components/Media";

const maximumEntries = 2048;

function FolderList({
  page,
  disabled,
  onOpen,
}: {
  page: HostFolderPage;
  disabled: boolean;
  onOpen: (folder: HostFolderEntry) => void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const tree = useTree<HostFolderEntry>({
    rootItemId: "root",
    getItemName: (item) => item.getItemData().name,
    isItemFolder: () => false,
    state: { selectedItems: selected },
    setSelectedItems: (items) =>
      setSelected((current) => (typeof items === "function" ? items(current) : items).slice(-1)),
    onPrimaryAction: (item) => {
      if (!disabled && item.getItemData().identity) onOpen(item.getItemData());
    },
    dataLoader: {
      getItem: (id) => {
        if (id === "root")
          return {
            name: page.path,
            path: page.path,
            identity: page.identity,
            unavailable_reason: null,
          };
        const folder = page.entries.find((entry) => entry.path === id);
        if (!folder) throw new Error("The folder list changed. Reload this folder.");
        return folder;
      },
      getChildren: (id) => (id === "root" ? page.entries.map((entry) => entry.path) : []),
    },
    features: [syncDataLoaderFeature, selectionFeature, hotkeysCoreFeature],
  });
  return (
    <>
      <div
        className="folder-picker-list"
        {...tree.getContainerProps("Folders on the application host")}
      >
        {tree.getItems().map((item) => {
          const entry = item.getItemData();
          return (
            <button
              key={item.getId()}
              type="button"
              {...item.getProps()}
              className="folder-picker-item"
              aria-disabled={disabled || !entry.identity}
              data-selected={item.isSelected()}
            >
              <svg
                viewBox="0 0 24 24"
                width="22"
                height="22"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                aria-hidden="true"
              >
                <path d="M3 7V5h6l2 2h10v13H3Z" />
              </svg>
              <span>
                <strong>{entry.name}</strong>
                {entry.unavailable_reason && <small>{entry.unavailable_reason}</small>}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}

/** Selection observes the host. Library inspection and approval stay separate. */
export function FolderPicker({
  initialPath,
  onSelect,
  onClose,
}: {
  initialPath: string;
  onSelect: (path: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [path, setPath] = useState(initialPath.trim());
  const [page, setPage] = useState<HostFolderPage>();
  const [generation, setGeneration] = useState(0);
  const cursor = useRef<string | null>(null);
  const lastPage = useRef<HostFolderPage>(undefined);
  const mounted = useRef(false);
  const command = useCommand();
  const roots = useResource(
    (signal) => request<string[]>("/api/system/folders/roots", { signal }),
    "host-folder-roots",
  );
  const windows = !roots.loading && !roots.error && roots.data && roots.data[0] !== "/";
  const drive = path.match(/^(?:\\\\\?\\)?([a-z]):[\\/]/i)?.[1]?.toUpperCase();
  const currentDrive = drive ? `${drive}:\\` : "";
  const listedDrive = roots.data?.find((root) => root.toUpperCase() === currentDrive);
  const previousFolder =
    lastPage.current?.path === path ? lastPage.current.parent_path : lastPage.current?.path;
  const startingFolder = currentDrive || roots.data?.[0];
  const atStartingFolder = currentDrive
    ? /^(?:\\\\\?\\)?[a-z]:[\\/]$/i.test(path)
    : path === startingFolder;
  const recoveryFolder = previousFolder || (!atStartingFolder ? startingFolder : undefined);
  const parentFolder = page?.parent_path ?? (command.error ? recoveryFolder : undefined);
  const parentLabel = page
    ? "Parent folder"
    : previousFolder
      ? "Return to previous folder"
      : "Open starting folder";

  const release = async () => {
    const current = cursor.current;
    if (current) await request<void>("/api/system/folders/close", { body: { cursor: current } });
    if (cursor.current === current) cursor.current = null;
  };
  const browse = async (folderPath: string, identity: string | null = null) => {
    setPage(undefined);
    setPath(folderPath);
    await release();
    const result = await request<HostFolderPage>("/api/system/folders/browse", {
      body: { path: folderPath, expected_identity: identity, cursor: null },
    });
    cursor.current = result.next_cursor;
    if (!mounted.current) {
      await release();
      return;
    }
    setPath(result.path);
    lastPage.current = result;
    setPage(result);
    setGeneration((value) => value + 1);
  };

  useEffect(() => {
    const opener = document.activeElement;
    const modal = dialog.current;
    mounted.current = true;
    modal?.showModal();
    if (initialPath.trim()) void command.run(() => browse(initialPath.trim()));
    return () => {
      mounted.current = false;
      modal?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
      void release().catch((error: unknown) =>
        console.error("Could not close the host folder listing.", error),
      );
    };
  }, []);

  useEffect(() => {
    const firstRoot = roots.data?.[0];
    if (!path && !roots.loading && !roots.error && firstRoot)
      void command.run(() => browse(firstRoot));
  }, [path, roots.data, roots.error, roots.loading]);

  const close = () =>
    void command.run(async () => {
      await release();
      onClose();
    });

  return (
    <dialog
      ref={dialog}
      className="folder-picker"
      aria-labelledby="folder-picker-title"
      aria-describedby="folder-picker-instruction"
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        event.stopPropagation();
        if (!command.busy) close();
      }}
    >
      <DialogHeader
        titleId="folder-picker-title"
        title="Choose a folder"
        descriptionId="folder-picker-instruction"
      >
        Browse folders on the application host, not on this browser's computer. Selection does not
        register a library or change media.
      </DialogHeader>
      <div className="dialog-content">
        {windows && (
          <label className="folder-picker-drive">
            Drive
            <select
              value={listedDrive ?? currentDrive}
              disabled={command.busy || roots.loading}
              onChange={(event) => {
                if (event.target.value) void command.run(() => browse(event.target.value));
              }}
            >
              {!currentDrive && (
                <option value="">{path ? "Network share" : "Choose a drive"}</option>
              )}
              {currentDrive && !listedDrive && <option value={currentDrive}>{drive}:</option>}
              {roots.data?.map((root) => (
                <option key={root} value={root}>
                  {root.slice(0, 2)}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="subcard-stack">
          <InsetSubcard title="Current folder">
            <strong className="library-folder-path">{path || "Choose a folder"}</strong>
          </InsetSubcard>
          <Subcard
            title="Folders"
            actions={
              <div className="subcard-actions">
                <HeaderIconAction
                  label={parentLabel}
                  disabled={command.busy || !parentFolder}
                  onClick={() => {
                    if (parentFolder) void command.run(() => browse(parentFolder));
                  }}
                >
                  <Icon name="folder-up" />
                </HeaderIconAction>
                <HeaderIconAction
                  label="Refresh folder"
                  disabled={command.busy || !path}
                  onClick={() => void command.run(() => browse(path))}
                >
                  <Icon name="refresh" />
                </HeaderIconAction>
              </div>
            }
          >
            <Alert error={command.error} />
            <Alert error={roots.error} />
            {Boolean(roots.error) && (
              <Button variant="secondary" onClick={roots.refresh}>
                Retry starting folders
              </Button>
            )}
            {(command.busy || (!path && roots.loading)) && <p role="status">Loading folders…</p>}
            {!path && !roots.loading && !roots.error && !roots.data?.length && (
              <p className="subcard-note">No starting folders are available.</p>
            )}
            {page && !command.error && (
              <>
                {page.entries.length ? (
                  <FolderList
                    key={generation}
                    page={page}
                    disabled={command.busy}
                    onOpen={(folder) =>
                      void command.run(() => browse(folder.path, folder.identity))
                    }
                  />
                ) : (
                  <p className="subcard-note">No selectable folders in this page.</p>
                )}
                {page.next_cursor && (
                  <div className="library-folder-actions">
                    <Button
                      variant="secondary"
                      disabled={command.busy || page.entries.length > maximumEntries - 128}
                      onClick={() =>
                        void command.run(async () => {
                          setPage(undefined);
                          const more = await request<HostFolderPage>("/api/system/folders/browse", {
                            body: {
                              path: page.path,
                              expected_identity: page.identity,
                              cursor: page.next_cursor,
                            },
                          });
                          cursor.current = more.next_cursor;
                          if (!mounted.current) {
                            await release();
                            return;
                          }
                          setPage({ ...more, entries: [...page.entries, ...more.entries] });
                          setGeneration((value) => value + 1);
                        })
                      }
                    >
                      Load more folders
                    </Button>
                  </div>
                )}
                {page.next_cursor && page.entries.length > maximumEntries - 128 && (
                  <p role="status" className="subcard-note">
                    The list limit is reached. Return to the previous dialog and enter a more
                    specific folder path.
                  </p>
                )}
              </>
            )}
          </Subcard>
        </div>
      </div>
      <DialogFooter>
        <Button
          variant="secondary"
          width="medium"
          icon={<Icon name="close" />}
          disabled={command.busy}
          onClick={close}
        >
          Cancel
        </Button>
        {page && !command.error && (
          <Button
            width="medium"
            icon={<Icon name="check" />}
            disabled={command.busy}
            onClick={() =>
              void command.run(async () => {
                setPage(undefined);
                await release();
                const checked = await request<HostFolderPage>("/api/system/folders/browse", {
                  body: { path: page.path, expected_identity: page.identity, cursor: null },
                });
                cursor.current = checked.next_cursor;
                await release();
                onSelect(checked.path);
              })
            }
          >
            Select
          </Button>
        )}
      </DialogFooter>
    </dialog>
  );
}
