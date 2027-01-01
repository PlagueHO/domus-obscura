# UI guide

Rules for every screen in `frontend/app`. Adapted from the M365 app-ui-starter playbook. The stack stays plain CSS and the owned primitives in `components/ui.tsx`.

## Build loop

1. Read PRODUCT.md and `docs/ui-poc` for scope. State the page job in one sentence.
2. Compose from the vocabulary below. Never hand-roll a new control.
3. Design the empty, loading and error states with the happy path.
4. Verify: `pnpm --dir frontend run check`, Prettier, then look at 375, 768, 1280 and 1920px, keyboard only, and read every string aloud.
5. Walk the checklist. Fix. Report what changed.

## Tokens (styles.css, one place)

| Role      | Rule                                                                              |
| --------- | --------------------------------------------------------------------------------- |
| Body text | `--fs-body` 13px. Never set a body size per component.                            |
| Meta text | `--fs-meta` 12px, muted.                                                          |
| Headings  | h1 page title, h2 card title (15px), h3 sub-section. One h1 per page.             |
| Spacing   | `--space-1..4` (4, 8, 12, 16). No other gaps or paddings.                         |
| Sidebar   | 20px icons in 32px targets. Tooltip and `aria-label` on each.                     |
| Colour    | Variables only. No new hex in components. Colour carries meaning, not decoration. |
| Outlines  | Solid, shaded. Never dashed or dotted. No all-caps text.                          |
| Blending  | Keep card tints faint (about 3% to 16%) and use outlines sparingly.               |

## Place controls by how often people need them

First ask if Domus can do the task itself. If it can, add no control. A rare function must add nothing to the normal view.

| Need                      | Place                     |
| ------------------------- | ------------------------- |
| Most visits               | Visible on the page       |
| Sometimes                 | Header icon or HoverPanel |
| Only when something fails | With the problem message  |
| Rare or technical         | Diagnostics page          |

## Vocabulary

`Button`, `Card`, `HeaderCard`, `Subcard`, `InsetSubcard`, `Alert`, `Notice`, `SavedError`, `Empty`, `EmptyState`, `LoadingState`, `Badge`, `StatusBadge`, `SettingsRow`, `TextField`, `StatTile`, `QueueCapacity`, `Check`, `Pager`, `Cover`, `FolderPicker`. Reuse these primitives first. Add a primitive and a Component library example only when they solve a repeated need that existing primitives do not meet.

