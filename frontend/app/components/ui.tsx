import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ButtonHTMLAttributes,
  type ComponentPropsWithRef,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  ApiError,
  errorText,
  getProviderSnapshot,
  getIdleProviderSnapshot,
  subscribeProvider,
} from "../api";
import { useErrorNotice, type NoticeTone } from "../notices";
import { FocusArt, Icon } from "./Media";
import type { CatalogStatus } from "../../src/generated/CatalogStatus";

/** Details that open on hover, focus or tap. Content stays mounted so it keeps its state. */
export function HoverPanel({
  trigger,
  label,
  children,
}: {
  trigger: ReactNode;
  label: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (wrapper.current?.contains(document.activeElement)) button.current?.focus();
      setOpen(false);
    };
    const onPointer = (event: PointerEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);
  return (
    <div
      ref={wrapper}
      className="hover-panel"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => {
        const focused = document.activeElement;
        if (!wrapper.current?.contains(focused) || !focused?.matches(":focus-visible"))
          setOpen(false);
      }}
      onBlur={(event) => {
        // A tap on the panel text blurs with no target. The pointer listener handles outside taps.
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
          setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        className="hover-panel-trigger"
        aria-expanded={open}
        aria-controls={id}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
      >
        {trigger}
      </button>
      <div id={id} className="hover-panel-content" role="group" aria-label={label} hidden={!open}>
        {children}
      </div>
    </div>
  );
}

export function providerWaitText(status?: CatalogStatus): string {
  if (!status)
    return "Checking the shared provider budget. Metadata requests can wait up to 15 seconds before submission.";
  if (status.state === "paused")
    return "Provider requests are paused. Review the service before resuming.";
  if (status.state === "saturated")
    return "Provider request capacity is full. Try the metadata action later.";
  if (status.state === "active" && status.known_retry_after_seconds === null)
    return "A provider request is active. Its completion time is unknown.";
  if (status.known_retry_after_seconds !== null && status.known_retry_after_seconds > 0)
    return `Waiting for the shared provider budget. At the last check, at least ${status.known_retry_after_seconds} seconds remained. This estimate can change.`;
  return "The provider budget is available. The metadata request is pending.";
}

export function ProviderWaiting() {
  const snapshot = useSyncExternalStore(
    subscribeProvider,
    getProviderSnapshot,
    getIdleProviderSnapshot,
  );
  if (!snapshot.pending) return null;
  return <ProviderWaitNotice status={snapshot.status} error={snapshot.error} />;
}

export function ProviderWaitNotice({
  status,
  error,
}: {
  status?: CatalogStatus | undefined;
  error?: unknown;
}) {
  return (
    <div className="alert alert-info" data-slot="provider-wait" role="status">
      {alertBody(
        "info",
        "Metadata request pending",
        providerWaitText(status),
        <>
          {error !== undefined && `Provider status could not be read: ${errorText(error)} `}
          No download or approval starts from this wait.
        </>,
      )}
    </div>
  );
}

// shadcn/ui-style owned primitives: native semantics, data slots and variants.
// No runtime CSS injection or third-party component installation is required.
export function Button({
  variant = "default",
  className = "",
  width,
  icon,
  busy = false,
  disabled,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "default" | "secondary" | "destructive" | "ghost";
  width?: "small" | "medium" | "large" | undefined;
  icon?: ReactNode;
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      data-slot="button"
      className={`button button-${variant} ${className}`}
      data-width={width}
      {...props}
      disabled={disabled || busy}
      aria-busy={busy ? true : props["aria-busy"]}
    >
      {(icon || busy) && (
        <span className="button-icon" aria-hidden="true">
          {busy ? <span className="button-spinner" /> : icon}
        </span>
      )}
      {children}
    </button>
  );
}

export const SettingsSaveTarget = createContext<{
  footer: HTMLDivElement;
  actions: HTMLDivElement;
} | null>(null);

export function SettingsSaveButton({
  description,
  width = "medium",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  busy?: boolean;
  description?: string | undefined;
  width?: "medium" | "large";
}) {
  const target = useContext(SettingsSaveTarget);
  const descriptionId = useId();
  const note = description && (
    <p id={descriptionId} className="settings-save-note">
      {description}
    </p>
  );
  const button = (
    <Button
      {...props}
      aria-describedby={
        description
          ? [props["aria-describedby"], descriptionId].filter(Boolean).join(" ")
          : props["aria-describedby"]
      }
      width={width}
      icon={<Icon name="save" />}
    />
  );
  return target ? (
    <>
      {note && createPortal(note, target.footer)}
      {createPortal(button, target.actions)}
    </>
  ) : (
    <>
      {note}
      <div className="settings-save-actions">{button}</div>
    </>
  );
}

export function DialogHeader({
  titleId,
  title,
  descriptionId,
  children,
}: {
  titleId: string;
  title: string;
  descriptionId: string;
  children: ReactNode;
}) {
  return (
    <header className="dialog-heading">
      <div className="dialog-title">
        <h2 id={titleId}>{title}</h2>
      </div>
      <p id={descriptionId}>{children}</p>
    </header>
  );
}

export function DialogFooter({ children }: { children: ReactNode }) {
  return <footer className="dialog-footer">{children}</footer>;
}

// Very fast work still shows long enough to be seen.
function useVisibleBusy(busy: boolean) {
  const [held, setHeld] = useState(false);
  const since = useRef(0);
  useEffect(() => {
    if (busy) {
      since.current = Date.now();
      setHeld(true);
      return;
    }
    const timer = setTimeout(() => setHeld(false), since.current + 600 - Date.now());
    return () => clearTimeout(timer);
  }, [busy]);
  return busy || held;
}

export function HeaderIconAction({
  label,
  children,
  busy,
  ...action
}: { label: string; children: ReactNode } & (
  | { href: string; onClick?: never; disabled?: never; busy?: never }
  | { href?: never; onClick: () => void; disabled?: boolean; busy?: boolean }
)) {
  const working = useVisibleBusy(Boolean(busy));
  const attributes = {
    className: "icon-button header-icon-action",
    "aria-label": label,
    title: label,
  };
  return action.href !== undefined ? (
    <a {...attributes} href={action.href}>
      {children}
    </a>
  ) : (
    <>
      <button
        {...attributes}
        type="button"
        onClick={action.onClick}
        disabled={action.disabled || working}
        aria-busy={working || undefined}
      >
        {working ? <span className="button-spinner" aria-hidden="true" /> : children}
      </button>
      {busy !== undefined && (
        <span className="visually-hidden" role="status">
          {working ? `${label}: in progress` : ""}
        </span>
      )}
    </>
  );
}

export function Subcard({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="subcard" aria-label={title}>
      <header className="subcard-header">
        <h3>{title}</h3>
        {actions}
      </header>
      {children}
    </section>
  );
}

export function InsetSubcard({
  title,
  children,
  ...options
}: {
  title: string;
  children: ReactNode;
} & ({ as: "fieldset"; disabled?: boolean } | { as?: "section" })) {
  if (options.as === "fieldset") {
    return (
      <fieldset className="inset-subcard" disabled={options.disabled}>
        <legend>{title}</legend>
        {children}
      </fieldset>
    );
  }
  return (
    <section className="inset-subcard" aria-label={title}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

export function CompactTable({
  label,
  columns,
  children,
  className = "",
}: {
  label: string;
  columns: string[];
  children: ReactNode;
  className?: string;
}) {
  return (
    <table className={`compact-table ${className}`} aria-label={label}>
      <thead>
        <tr>
          {columns.map((column) => (
            <th key={column} scope="col">
              <span className="visually-hidden">{column}</span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

export function Card({
  title,
  children,
  className = "",
}: {
  title: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section data-slot="card" className={`panel ${className}`}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/**
 * Compact titled card. Without children it renders the header only, so a
 * collapsed summary card needs no empty body.
 */
export function HeaderCard({
  title,
  actions,
  children,
  className = "",
  region = false,
}: {
  title: string;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  /** Names the card as a landmark so people can jump between page areas. */
  region?: boolean;
}) {
  return (
    <section
      data-slot="header-card"
      className={`design-card ${className}`}
      aria-label={region ? title : undefined}
    >
      <header className="design-card-header">
        <h2>{title}</h2>
        {actions}
      </header>
      {children ? <div className="design-card-body">{children}</div> : null}
    </section>
  );
}

const alertBody = (tone: NoticeTone, title: string, message: string, children?: ReactNode) => (
  <>
    <Icon name={tone === "info" ? "clock" : "warning"} />
    <div>
      <p>
        <strong>{title}.</strong> <span>{message}</span>
        {children && !/[.!?]$/.test(message) ? "." : ""} {children}
      </p>
    </div>
  </>
);

/** The one compact error block. A recorded notice also appears in Notifications. */
export function Notice({
  tone = "warning",
  title,
  message,
  children,
  record = true,
}: {
  tone?: NoticeTone;
  title: string;
  message: string;
  children?: ReactNode;
  record?: boolean;
}) {
  useErrorNotice(tone, title, record ? message : undefined);
  return (
    <div role="alert" data-slot="alert" className={`alert alert-${tone}`}>
      {alertBody(tone, title, message, children)}
    </div>
  );
}

/** A problem that the server saved earlier. It is not a new event, so it is not recorded. */
export function SavedError({ message }: { message: string | null | undefined }) {
  if (!message) return null;
  return (
    <div data-slot="saved-error" className="alert alert-warning">
      {alertBody("warning", "Last problem", message)}
    </div>
  );
}

function describeError(error: unknown): {
  tone: "warning" | "danger";
  title: string;
  hint?: ReactNode;
} {
  const api = error instanceof ApiError ? error : undefined;
  const wait = (hint: string) => ({ tone: "warning" as const, title: "Try again later", hint });
  if (api?.status === 401)
    return {
      tone: "warning",
      title: "Sign in required",
      hint: <a href="/auth/login">Sign in with Microsoft</a>,
    };
  if (api?.providerState === "active")
    return wait(
      "A provider request is active. Its completion time is unknown. It will not retry automatically.",
    );
  if (api?.providerState === "saturated")
    return wait("Provider request capacity is full. It will not retry automatically.");
  if (api && (api.providerState === "paused" || api.retryAfterSeconds === 4294967295))
    return wait("Provider requests are paused. Review the service before resuming.");
  if (api && api.retryAfterSeconds !== null)
    return wait(
      `Wait at least ${api.retryAfterSeconds} ${api.retryAfterSeconds === 1 ? "second" : "seconds"}. It will not retry automatically.`,
    );
  if (api?.status === 429 || api?.status === 503)
    return wait("The service is busy or unavailable.");
  if (api?.status === 400 || api?.status === 409)
    return { tone: "warning", title: "Check and try again" };
  return { tone: "danger", title: "Request failed", hint: "Check the service or setup." };
}

export function Alert({ error, record }: { error: unknown; record?: boolean }) {
  if (!error) return null;
  const { tone, title, hint } = describeError(error);
  return (
    <Notice
      tone={tone}
      title={title}
      message={errorText(error)}
      {...(record === undefined ? {} : { record })}
    >
      {hint}
    </Notice>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export type Tone = "neutral" | "info" | "success" | "warning" | "danger";

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: Tone }) {
  return (
    <span data-slot="badge" className={`badge badge-${tone}`}>
      {children}
    </span>
  );
}

export function IconBadge({
  label,
  tone = "neutral",
  children,
}: {
  label: string;
  tone?: Tone;
  children: ReactNode;
}) {
  return (
    <span data-slot="badge" className={`badge badge-${tone} badge-icon`} title={label}>
      {children}
      <span className="visually-hidden">{label}</span>
    </span>
  );
}

/** The one status vocabulary: every status badge maps its state to a tone here. */
const STATUS_TONES = {
  ready: "success",
  complete: "success",
  scanning: "info",
  pending: "neutral",
  attention: "warning",
  failed: "danger",
} as const satisfies Record<string, Tone>;

export type Status = keyof typeof STATUS_TONES;

export function StatusBadge({ status, children }: { status: Status; children?: ReactNode }) {
  return <Badge tone={STATUS_TONES[status]}>{children ?? status}</Badge>;
}

export function TextField({
  note,
  id,
  "aria-describedby": describedBy,
  ...props
}: ComponentPropsWithRef<"input"> & { note?: ReactNode }) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const noteId = note ? `${inputId}-note` : undefined;
  return (
    <div className="text-field">
      <input
        {...props}
        id={inputId}
        aria-describedby={[describedBy, noteId].filter(Boolean).join(" ") || undefined}
      />
      {note && (
        <p className="text-field-note muted" id={noteId}>
          {note}
        </p>
      )}
    </div>
  );
}

export function MusicSearchCard({
  title,
  subtitle,
  detail,
  covers,
  searchLabel,
  fieldLabel,
  placeholder,
  value,
  maxLength,
  required = false,
  disabled = false,
  scopeControl,
  onChange,
  onSearch,
}: {
  title: string;
  subtitle: string;
  detail?: string;
  covers: string[];
  searchLabel: string;
  fieldLabel: string;
  placeholder: string;
  value: string;
  maxLength: number;
  required?: boolean;
  disabled?: boolean;
  scopeControl?: ReactNode;
  onChange: (value: string) => void;
  onSearch: (value: string) => void;
}) {
  const id = useId();
  return (
    <header className="focus-header library-hero search-hero">
      <div>
        <h1>{title}</h1>
        <p>{subtitle}</p>
        {detail && <p className="focus-flow">{detail}</p>}
        <form
          role="search"
          aria-label={searchLabel}
          className="search-hero-form"
          onSubmit={(event) => {
            event.preventDefault();
            const term = value.trim();
            if (!disabled && (!required || term)) onSearch(term);
          }}
        >
          <label htmlFor={id} className="visually-hidden">
            {fieldLabel}
          </label>
          <TextField
            id={id}
            type="search"
            value={value}
            maxLength={maxLength}
            required={required}
            placeholder={placeholder}
            onChange={(event) => onChange(event.target.value)}
          />
          {scopeControl}
          <Button type="submit" icon={<Icon name="search" />} disabled={disabled}>
            Search
          </Button>
        </form>
      </div>
      <FocusArt covers={covers} />
    </header>
  );
}

/** One settings line: label and hint on the left, control or value on the right. */
export function SettingsRow({
  label,
  hint,
  children,
  wide = false,
}: {
  label: string;
  hint?: ReactNode;
  children?: ReactNode | ((control: { id: string; "aria-describedby"?: string }) => ReactNode);
  wide?: boolean;
}) {
  const id = useId();
  const field = typeof children === "function";
  return (
    <div data-slot="settings-row" data-layout={wide ? "wide" : "inline"}>
      {field ? <label htmlFor={id}>{label}</label> : <strong>{label}</strong>}
      <div className="settings-row-control">
        {field ? children(hint ? { id, "aria-describedby": `${id}-hint` } : { id }) : children}
      </div>
      {hint && (
        <p className="settings-row-hint muted" id={field ? `${id}-hint` : undefined}>
          {hint}
        </p>
      )}
    </div>
  );
}

/** A compact number with a label, for counts and totals. */
export function StatTile({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div data-slot="stat-tile" className="stat-tile">
      <span className="stat-value">{value}</span>
      <span className="muted">{label}</span>
    </div>
  );
}

export function QueueCapacity({
  label,
  used,
  total,
  active,
}: {
  label: string;
  used: number;
  total: number;
  active?: number;
}) {
  const safeTotal = Math.max(0, total);
  // A lowered limit can leave more work queued than it allows. Show the real count.
  const safeUsed = Math.max(0, used);
  return (
    <div data-slot="queue-capacity" className="queue-capacity" role="group" aria-label={label}>
      <div className="queue-capacity-value">
        <strong>
          {safeUsed} of {safeTotal}
        </strong>
        <span className="muted">queue places used</span>
      </div>
      <meter
        className="queue-capacity-meter"
        min={0}
        max={safeTotal || 1}
        value={Math.min(safeUsed, safeTotal)}
        aria-label={`${label}: ${safeUsed} of ${safeTotal} queue places used`}
      >
        {safeUsed} of {safeTotal}
      </meter>
      {active !== undefined && (
        <span className="muted">
          {active} {active === 1 ? "operation" : "operations"} active
        </span>
      )}
    </div>
  );
}

/** Designed empty state: says what is missing and, when useful, what to do next. */
export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div data-slot="empty-state" className="empty-state">
      <strong>{title}</strong>
      {children ? <p className="muted">{children}</p> : null}
      {action}
    </div>
  );
}

export function LoadingState({ label = "Loading" }: { label?: string }) {
  return (
    <div data-slot="loading-state" className="loading-state" role="status">
      <span className="spinner" aria-hidden="true" />
      {label}
    </div>
  );
}

export function StartupState({
  error,
  onRetry,
  record,
}: {
  error?: unknown;
  onRetry: () => void;
  record?: boolean;
}) {
  const signIn = error instanceof ApiError && error.status === 401;
  return (
    <div className="startup-state" data-slot="startup-state">
      {error === undefined ? (
        <LoadingState label="Please wait while we check the backend." />
      ) : (
        <>
          <h2>{signIn ? "Sign in to continue" : "The application could not open"}</h2>
          <Alert error={error} {...(record === undefined ? {} : { record })} />
          {!signIn && (
            <Button variant="secondary" onClick={onRetry}>
              Retry
            </Button>
          )}
        </>
      )}
    </div>
  );
}

export function Check({
  checked,
  onChange,
  children,
  disabled = false,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{children}</span>
    </label>
  );
}

export function Switch({
  checked,
  onChange,
  ...attributes
}: {
  id: string;
  "aria-describedby"?: string;
  disabled?: boolean;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <input
      {...attributes}
      className="switch"
      type="checkbox"
      role="switch"
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
    />
  );
}

export function Pager({
  previous,
  next,
  busy = false,
}: {
  previous?: (() => void) | undefined;
  next?: (() => void) | undefined;
  busy?: boolean;
}) {
  return (
    <nav aria-label="Page controls" className="actions">
      <Button variant="secondary" disabled={!previous || busy} onClick={previous}>
        Previous page
      </Button>
      <Button variant="secondary" disabled={!next || busy} onClick={next}>
        Next page
      </Button>
    </nav>
  );
}

export function Cover({ title }: { title: string }) {
  return (
    <div className="cover-placeholder" aria-label={`No artwork loaded for ${title}`}>
      <svg viewBox="0 0 64 64" aria-hidden="true">
        <circle cx="32" cy="32" r="25" />
        <circle cx="32" cy="32" r="6" />
        <path d="M13 28a20 20 0 0 1 15-15M51 36a20 20 0 0 1-15 15" />
      </svg>
    </div>
  );
}
