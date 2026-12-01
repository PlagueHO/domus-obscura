# UI decisions

- Body 13px, meta 12px, spacing 4/8/12/16.
- Sidebar icons 20px in 32px targets (modern apps use 16 to 20px).
- Headings: h1 clamp 25 to 40px, card titles 15px, h2 20px.
- `HeaderCard` is the one card with a compact header. Header text is vertically centered with inline-flex badges and buttons.
- Settings use rows, not long forms with expanders.
- Errors name the folder problem in plain words and the next step.
- Page headings (`.page-heading`) use 4px between title, subtitle and link. Hints under a heading are `muted`.
- Pages open with `.page-heading`, not a hero banner. Find music keeps its hero as the one landing exception.
- Setup wizard steps are bordered cards. Row titles (`h3`) are 13px, weight 600.
- Empty and loading messages use `EmptyState` and `LoadingState`. Do not add loose `Empty` text.
- The initial backend check replaces the entire application with a full-screen splash. `StartupState` uses the shared loading and error blocks. Startup headings inherit the body font to preserve sentence case. A valid `/api/session` response opens the application. Connection failures can retry for at most 30 seconds. HTTP failures remain visible, with sign-in for HTTP 401 and explicit Retry for other failures. The splash does not monitor later restarts or replace the browser error on a first visit before HTML is available.
- Titled cards on Home use `HeaderCard`, so header heights match.
- Badges take a tone (neutral, info, success, warning, danger). `StatusBadge` holds the one status-to-tone map.
- Library folders uses two subcards with one local draft and one footer Save. Primary library shows its path, text status, and Change action. Backups use a compact table with accessible remove actions and Add backup below it. An empty list shows a single message.
- Change and Add backup open the same location dialog with Browse and Update or Add. Submission checks the full proposed selection before changing the draft. Invalid paths remain in the open dialog with their error. Configured rows offer removal and undo; new rows show Pending addition. Show exact folder relationships only when confirmation is required. Reset confirmation after each draft change.
- Saved waiting changes remain distinct from active membership. The supervisor applies the complete selection at idle without a separate restart action. Each added or changed folder gets one persistent scan intent. Scan progress and errors belong to the folder rows. A failed scan leaves a valid folder selection active and can be retried through Library scans.
- Legacy single-folder approvals keep their separate restart action. Keep the completed result visible after the pending control clears. A new approval or folder batch replaces that result; completed results do not block folder edits.