- Page: a compact heading with its actions, then content. One system font for headings. Refresh is a round icon button.
- Navigation: Music shows Download, Library, Recovery, Library scans, Artist photos and Decisions. Component library has no link; open `#/components`. At 700px and less, a bottom bar replaces the sidebar with Download, Library, Manage, Settings and Account. Manage opens a menu that also holds Diagnostics.
- Shelf: a sideways row of cards with a title, an icon and an optional link. Its looks are `open`, `ledge` and `spotlight`. Its tones are violet, coral and amber. Use it for browsing covers, not for forms or status, except on the Download page. It has no header band and no background wash. Set `wrap` to use rows instead of a sideways track.
- Download and Library Explore use the same `MusicSearchCard`: title, naturally wrapped subtitle, compact `TextField`, a Search button and cover art. Download searches online services on submit. Explore searches the saved library as you type. Search runs the current text immediately or refreshes the current view.
- Below the Download search card are shelves for the download queue, recent searches and artists from the primary library. Show each shelf only when it has items. Recent searches are up to 8 compact tiles. An artist card searches the catalog for that artist. The queue shelf turns amber when a request needs input.
- AlbumCard looks are Sleeve (default), Poster and Stack. ArtistCard looks are Portrait (default), Banner and Chip. Each has small, medium and large sizes. Use `ledge` shelves only with medium Sleeve cards.
- Header search defaults to MusicBrainz artists. The selector on the right also offers Album and Library. Start a query with `Artist:`, `Album:` or `Library:` to override that selection. Library opens the local index in Explore. The Download card offers only Artist and Album.
- Search results start with a small card that shows only the searched text. Show one shelf: coral for artists or violet for albums and editions. Keep possible library tag matches on detail pages, not in the results. Put page arrows and search again as round icon buttons in the shelf header. Put the album select icon on the cover. Shelves wrap and use medium Portrait or Sleeve cards. Show artist photos whole with their credit; show the monogram when there is no photo.
- The Library file view uses the Library hero with the song title, then shelves for song tags (violet), audio (coral) and file (amber). Each value is a tile. Files that are not audio show only the file shelf.
- Letter index: a long name list in first-letter groups with a letter selector on the right. The selector stays visible during scrolling and disables letters with no items. Resolve letter jumps, group counts and rows from the same saved-index read. Use it for All artists and All albums only, and only for more than 24 items.
- HeaderCard: title, optional actions, optional body. Header-only when no children.
- HeaderIconAction: a compact, outlined header control with a tooltip and accessible name. Use a link for navigation and a button for commands. While a command runs, set `busy`: the button shows a spinner and is disabled. Do not add a short-lived loading line to the card. Keep current content on screen during a refresh.
- HoverPanel: short, secondary details that open from underlined status text on hover, focus or tap. It closes with Escape, an outside click, or when the pointer leaves. Keep problems that need action visible outside the panel.
- Subcard: a compact header and optional action inside a parent card. Use compact text buttons or `HeaderIconAction` in its header. Keep headers at least as tall as one with an icon action, including when there are no actions. Use CompactTable for dense rows with aligned columns and one shared outline.
- InsetSubcard: a bordered container with its title in the top border and no header actions. Use its fieldset form for related controls, and its section form for other content.
- Button: use `small`, `medium` or `large` widths to align peer actions. The standard minimum height is 36px. Buttons in subcard headers use the compact header-action height. The optional icon sits on the left. A busy button keeps its label and replaces the icon with a spinner. Reduced motion stops the spin.
- SettingsRow: keep the caption and subtitle on the left and the control on the right at all widths. Use `wide` only for controls that need more room, such as paths and templates. Wide rows put the control between the caption and subtitle. Spread the attributes from the row onto the form control to associate its label and description.
- SettingsRow can also present a related read-only property and value. Use this for concise dynamic information instead of burying values in prose.
- QueueCapacity uses a meter and readable used/total text for numerical queue or capacity status. Use it whenever a simple visual bar improves understanding.
- TextField: use `note` for help below a text input. Keep the note within the input width and associate it with the input.
- Switch: use for on or off settings. Keep the label visible in the settings row. The switch changes the form draft; the form still controls when changes are saved.
- System Settings opens in a centered, fixed-width modal that uses 75% of the window height. The settings and folder picker dialogs use the shared `--modal-shadow` to separate them from the page. A full-width gradient band holds the settings title and Close settings button. The sidebar and content scroll separately. On narrow screens, the section picker stays above the scrollable content. Close the modal with Escape or the Close settings button.
- Put each settings section header flush with the top of its content pane when no message is shown.
- Put a short description of each settings section below its header. Use no more than two sentences.
- Keep operator-managed host values and revisions on the separate Diagnostics page, not in System Settings. Identify API startup snapshots separately from worker status.
- System Settings uses medium icon-and-text Close and Save buttons in the footer. Close has the same behavior as the header Close settings button. Align actions to the right. The footer sits flush with the settings pane and reverses the card header gradient. Disable Save until there is a valid change. After a successful save, use the saved values as the new baseline. Keep check and restart actions with their controls.
- Music settings appear in this order: Libraries, Soulseek, Music files, Music search, Album artwork, Artist photos, Sharing. Use the same order in the sidebar and narrow-screen picker. Service pages remain placeholders until their settings can be changed safely. Music search has an enabled-by-default MusicBrainz switch. Search requires host discovery access, not exact-edition metadata access. When search is disabled, link to Music search settings.
- When a MusicBrainz search is in backoff, show the last confirmed wait and disable that search's retry. Check provider status before enabling it again. Cached results remain available, and no search retries automatically.
- Manage artist-photo links from the Artist photos page or an artist page, not provider settings. Refresh the artist photo after a successful link change.
- Libraries shares one draft and footer Save for the primary and backups. Edit primary folder and Add backup open the same location dialog. Add or Update checks the folder before changing the draft. Put the Add backup icon in the backup subcard header. Show exact separation confirmation only when required. Show pending changes and scan-attention signals in the affected rows. Do not add a separate Check or restart action.
- Music files uses the same `Subcard` headers and spacing as Libraries. Keep one section header and one footer Save.
- Folder dialogs use `DialogHeader` and `DialogFooter`, with the same full-width gradient header and footer as System Settings. Put a short instruction above the Location field. Keep Browse to the right of the input when space permits. Use medium icon-and-text buttons in the footer, without a second header Close action. Escape closes only the top dialog. Return focus to the control that opened it.
- The folder picker opens the current path, or the first available root when it is blank. On Windows hosts, show the current drive in a drive selector above the path. Label the path in a Current folder `InsetSubcard`. Show folder contents in a `Subcard` with parent and refresh icons in its header. After a failed browse, allow a return to a previous or starting folder without showing the failed listing. Enter SMB and NFS paths in the parent dialog.
- Put a square edit icon beside the primary folder path, with the status pill to its left. Give the icon the accessible name and tooltip Edit primary folder. Right-align backup status and removal. Use the same icon-button style for undoing a pending removal. Keep configuration state and a concise scan-attention signal in Settings. Put detailed scan results and errors in Library scans.
- Closing System Settings discards unsaved drafts. Submitted library changes retain their separate recovery controls.
- Primary and backup folders use the same Active status pill. Use compact icon pills for setup, scan-only access, scan warnings, and pending changes. Give each icon pill a full text alternative and tooltip. Keep all pills on one line beside the action. Let the folder path wrap instead. Keep room for Undo.
- Soulseek account always shows Username and Password fields. Show the saved username and a fixed placeholder mask for a stored password. Keep the actual password input empty until the administrator enters a replacement. Never submit the placeholder. An untouched password retains the saved password, including for username-only edits. Save stores the account immediately, even during pending work. Show Account saved and disable Save until another edit. Do not add account check, apply, restart or cancel controls. Confirm a lost response internally by its exact request ID; an uncertain retry uses the same Save action and request.
- Show uncertain relationships as exact folder pairs with a reason. One checkbox confirms only that reviewed list. Do not ask for confirmation of proved separation. An assurance cannot override known overlap or changed bindings.
- Put the wait and coordinated restart consequence in the same footer as Save, with an accessible description on Save. Show it only for a pending folder draft that needs activation. Keep actual activation and recovery messages separate.
- One primary button per region. Destructive only inside a confirmation.

## States and words

- Empty: reason plus next step. Error: plain words, what to do. Loading: shape of the final content.
- Show request errors with `Alert`, other live problems with `Notice`, and server-saved problems with `SavedError`. Each is one compact block: icon, short title, one line. Tones are `info`, `warning` (can try again) and `danger` (failed). `Alert` and `Notice` also add the error to Recent errors in Notifications. That list is kept for the browser session only.
- Sentence case. Verb on buttons. No jargon, no raw error text. ASD-STE100 style.
- Treat a long explanation or expander as a signal to simplify the choice. Keep information users need for safety, recovery, or informed action.

## Anti-patterns

- Override blocks appended to styles.css instead of fixing the source rule.
- Per-page font sizes or margins. Raw hex values. Dashed outlines.
- Icon-only button without label. Table or card without empty state.
- Retained data shown as current after a failed refresh.

## Checklist

- [ ] Uses the vocabulary and tokens only
- [ ] Rare and technical controls are off the main view
- [ ] One h1, landmarks, visible focus, labels on inputs
- [ ] Empty, loading and error states designed
- [ ] No overflow at 375px, no clipped text
- [ ] Text contrast at least 4.5:1
- [ ] Copy is plain and sentence case
- [ ] Tests and Prettier pass
