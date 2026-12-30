import { lazy, memo, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import {
  api, hasBrowsableSourceOrigin, hostOf, isMobile,
  type InstalledSourceSummary, type SourceCookieOverviewItem, type SourceStateSnapshot, type SubscriptionPreview, type SubscriptionSiteInput,
} from "../../shared/api/api";
import { formatSourceImportError, formatUserError } from "../../shared/api/errorFormat";
import { clearCredential } from "../../shared/model/accountData";
import { useToast } from "../../shared/model/store";
import { Button, Surface, TextArea } from "../../shared/ui/ios/controls";
import { Loader } from "../../shared/ui/ios/effects";
import { LocalSearchInput } from "../../shared/ui/LocalSearchInput";
import { ConfirmDialog, DialogHeader, Modal, Sheet, Toggle } from "../../shared/ui/ui";
import { primeCachedSourceIcons } from "../../shared/model/sourceIcons";
import { SourceIconBadge } from "../../shared/ui/SourceIconBadge";
import { IBack, IBoltF, ICheck, IChevR, IClose, IFileText, IFilter, IHistory, ILink, ILayers, IList, IMore, IPin, IRefresh, IScan } from "../../shared/ui/icons";
import { formatI18nList, formatNamedError, N_, tr } from "../../shared/i18n";
import { copyText, pasteText } from "../../shared/lib/clipboard";
import { registerOverlayBack } from "../../shared/lib/back";
import { buildDemoOfflinePackageJson, isDemoOfflineSource } from "../../shared/lib/demoSource";
import { applySourceCatalogChange, extractSourceChangedSnapshot, mergeSourceCatalogSnapshot, notifySourceChanged, SOURCE_CATALOG_CHANGED_EVENT } from "../../shared/lib/sourceEvents";
import { LiveSourceTransferProgress, SourceTransferSpinner } from "../../shared/ui/SourceTransferProgressCard";
import { clearHomePagesForSource, STORAGE_KEYS } from "../../shared/storage/storage";
import SourceCheckbox from "./SourceCheckbox";
import { SourceGroupPicker, assignImportGroups, EMPTY_GROUP_SELECTION, type GroupSelection } from "./SourceGroupPicker";
import { BatchGroupsPanel, SourceGroupsPanel, SourceOrganizationFields } from "./SourceOrganizationPanel";
import { SourceSiteAccessPanel } from "./SourceSiteAccessPanel";
import { SourceSelect } from "../../shared/ui/SourceSelect";
import {
  groupIdsOf, EMPTY_ORGANIZATION, filterOrganizedSources, isSourceCheckFailed, organizationEntry,
  readSourceOrganization, sourceDisplayName, SourceOrganizationInputError, updateOrganizationEntry, updateSourceOrganization,
  applyVisibleOrder,
  type SourceOrganizationUpdate,
} from "./sourceOrganization";
import { useSourceChecks } from "./useSourceChecks";
import { useSourceDragSort } from "./useSourceDragSort";
import "./source-manager.css";

const LanInterconnect = lazy(() => import("./LanInterconnect"));
const SiteCookieManagerModal = lazy(() => import("./SiteCookieManagerModal"));
const SubscriptionPicker = lazy(() => import("./SubscriptionPicker"));
const TvQrSyncModal = lazy(() => import("./TvQrSyncModal"));
const RENDER_BATCH_SIZE = 60;
const SOURCE_SLOT_GAP = 10;
const DEFAULT_CARD_HEIGHT = 92;

/* ------------------------------------------------------------------ */
/* Dev-only mock sources: the bundled browser has no backend IPC, so    */
/* the installed list is empty locally. These samples let the source    */
/* cards be previewed without a Tauri/APK build. Only active in DEV.   */
/* ------------------------------------------------------------------ */
const DEV_MOCK_VERSION = "1.0.0";
const DEV_MOCK_INSTALLED_AT = 1735660800000;
const DEV_MOCK_SOURCE_IDS = ["dev-51-duanju", "dev-yishe", "dev-hefeng", "dev-subo", "dev-fanqie", "dev-mangguo", "dev-aiju", "dev-miju", "dev-xigua", "dev-hanman"];

function devMockCapabilities(lines: boolean): InstalledSourceSummary["capabilities"] {
  return {
    home: true,
    search: true,
    catalog: { categories: true, tags: true, rankings: true, authors: false },
    detail: { episodes: true, related: true, comments: false },
    playback: { hls: true, mp4: true, subtitles: true },
    posts: false,
    account: false,
    lines,
  };
}

function devMockSource(
  id: string,
  name: string,
  active: boolean,
  channelCount: number,
  hasLines: boolean,
): InstalledSourceSummary {
  return {
    id,
    name,
    version: DEV_MOCK_VERSION,
    description: "",
    author: "HGhubX",
    apiVersion: "1",
    runtimeKind: "quickjs",
    origins: ["https://example.com"],
    capabilities: devMockCapabilities(hasLines),
    catalog: {
      channels: Array.from({ length: channelCount }, (_, i) => ({
        id: `ch-${i + 1}`,
        label: `频道 ${i + 1}`,
        kind: "video" as const,
      })),
    },
    updateUrls: [],
    signature: { status: "self_signed", keyId: "", fingerprint: "" },
    installedAt: DEV_MOCK_INSTALLED_AT,
    active,
  };
}

function buildDevMockSnapshot(): SourceStateSnapshot {
  const sources: InstalledSourceSummary[] = [
    devMockSource("dev-51-duanju", "51短剧", true, 7, true),
    devMockSource("dev-yishe", "夜社视频", false, 12, false),
    devMockSource("dev-hefeng", "和风影视", false, 4, false),
    devMockSource("dev-subo", "速播短剧", false, 1, false),
    devMockSource("dev-fanqie", "番茄视频", false, 9, true),
    devMockSource("dev-mangguo", "芒果影视", false, 16, false),
    devMockSource("dev-aiju", "爱剧短剧", false, 8, true),
    devMockSource("dev-miju", "蜜桔剧场", false, 3, false),
    devMockSource("dev-xigua", "西瓜影视", false, 11, false),
    devMockSource("dev-hanman", "韩漫剧场", false, 6, true),
  ];
  return { activeSourceId: sources[0].id, allowUntrusted: true, sources };
}

function seedDevMockChecks(): void {
  if (typeof localStorage === "undefined") return;
  const key = STORAGE_KEYS.sourceChecks;
  let value: { version: number; results: Record<string, unknown> } = { version: 1, results: {} };
  try {
    const raw = localStorage.getItem(key);
    if (raw) value = JSON.parse(raw) || value;
  } catch { /* keep default */ }
  const results = (value.results ??= {});
  // 清掉上一轮 dev mock 留下的检测残留，避免无后端时的失败记录串到新样本。
  for (const key of Object.keys(results)) {
    if (key.startsWith("dev-")) delete results[key];
  }
  const stamp = Date.now();
  const add = (id: string, result: "failed" | "unreachable") => {
    results[id] = {
      version: DEV_MOCK_VERSION,
      installedAt: DEV_MOCK_INSTALLED_AT,
      checkedAt: stamp,
      result,
      ms: 120,
      itemCount: 0,
      reason: "dev mock",
    };
  };
  add("dev-yishe", "failed");
  add("dev-fanqie", "unreachable");
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
}

if (import.meta.env.DEV) seedDevMockChecks();

const SourceBatchRow = memo(function SourceBatchRow({
  src,
  displayName,
  checked,
  disabled,
  onToggle,
}: {
  src: InstalledSourceSummary;
  displayName: string;
  checked: boolean;
  disabled: boolean;
  onToggle: (id: string) => void;
}) {
  return (
    <label className={`src-card-batch ${checked ? "is-checked" : src.active ? "is-active" : ""}`}>
      <SourceCheckbox
        checked={checked}
        disabled={disabled}
        onChange={() => onToggle(src.id)}
        tone="default"
      />
      <div className="flex-1 min-w-0">
        <div className="src-card-title-row">
          <span className="src-card-name" title={displayName !== src.name ? src.name : undefined}>{displayName}</span>
        </div>
      </div>
    </label>
  );
});

const SourceCard = memo(function SourceCard({
  src,
  entry,
  displayName,
  groupNames,
  channelCount,
  menuOpen,
  sharing,
  checkFailed,
  lineError,
  lineBase,
  lineLoaded,
  autoLineOn,
  sourceActionsBusy,
  onToggleActive,
  onOpenMenu,
  onOpenLines,
  onToggleAutoLine,
  dragHandlers,
  isDragging,
  consumeSuppressClick,
}: {
  src: InstalledSourceSummary;
  entry: ReturnType<typeof organizationEntry>;
  displayName: string;
  groupNames: { id: string; name: string }[];
  channelCount: number;
  menuOpen: boolean;
  sharing: boolean;
  checkFailed: boolean;
  lineError: string;
  lineBase: string;
  lineLoaded: boolean;
  autoLineOn: boolean;
  sourceActionsBusy: boolean;
  onToggleActive: (on: boolean) => void;
  onOpenMenu: (id: string, el: HTMLElement, edge: "first" | "last") => void;
  onOpenLines?: () => void;
  onToggleAutoLine?: (on: boolean) => void;
  dragHandlers: {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
    onContextMenu: (e: ReactMouseEvent<HTMLElement>) => void;
  };
  isDragging: boolean;
  consumeSuppressClick: () => boolean;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const openMenu = () => {
    if (consumeSuppressClick()) return;
    if (sourceActionsBusy) return;
    if (rootRef.current) onOpenMenu(src.id, rootRef.current, "first");
  };
  const showLines = Boolean(src.active && src.capabilities?.lines && onOpenLines);
  return (
    <Surface
      ref={rootRef}
      data-id={src.id}
      {...dragHandlers}
      className={`src-card ${src.active ? "is-active" : ""} ${checkFailed ? "is-check-failed" : ""} ${menuOpen ? "is-menu-open" : ""} ${isDragging ? "is-dragging" : ""}`}
      title={tr("source.moreActions")}
    >
      <div className="src-card-head">
        <div className="src-card-tap" role="button" tabIndex={0} onClick={openMenu} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openMenu(); } }}>
          <SourceIconBadge source={src} displayName={displayName} active={src.active} className="src-card-icon" />
          <div className="src-card-id">
            <div className="src-card-title-row">
              <span className="src-card-name" title={entry.alias ? src.name : undefined}>{displayName}</span>
              {channelCount > 0 && <span className="src-card-count">({channelCount})</span>}
              {entry.archived && (
                <span className="src-badge bg-s3 text-mut">{tr("source.archived")}</span>
              )}
              {isDemoOfflineSource(src) && (
                <span className="src-badge src-badge-demo">{tr("common.demo")}</span>
              )}
              {groupNames.map(group => <span className="src-badge src-badge-group max-w-full" key={group.id}><span className="truncate">{group.name}</span></span>)}
            </div>
            {entry.alias && entry.alias !== src.name && (
              <div className="text-[11.5px] text-mut truncate mt-0.5">{src.name}</div>
            )}
          </div>
        </div>

        <div className="src-card-actions">
          <Toggle
            desktop
            label={src.active ? tr("common.disable") : tr("common.enable")}
            on={src.active}
            disabled={sourceActionsBusy}
            onChange={onToggleActive}
          />
          {sharing && <SourceTransferSpinner size="sm" />}
        </div>
      </div>

      <LiveSourceTransferProgress kind="export" active={sharing} />

      {entry.note && <p className="src-card-note">{entry.note}</p>}

      {showLines && (
        <div className="src-card-lines">
          <Button
            type="button"
            onClick={onOpenLines}
            className="src-card-line-btn pressable"
          >
            <span className="src-card-line-icon" aria-hidden="true"><IBoltF size={14} /></span>
            <span className="src-card-line-main">
              <span className="src-card-line-label">{tr("settings.playbackLine")}</span>
              <span className="src-card-line-host">{lineError || (lineBase ? hostOf(lineBase) : lineLoaded ? tr("common.notSet") : tr("network.loading"))}</span>
            </span>
            <IChevR size={14} className="text-mut shrink-0" />
          </Button>
          {onToggleAutoLine && (
            <div className="src-card-auto-line">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-on">{tr("settings.autoLineSelection")}</div>
                <div className="text-[11.5px] text-mut">{tr("settings.probeAlternativeLinesWhenDefaultIs")}</div>
              </div>
              <Toggle desktop label={tr("settings.autoLineSelection")} on={autoLineOn} onChange={onToggleAutoLine} />
            </div>
          )}
        </div>
      )}
    </Surface>
  );
});

function IEdit({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={1.85} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

function ITrash({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={1.85} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 7h16" />
      <path d="M9.5 7V4.8A1.3 1.3 0 0 1 10.8 3.5h2.4a1.3 1.3 0 0 1 1.3 1.3V7" />
      <path d="M6.5 7 7.4 19a1.8 1.8 0 0 0 1.8 1.6h5.6a1.8 1.8 0 0 0 1.8-1.6L17.5 7" />
      <path d="M10 11.5v5M14 11.5v5" />
    </svg>
  );
}

function IShield({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={1.85} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 3 5 6v6c0 4.5 3 7.8 7 9 4-1.2 7-4.5 7-9V6l-7-3Z" />
      <path d="m9.5 12.2 1.8 1.8 3.5-3.8" />
    </svg>
  );
}

type OpenSourceMenu = {
  id: string;
  trigger: HTMLElement;
  focusEdge: "first" | "last";
};

type MenuPosition = {
  top: number;
  right: number;
  width: number;
  maxHeight: number;
  above: boolean;
};

type OrganizationView =
  | { kind: "groups" }
  | { kind: "batchGroups"; name: string }
  | { kind: "source"; id: string; name: string }
  | { kind: "siteAccess"; id: string; name: string }
  | { kind: "share"; name: string; url: string };
const SOURCE_ACTION = isMobile ? "min-h-11 text-[13px] font-medium" : "min-h-[38px] text-[13px] font-medium";

export default function SourceManager({
  open,
  onClose,
  embedded = false,
  onOpenLines,
  lineBase = "",
  lineLoaded = false,
  lineError = "",
  autoLineOn = false,
  onToggleAutoLine,
}: {
  open: boolean;
  onClose: () => void;
  embedded?: boolean;
  onOpenLines?: () => void;
  lineBase?: string;
  lineLoaded?: boolean;
  lineError?: string;
  autoLineOn?: boolean;
  onToggleAutoLine?: (on: boolean) => void;
}) {
  const toast = useToast();
  const [state, setState] = useState<SourceStateSnapshot | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionId, setActionId] = useState("");
  const [error, setError] = useState("");
  const [scanOpen, setScanOpen] = useState(false);
  const [scanRendered, setScanRendered] = useState(false);
  useEffect(() => {
    if (scanOpen) { setScanRendered(true); return; }
    if (!scanRendered) return;
    const reduced = typeof window !== "undefined"
      && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(() => setScanRendered(false), reduced ? 0 : 220);
    return () => window.clearTimeout(timer);
  }, [scanOpen, scanRendered]);
  const [lanOpen, setLanOpen] = useState(false);
  const [lanTarget, setLanTarget] = useState<string | null>(null);
  const [cookieManagerOpen, setCookieManagerOpen] = useState(false);
  const [cookieBySource, setCookieBySource] = useState<ReadonlyMap<string, SourceCookieOverviewItem>>(() => new Map());
  const [subscription, setSubscription] = useState<SubscriptionPreview | null>(null);
  const [sourceQuery, setSourceQuery] = useState("");
  const [sourceFilter, setFilter] = useState("all");
  const [filterGroups, setFilterGroups] = useState(EMPTY_GROUP_SELECTION);
  const [importGroups, setImportGroups] = useState<GroupSelection | null>(null);
  const setSourceFilter = (next: string) => {
    setFilter(next);
    setFilterGroups(EMPTY_GROUP_SELECTION);
  };
  const [organization, setOrganization] = useState(EMPTY_ORGANIZATION);
  const [organizationError, setOrganizationError] = useState("");
  const [organizationView, setOrganizationView] = useState<OrganizationView | null>(null);
  const [dragOrderIds, setDragOrderIds] = useState<readonly string[] | null>(null);
  const [cardHeights, setCardHeights] = useState<Record<string, number>>({});
  const heightObserversRef = useRef<Map<string, ResizeObserver>>(new Map());
  const organizationTrigger = useRef<HTMLElement | null>(null);
  const organizationTitle = useRef<HTMLDivElement>(null);
  const sourceFilterRef = useRef<HTMLButtonElement>(null);
  const [managing, setManaging] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirmBatch, setConfirmBatch] = useState(false);
  const [confirmRemoveSource, setConfirmRemoveSource] = useState<InstalledSourceSummary | null>(null);
  const [removeError, setRemoveError] = useState("");
  const [openMenu, setOpenMenu] = useState<OpenSourceMenu | null>(null);
  const [menuPos, setMenuPos] = useState<MenuPosition | null>(null);
  const [panelMenuOpen, setPanelMenuOpen] = useState(false);
  const panelMenuTrigger = useRef<HTMLButtonElement | null>(null);
  const panelMenuRef = useRef<HTMLDivElement | null>(null);
  const panelRootRef = useRef<HTMLDivElement>(null);
  const scrollBodyRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const openMenuRef = useRef<OpenSourceMenu | null>(null);
  openMenuRef.current = openMenu;
  const menuId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const checks = useSourceChecks(open);
  const [visibleLimit, setVisibleLimit] = useState(RENDER_BATCH_SIZE);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  // 弹框打开那一刻的启用源 id；冻结整个弹框生命周期，弹框内切换开关不触发重排，关闭重开才刷新。
  const frozenActiveIdRef = useRef<string | null>(null);
  const sourceActionsBusy = !!actionId || busy || checks.busy;
  const installed = state?.sources ?? [];

  const closeMenu = useCallback((restoreFocus = false) => {
    const current = openMenuRef.current;
    if (!current) return;
    openMenuRef.current = null;
    if (restoreFocus && current.trigger.isConnected) {
      current.trigger.focus({ preventScroll: true });
    }
    setOpenMenu(null);
    setMenuPos(null);
  }, []);

  const closePanelMenu = useCallback(() => setPanelMenuOpen(false), []);

  const load = async (showError = true): Promise<SourceStateSnapshot | null> => {
    try {
      const next = await api.sourceState();
      setState(prev => mergeSourceCatalogSnapshot(prev, next));
      if (openRef.current && frozenActiveIdRef.current === null) {
        frozenActiveIdRef.current = next?.activeSourceId ?? null;
      }
      if (showError) setError("");
      return next;
    } catch (e) {
      if (import.meta.env.DEV) {
        const mock = buildDevMockSnapshot();
        setState(mock);
        if (openRef.current && frozenActiveIdRef.current === null) {
          frozenActiveIdRef.current = mock.activeSourceId;
        }
        return mock;
      }
      if (showError) setError(e instanceof Error ? e.message : String(e || tr("common.loadFailed")));
      return null;
    }
  };

  const loadCookieOverview = useCallback(async () => {
    try {
      const list = await api.sourceCookieListAll();
      if (!openRef.current) return;
      setCookieBySource(new Map(list.map((item) => [item.sourceId, item])));
    } catch {
      /* keep previous cookie overview badges */
    }
  }, []);

  useEffect(() => {
    if (open) {
      frozenActiveIdRef.current = null;
      void load();
      void loadCookieOverview();
    } else {
      checks.stop();
      checks.clear();
      setScanOpen(false);
      setImportGroups(null);
      setLanOpen(false);
      setLanTarget(null);
      setCookieManagerOpen(false);
      setSubscription(null);
      setSourceQuery("");
      setSourceFilter("all");
      setOrganizationView(null);
      organizationTrigger.current = null;
      setManaging(false);
      setSelectedIds(new Set());
      setConfirmBatch(false);
      setConfirmRemoveSource(null);
      setRemoveError("");
      setOpenMenu(null);
      setMenuPos(null);
      setPanelMenuOpen(false);
    }
  }, [open, loadCookieOverview]);

  useEffect(() => {
    if (!open) return;
    const onCookiesUpdated = () => {
      void loadCookieOverview();
    };
    window.addEventListener("hg:source-cookies-updated", onCookiesUpdated);
    return () => window.removeEventListener("hg:source-cookies-updated", onCookiesUpdated);
  }, [open, loadCookieOverview]);

  useEffect(() => {
    if (!open) return;
    const onSourceChanged = (event: Event) => {
      const snapshot = extractSourceChangedSnapshot(event);
      if (snapshot) {
        setState(snapshot);
        return;
      }
      void load(false);
    };
    const onCatalogChanged = (event: Event) => setState(prev => applySourceCatalogChange(prev, event));
    window.addEventListener("hg:source-changed", onSourceChanged);
    window.addEventListener(SOURCE_CATALOG_CHANGED_EVENT, onCatalogChanged);
    return () => {
      window.removeEventListener("hg:source-changed", onSourceChanged);
      window.removeEventListener(SOURCE_CATALOG_CHANGED_EVENT, onCatalogChanged);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const refresh = () => {
      try {
        setOrganization(readSourceOrganization());
        setOrganizationError("");
      } catch {
        setOrganizationError(tr("source.couldNotLoadVideoSourcePreferences"));
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEYS.sourceOrganization || event.key === null) refresh();
    };
    refresh();
    window.addEventListener("storage", onStorage);
    window.addEventListener("hg:source-org-changed", refresh);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("hg:source-org-changed", refresh);
    };
  }, [open]);

  useEffect(() => {
    if (organizationView) organizationTitle.current?.focus({ preventScroll: true });
  }, [organizationView]);

  const commitOrganization = (update: SourceOrganizationUpdate) => {
    try {
      setOrganization(updateSourceOrganization(update));
      setOrganizationError("");
      return "";
    } catch (e) {
      return e instanceof SourceOrganizationInputError ? e.message : tr("source.couldNotSaveVideoSourcePreferences");
    }
  };

  const showOrganizationView = (view: OrganizationView, trigger: HTMLElement | null) => {
    organizationTrigger.current = trigger;
    setOrganizationView(view);
  };
  const leaveOrganization = useCallback(() => {
    const trigger = organizationTrigger.current;
    organizationTrigger.current = null;
    setOrganizationView(null);
    requestAnimationFrame(() => {
      if (!trigger?.getClientRects().length) {
        organizationTitle.current?.focus({ preventScroll: true });
      } else trigger.focus({ preventScroll: true });
    });
  }, []);

  const activeFilter = (sourceFilter.startsWith("group-") && !organization.groups.some(group => group.id === sourceFilter))
    || (sourceFilter === "multi" && organization.groups.length < 2) ? "all" : sourceFilter;
  const validFilterIds = useMemo(() => filterGroups.ids.filter(id => organization.groups.some(g => g.id === id)),
    [filterGroups, organization.groups]);
  const filterChoiceGroups = useMemo(() => [
    { options: [
      { value: "all", label: tr("common.all") },
      { value: "pinned", label: tr("source.pinned") },
      { value: "ungrouped", label: tr("settings.ungrouped") },
      { value: "archived", label: tr("source.archived") },
    ] },
    { label: tr("source.checkStatus"), options: [
      { value: "check-failed", label: tr("source.checkFailed") },
      { value: "check-passed", label: tr("settings.checkPassed") },
    ] },
    ...(organization.groups.length ? [{ label: tr("source.customGroups"),
      options: [
        ...(organization.groups.length > 1 ? [{ value: "multi", label: tr("source.groupsFilter") }] : []),
        ...organization.groups.map(group => ({ value: group.id, label: group.name })),
      ],
    }] : []),
  ], [organization.groups]);

  useEffect(() => {
    if (open && state?.sources?.length) primeCachedSourceIcons(state.sources);
  }, [open, state?.sources]);
  const importSelection = importGroups ?? (activeFilter.startsWith("group-")
    ? { ids: [activeFilter], name: "" } : EMPTY_GROUP_SELECTION);
  const assignImportedToGroup = (ids: readonly string[], selection: GroupSelection) => {
    const warning = assignImportGroups(ids, selection);
    if (warning) setOrganizationError(warning);
    else setImportGroups(null);
  };

  const doImport = async (inputOverride?: string, alreadyBusy = false) => {
    const fromOverride = typeof inputOverride === "string";
    const raw = (fromOverride ? inputOverride : draft).trim();
    if (!raw || (!alreadyBusy && (busy || sourceActionsBusy))) return;
    const targetGroups = importSelection;
    if (!alreadyBusy) setBusy(true);
    setError("");
    try {
      const res = await api.sourceResolveImport(raw, true);
      if (res.kind === "subscription") {
        setSubscription(res.preview);
        return;
      }
      if (res.kind === "bundleImported") {
        const failedNote = res.failed.length > 0
          ? tr(
              "app.sitesFailedToImport",
              res.failed.length,
              formatI18nList(res.failed.map((f) => formatNamedError(f.name, formatSourceImportError(f.error).message))),
            )
          : "";
        if (!res.imported.length) {
          setError(failedNote || tr("common.failed"));
          return;
        }
        assignImportedToGroup(res.imported.map((s) => s.id), targetGroups);
        if (!fromOverride) setDraft("");
        notifySourceChanged(await load());
        if (failedNote) setError(failedNote);
        toast(
          res.failed.length > 0
            ? tr("app.importedVideoSourcesFailed", res.imported.length, res.failed.length)
            : tr("app.importedVideoSources", res.imported.length),
          res.failed.length > 0 ? "info" : "ok",
        );
        return;
      }
      assignImportedToGroup([res.summary.id], targetGroups);
      if (!fromOverride) setDraft("");
      notifySourceChanged(await load());
      toast(tr("common.importedV", res.summary.name, res.summary.version), "ok");
    } catch (e) {
      setError(formatSourceImportError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const confirmSubscription = async (items: SubscriptionSiteInput[]) => {
    if (busy || !items.length) return;
    const targetGroups = importSelection;
    setBusy(true);
    setError("");
    try {
      const res = await api.sourceImportSubscription(items, true);
      const failedNote = res.failed.length > 0
        ? tr(
            "app.sitesFailedToImport",
            res.failed.length,
            formatI18nList(res.failed.map((f) => formatNamedError(f.name, formatSourceImportError(f.error).message))),
          )
        : "";
      if (!res.imported.length) {
        // 全部失败：保留选择器和草稿，便于调整勾选后重试。
        setError(failedNote || tr("common.failed"));
        return;
      }
      assignImportedToGroup(res.imported.map((s) => s.id), targetGroups);
      setSubscription(null);
      setDraft("");
      notifySourceChanged(await load());
      if (failedNote) setError(failedNote);
      toast(
        res.failed.length > 0
          ? tr("app.importedVideoSourcesFailed", res.imported.length, res.failed.length)
          : tr("app.importedVideoSources", res.imported.length),
        res.failed.length > 0 ? "info" : "ok",
      );
    } catch (e) {
      setError(formatUserError(e, N_("common.failed")));
    } finally {
      setBusy(false);
    }
  };

  const visibleSources = useMemo(() => {
    const multi = activeFilter === "multi";
    const rows = filterOrganizedSources(state?.sources ?? [], organization, multi ? "all" : activeFilter, sourceQuery, checks.resultFor);
    const filtered = multi && validFilterIds.length
      ? rows.filter(source => groupIdsOf(organizationEntry(organization, source.id)).some(id => validFilterIds.includes(id)))
      : rows;
    // 仅按打开弹框时冻结的启用源置顶；弹框内切换开关不重排，关闭重开后再按最新启用源排序。
    const baseId = frozenActiveIdRef.current;
    return [...filtered].sort((a, b) => Number(b.id === baseId) - Number(a.id === baseId));
  }, [state?.sources, organization, activeFilter, sourceQuery, checks.resultFor, validFilterIds]);
  const visibleIds = useMemo(() => visibleSources.map(s => s.id), [visibleSources]);
  const orderedSources = useMemo(() => {
    if (!dragOrderIds) return visibleSources;
    const byId = new Map(visibleSources.map(s => [s.id, s]));
    return dragOrderIds.map(id => byId.get(id)).filter((s): s is InstalledSourceSummary => Boolean(s));
  }, [visibleSources, dragOrderIds]);
  const dragSort = useSourceDragSort({
    items: dragOrderIds ?? visibleIds,
    getGeometry: () => slotLayout.slots,
    enabled: !managing && !sourceActionsBusy,
    onLiveReorder: (next) => setDragOrderIds(next),
    onCommit: (next) => {
      // 启用源按产品要求始终置顶：落库时把冻结启用源固定到手动顺序首位，
      // 避免被拖到它前面的普通源写进 order 首位，造成落库顺序与显示置顶不一致。
      const baseId = frozenActiveIdRef.current;
      const ordered = baseId && next.includes(baseId)
        ? [baseId, ...next.filter(id => id !== baseId)]
        : next;
      commitOrganization(prev => applyVisibleOrder(prev, visibleIds, ordered));
      setDragOrderIds(null);
    },
  });
  const failedSources = useMemo(
    () => installed.filter((src) => isSourceCheckFailed(checks.resultFor(src))),
    [installed, checks.resultFor],
  );
  const visibleFailedIds = useMemo(
    () => visibleSources.filter((src) => isSourceCheckFailed(checks.resultFor(src))).map((src) => src.id),
    [visibleSources, checks.resultFor],
  );

  const tryDemoOffline = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api.sourceImport(buildDemoOfflinePackageJson(), true);
      notifySourceChanged(await load());
      toast(tr("source.offlineDemoSourceEnabled"), "ok");
    } catch (e) {
      setError(formatUserError(e, N_("common.failed")));
    } finally {
      setBusy(false);
    }
  };

  const pasteAndImport = async () => {
    if (busy || sourceActionsBusy) return;
    const typed = draft.trim();
    if (typed) {
      void doImport(typed, true);
      return;
    }
    let text = "";
    try {
      text = (await pasteText()).trim();
    } catch {
      text = "";
    }
    if (!text) {
      toast(tr("source.clipboardIsEmpty"), "info");
      return;
    }
    void doImport(text, true);
  };

  const onFilePick = async (file: File | undefined) => {
    if (!file || busy || sourceActionsBusy) return;
    setBusy(true);
    setError("");
    let raw = "";
    try {
      raw = (await file.text()).trim();
    } catch {
      setError(tr("app.failedToReadFile"));
      setBusy(false);
      return;
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
    if (!raw) {
      setError(tr("app.theSourceFileIsEmpty"));
      setBusy(false);
      return;
    }
    await doImport(raw, true);
  };

  const activate = async (id: string | null, name?: string) => {
    setActionId(id ?? "__off__");
    setError("");
    try {
      const next = await api.sourceActivate(id);
      setState(next);
      notifySourceChanged(next);
      toast(id ? tr("settings.enabled", name || id) : tr("source.disabled"), "ok");
    } catch (e) {
      if (import.meta.env.DEV) {
        setState(prev => {
          if (!prev) return prev;
          const sources = prev.sources.map(s => ({ ...s, active: id !== null && s.id === id }));
          return { ...prev, activeSourceId: id, sources };
        });
        return;
      }
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setActionId("");
    }
  };

  const testSource = async (s: InstalledSourceSummary) => {
    setActionId(`test:${s.id}`);
    setError("");
    try {
      const res = await api.sourceTest(s.id);
      if (res.ok) toast(tr("source.okMsItems", res.ms, res.itemCount), "ok");
      else toast(res.error || tr("settings.checkDidNotPass"), "info");
    } catch (e) {
      toast(formatSourceImportError(e).message, "info");
    } finally {
      setActionId("");
    }
  };

  const checkUpdate = async (id: string) => {
    setActionId(`upd:${id}`);
    try {
      const res = await api.sourceCheckUpdate(id);
      const next = await load();
      if (res.updated) {
        notifySourceChanged(next);
        toast(tr("source.updatedToV", res.toVersion), "ok");
      } else {
        toast(tr("source.upToDateV", res.fromVersion), "ok");
      }
    } catch (e) {
      setError(formatSourceImportError(e).message);
    } finally {
      setActionId("");
    }
  };

  const rollback = async (id: string) => {
    setActionId(`rb:${id}`);
    try {
      const res = await api.sourceRollback(id);
      notifySourceChanged(await load());
      toast(tr("source.rolledBackToV", res.version), "ok");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setActionId("");
    }
  };

  const shareSources = async (
    ids: string[],
    label: string,
    key: string,
    trigger?: HTMLElement,
    exitBatchAfter = false,
  ) => {
    if (!ids.length || sourceActionsBusy) return;
    setActionId(key);
    setError("");
    try {
      const url = await api.sourceCreateShareLink(ids);
      if (!openRef.current) return;
      try {
        await copyText(url);
        if (!openRef.current) return;
        if (exitBatchAfter) exitManaging();
        toast(tr("source.shareLinkCopied"), "ok");
      } catch {
        if (!openRef.current) return;
        if (exitBatchAfter) exitManaging();
        toast(tr("source.autoCopyFailedPleaseCopyManually"), "info");
        showOrganizationView({ kind: "share", name: label, url }, trigger ?? null);
      }
    } catch (e) {
      if (openRef.current) {
        const msg = formatUserError(e, N_("common.failed"));
        setError(msg);
        toast(msg, "info");
      }
    } finally {
      setActionId("");
    }
  };

  const retryCopyShareLink = async (url: string) => {
    if (sourceActionsBusy) return;
    setActionId("share:retry");
    try {
      await copyText(url);
      if (!openRef.current) return;
      toast(tr("source.shareLinkCopied"), "ok");
      leaveOrganization();
    } catch {
      if (openRef.current) toast(tr("source.copyFailedSelectTheShareLink"), "info");
    } finally {
      setActionId("");
    }
  };

  const remove = async (id: string): Promise<boolean> => {
    setActionId(`rm:${id}`);
    setRemoveError("");
    try {
      const removedOrigins = state?.sources.find((s) => s.id === id)?.origins;
      const nextState = await api.sourceRemove(id);
      if (!nextState.sources.some((s) => s.id === id)) {
        clearCredential(id, removedOrigins);
        clearHomePagesForSource(id);
      }
      setState(nextState);
      setSelectedIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      if (activeFilter === "check-failed" && nextState.sources.length > 0 && !nextState.sources.some((s) => isSourceCheckFailed(checks.resultFor(s)))) {
        setSourceFilter("all");
      }
      notifySourceChanged(nextState);
      toast(tr("common.removed"), "ok");
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      setRemoveError(msg);
      return false;
    } finally {
      setActionId("");
    }
  };

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  useEffect(() => {
    setVisibleLimit(RENDER_BATCH_SIZE);
  }, [activeFilter, sourceQuery, managing, open, filterGroups]);

  const renderedSources = useMemo(
    () => (orderedSources.length > visibleLimit ? orderedSources.slice(0, visibleLimit) : orderedSources),
    [orderedSources, visibleLimit],
  );
  const hasMoreSources = visibleSources.length > visibleLimit;

  // Positional layout: each card sits in an absolute slot whose top is the
  // accumulated height above it. When the order changes, the slot `top` moves
  // and glides via the CSS transition — no per-frame FLIP offset needed.
  const slotLayout = useMemo(() => {
    const slots: Record<string, { top: number; height: number }> = {};
    let acc = 0;
    for (const src of renderedSources) {
      const h = cardHeights[src.id] ?? DEFAULT_CARD_HEIGHT;
      slots[src.id] = { top: acc, height: h };
      acc += h + SOURCE_SLOT_GAP;
    }
    return { slots, totalHeight: Math.max(0, acc - SOURCE_SLOT_GAP) };
  }, [renderedSources, cardHeights]);

  const measureSourceSlot = useCallback((id: string) => (el: HTMLElement | null) => {
    const observers = heightObserversRef.current;
    const existing = observers.get(id);
    if (!el) {
      existing?.disconnect();
      observers.delete(id);
      return;
    }
    const apply = () => {
      const h = el.offsetHeight;
      setCardHeights(prev => (prev[id] === h ? prev : { ...prev, [id]: h }));
    };
    if (typeof ResizeObserver === "undefined") {
      apply();
      return;
    }
    if (existing) {
      existing.disconnect();
    }
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    observers.set(id, ro);
    apply();
  }, []);

  useEffect(() => () => {
    heightObserversRef.current.forEach(ro => ro.disconnect());
    heightObserversRef.current.clear();
  }, []);

  useEffect(() => {
    if (!open || !hasMoreSources) return undefined;
    const node = loadMoreRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return undefined;
    const scroller = embedded
      ? (scrollBodyRef.current?.closest<HTMLElement>(".scroll-y") ?? null)
      : scrollBodyRef.current;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleLimit((prev) => prev + RENDER_BATCH_SIZE);
        }
      },
      { root: scroller, rootMargin: "320px 0px" },
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, [embedded, open, hasMoreSources, visibleLimit]);

  const exitManaging = () => {
    setManaging(false);
    setSelectedIds(new Set());
    setConfirmBatch(false);
  };

  const manageFailedSources = () => {
    if (sourceActionsBusy || !failedSources.length) return;
    setSourceQuery("");
    setSourceFilter("check-failed");
    setSelectedIds(new Set(failedSources.map((s) => s.id)));
    setConfirmBatch(false);
    setManaging(true);
  };

  const selectedSources = (state?.sources ?? []).filter((s) => selectedIds.has(s.id));
  const selectedActive = selectedSources.some((s) => s.active);
  const selectedHidden = selectedSources.filter((s) => !visibleSources.includes(s)).length;

  const removeSelected = async () => {
    const targets = selectedSources.map((s) => ({ id: s.id, origins: s.origins }));
    const ids = targets.map((s) => s.id);
    if (!ids.length || sourceActionsBusy) return;
    setActionId("rm:batch");
    setError("");
    try {
      const nextState = await api.sourceRemoveMany(ids);
      const remainingIds = new Set(nextState.sources.map((s) => s.id));
      for (const target of targets) {
        if (!remainingIds.has(target.id)) {
          clearCredential(target.id, target.origins);
          clearHomePagesForSource(target.id);
        }
      }
      setState(nextState);
      setSelectedIds(new Set());
      setManaging(false);
      if (activeFilter === "check-failed" && nextState.sources.length > 0 && !nextState.sources.some((s) => isSourceCheckFailed(checks.resultFor(s)))) {
        setSourceFilter("all");
      }
      notifySourceChanged(nextState);
      toast(tr("source.removedVideoSources", ids.length), "ok");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setActionId("");
      setConfirmBatch(false);
    }
  };

  const activeMenuSource = openMenu && !managing && !organizationView
    ? visibleSources.find((src) => src.id === openMenu.id) ?? null
    : null;
  const activeMenuEntry = activeMenuSource ? organizationEntry(organization, activeMenuSource.id) : null;

  useEffect(() => {
    if (openMenu && !activeMenuSource) {
      setOpenMenu(null);
      setMenuPos(null);
    }
  }, [openMenu, activeMenuSource]);

  useLayoutEffect(() => {
    if (isMobile || !openMenu || !activeMenuSource) {
      setMenuPos(null);
      return;
    }
    const panel = panelRootRef.current;
    const menu = menuRef.current;
    const trigger = openMenu.trigger;
    if (!panel || !menu || !trigger.isConnected) return;

    const scroller = embedded ? panel.closest<HTMLElement>(".scroll-y") : scrollBodyRef.current;

    const place = () => {
      const panelRect = panel.getBoundingClientRect();
      const triggerRect = trigger.getBoundingClientRect();
      if (scroller) {
        const scrollerRect = scroller.getBoundingClientRect();
        if (triggerRect.bottom < scrollerRect.top || triggerRect.top > scrollerRect.bottom) {
          closeMenu(false);
          return;
        }
      }
      const margin = 10;
      const gap = 6;
      const boundsTop = embedded ? Math.max(panelRect.top, scroller?.getBoundingClientRect().top ?? 0) : panelRect.top;
      const boundsBottom = embedded ? Math.min(panelRect.bottom, scroller?.getBoundingClientRect().bottom ?? window.innerHeight) : panelRect.bottom;
      const availableSpan = Math.max(140, boundsBottom - boundsTop - margin * 2);
      const menuHeight = Math.min(menu.scrollHeight || 220, availableSpan);
      const spaceBelow = boundsBottom - triggerRect.bottom - margin - gap;
      const spaceAbove = triggerRect.top - boundsTop - margin - gap;
      const placeAbove = spaceBelow < menuHeight && spaceAbove > spaceBelow;
      const maxHeight = Math.max(120, Math.floor(placeAbove ? spaceAbove : spaceBelow));
      const effectiveHeight = Math.min(menuHeight, maxHeight);
      const rawTop = placeAbove
        ? triggerRect.top - panelRect.top - effectiveHeight - gap
        : triggerRect.bottom - panelRect.top + gap;
      const minTop = Math.max(margin, boundsTop - panelRect.top + margin);
      const maxTop = Math.max(minTop, boundsBottom - panelRect.top - effectiveHeight - margin);
      const top = Math.max(minTop, Math.min(rawTop, maxTop));
      const cardWidth = triggerRect.width;
      const rawRight = panelRect.right - triggerRect.right;
      const maxRight = Math.max(margin, panelRect.width - cardWidth - margin);
      const right = Math.max(margin, Math.min(rawRight, maxRight));
      setMenuPos({ top: Math.round(top), right: Math.round(right), width: Math.round(cardWidth), maxHeight, above: placeAbove });
    };

    place();
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'));
    const target = openMenu.focusEdge === "last" ? items[items.length - 1] : items[0];
    (target ?? menu).focus({ preventScroll: true });

    window.addEventListener("resize", place);
    scroller?.addEventListener("scroll", place, { passive: true });
    return () => {
      window.removeEventListener("resize", place);
      scroller?.removeEventListener("scroll", place);
    };
  }, [openMenu, activeMenuSource, closeMenu, embedded]);

  useEffect(() => {
    if (!embedded || !open || (!openMenu && !organizationView)) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      if (document.querySelector(".ios-overlay.is-open, [data-overlay-popup]")) return;
      if (panelRootRef.current?.closest("[inert], [hidden]")) return;
      event.preventDefault();
      event.stopPropagation();
      if (openMenuRef.current) closeMenu(true);
      else if (organizationView) leaveOrganization();
    };
    window.addEventListener("keydown", onEscape, true);
    return () => window.removeEventListener("keydown", onEscape, true);
  }, [embedded, open, openMenu, organizationView, closeMenu, leaveOrganization]);

  useEffect(() => {
    if (!embedded || !open || !organizationView) return undefined;
    const isVisible = () => Boolean(panelRootRef.current && !panelRootRef.current.closest("[inert], [hidden]"));
    return registerOverlayBack(() => {
      if (!isVisible()) return false;
      leaveOrganization();
      return true;
    }, isVisible);
  }, [embedded, open, organizationView, leaveOrganization]);

  useEffect(() => {
    if (isMobile || !openMenu || !activeMenuSource) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target) || openMenu.trigger.contains(target)) return;
      closeMenu(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [openMenu, activeMenuSource, closeMenu]);

  useEffect(() => {
    if (!panelMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelMenuRef.current?.contains(target) || panelMenuTrigger.current?.contains(target)) return;
      closePanelMenu();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) {
        event.stopPropagation();
        closePanelMenu();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [panelMenuOpen, closePanelMenu]);

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
      return;
    }
    if (event.key === "Tab") {
      if (!isMobile) closeMenu(false);
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []);
    if (!items.length) return;
    event.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const last = items.length - 1;
    const next = event.key === "Home" ? 0
      : event.key === "End" ? last
      : event.key === "ArrowDown" ? (current < 0 || current >= last ? 0 : current + 1)
      : (current <= 0 ? last : current - 1);
    items[next]?.focus();
  };

  const toggleSourceMenu = (id: string, trigger: HTMLElement, focusEdge: "first" | "last" = "first") => {
    if (openMenu?.id === id) {
      closeMenu(false);
      return;
    }
    setMenuPos(null);
    setOpenMenu({ id, trigger, focusEdge });
  };

  const panelTitle = organizationView?.kind === "groups" ? tr("source.manageGroups") : organizationView?.name ?? tr("nav.sources");
  const closeHeaderPanel = organizationView ? leaveOrganization : onClose;
  const closePanel = !isMobile && openMenu && activeMenuSource ? () => closeMenu(true) : closeHeaderPanel;
  const menuItems = openMenu && activeMenuSource && activeMenuEntry ? (
    <>
      <Button
        role="menuitem"
        disabled={sourceActionsBusy}
        className="src-menu-item"
        onClick={() => {
          const t = activeMenuSource;
          closeMenu(true);
          void activate(t.active ? null : t.id, t.active ? undefined : sourceDisplayName(t, organization));
        }}
      >
        <span className="src-menu-icon" aria-hidden="true">
          {activeMenuSource.active ? <IClose size={15} strokeWidth={1.85} /> : <ICheck size={15} strokeWidth={1.85} />}
        </span>
        <span className="src-menu-label">{activeMenuSource.active ? tr("common.disable") : tr("common.enable")}</span>
      </Button>
      <Button
        role="menuitem"
        className="src-menu-item"
        onClick={() => {
          const wasPinned = activeMenuEntry.pinned;
          const id = activeMenuSource.id;
          const err = commitOrganization(prev => updateOrganizationEntry(prev, id, { pinned: !wasPinned }));
          closeMenu(!(wasPinned && activeFilter === "pinned"));
          if (err) toast(err, "info");
          else if (wasPinned && activeFilter === "pinned") sourceFilterRef.current?.focus();
        }}
      >
        <span className="src-menu-icon" aria-hidden="true">
          <IPin size={15} strokeWidth={1.85} />
        </span>
        <span className="src-menu-label">{activeMenuEntry.pinned ? tr("source.unpin") : tr("source.pin")}</span>
      </Button>
      <Button
        role="menuitem"
        className="src-menu-item"
        onClick={() => {
          const wasArchived = activeMenuEntry.archived;
          const id = activeMenuSource.id;
          const err = commitOrganization(prev => updateOrganizationEntry(prev, id, { archived: !wasArchived }));
          closeMenu(!(wasArchived && activeFilter === "archived"));
          if (err) toast(err, "info");
          else {
            toast(wasArchived ? tr("source.unarchivedSource") : tr("source.archivedSource"), "ok");
            if (wasArchived && activeFilter === "archived") sourceFilterRef.current?.focus();
          }
        }}
      >
        <span className="src-menu-icon" aria-hidden="true">
          <IHistory size={15} strokeWidth={1.85} />
        </span>
        <span className="src-menu-label">{activeMenuEntry.archived ? tr("source.unarchive") : tr("source.archive")}</span>
      </Button>
      <Button
        role="menuitem"
        className="src-menu-item"
        onClick={() => {
          const trigger = openMenu.trigger;
          const { id, name } = activeMenuSource;
          closeMenu(false);
          showOrganizationView({ kind: "source", id, name }, trigger);
        }}
      >
        <span className="src-menu-icon" aria-hidden="true"><IEdit size={15} /></span>
        <span className="src-menu-label">{tr("source.editNoteAndGroup")}</span>
      </Button>
      <Button
        role="menuitem"
        disabled={sourceActionsBusy}
        className="src-menu-item"
        onClick={() => {
          const t = activeMenuSource;
          closeMenu(true);
          void testSource(t);
        }}
      >
        <span className="src-menu-icon" aria-hidden="true"><IScan size={15} /></span>
        <span className="src-menu-label">{tr("source.test")}</span>
      </Button>
      <Button
        role="menuitem"
        disabled={sourceActionsBusy}
        className="src-menu-item"
        onClick={() => {
          const trigger = openMenu.trigger;
          const src = activeMenuSource;
          const displayName = sourceDisplayName(src, organization);
          closeMenu(true);
          void shareSources([src.id], displayName, `share:${src.id}`, trigger);
        }}
      >
        <span className="src-menu-icon" aria-hidden="true"><ILink size={15} /></span>
        <span className="src-menu-label">
          {actionId === `share:${activeMenuSource.id}` ? tr("source.sharingLink") : tr("source.shareLink")}
        </span>
      </Button>
      {!isDemoOfflineSource(activeMenuSource) && (hasBrowsableSourceOrigin(activeMenuSource.origins) || activeMenuSource.active) && (
        <Button
          role="menuitem"
          disabled={sourceActionsBusy}
          className="src-menu-item"
          onClick={() => {
            const trigger = openMenu.trigger;
            const { id, name } = activeMenuSource;
            closeMenu(false);
            showOrganizationView({ kind: "siteAccess", id, name }, trigger);
          }}
        >
          <span className="src-menu-icon" aria-hidden="true"><IShield size={15} /></span>
          <span className="src-menu-label">{tr("source.siteAccess")}</span>
        </Button>
      )}
      {activeMenuSource.updateUrls.length > 0 && (
        <Button
          role="menuitem"
          disabled={sourceActionsBusy}
          className="src-menu-item"
          onClick={() => {
            const id = activeMenuSource.id;
            closeMenu(true);
            void checkUpdate(id);
          }}
        >
          <span className="src-menu-icon" aria-hidden="true"><IRefresh size={15} /></span>
          <span className="src-menu-label">{tr("common.checkForUpdates")}</span>
        </Button>
      )}
      {activeMenuSource.previousVersion && (
        <Button
          role="menuitem"
          disabled={sourceActionsBusy}
          className="src-menu-item"
          onClick={() => {
            const id = activeMenuSource.id;
            closeMenu(true);
            void rollback(id);
          }}
        >
          <span className="src-menu-icon" aria-hidden="true"><IHistory size={15} /></span>
          <span className="src-menu-label">{tr("source.rollback")}</span>
          <span className="src-menu-hint">v{activeMenuSource.previousVersion}</span>
        </Button>
      )}
      <div role="separator" className="src-menu-sep" />
      <Button
        role="menuitem"
        disabled={sourceActionsBusy}
        className="src-menu-item is-danger"
        onClick={() => {
          const src = activeMenuSource;
          closeMenu(false);
          setRemoveError("");
          setConfirmRemoveSource(src);
        }}
      >
        <span className="src-menu-icon" aria-hidden="true"><ITrash size={15} /></span>
        <span className="src-menu-label">{tr("common.remove")}</span>
      </Button>
    </>
  ) : null;
  const body = (
    <div
      ref={panelRootRef}
      data-sheet-body={embedded ? undefined : ""}
      className={embedded ? `src-panel-root flex flex-col min-h-0 ${dragSort.draggingId ? "is-source-dragging" : ""}` : `src-panel-root flex flex-col min-h-0 ${isMobile ? "max-h-full" : "max-h-[82dvh]"} ${dragSort.draggingId ? "is-source-dragging" : ""}`}
    >
      {!embedded ? (
        <div ref={organizationTitle} tabIndex={-1} className="shrink-0 outline-none">
          <DialogHeader
            leading={organizationView ? (
              <Button
                type="button"
                onClick={leaveOrganization}
                aria-label={tr("common.back")}
                className="ios-icon-button ios-dialog-header-close"
              >
                <IBack size={18} />
              </Button>
            ) : (
              <span className="ios-setting-icon" aria-hidden="true"><ILink size={16} /></span>
            )}
            title={panelTitle}
            onClose={onClose}
            className="src-panel-header"
          />
        </div>
      ) : organizationView ? (
        <div
          ref={organizationTitle}
          tabIndex={-1}
          className="shrink-0 flex items-center gap-2.5 px-5 py-3 border-b border-[var(--ios-edge)] outline-none"
        >
          <Button
            type="button"
            onClick={leaveOrganization}
            aria-label={tr("common.back")}
            className="ios-icon-button ios-dialog-header-close"
          >
            <IBack size={17} />
          </Button>
          <h3 className="text-[15px] font-bold text-on truncate">{panelTitle}</h3>
        </div>
      ) : null}

      {organizationView && (
        <div className={embedded ? "p-5" : "flex-1 min-h-0 scroll-y overflow-y-auto p-4"}>
          {organizationView.kind === "groups"
            ? <SourceGroupsPanel organization={organization} commit={commitOrganization} />
            : organizationView.kind === "batchGroups"
              ? <BatchGroupsPanel ids={selectedSources.map(source => source.id)} hidden={selectedHidden}
                  commit={commitOrganization} onCancel={leaveOrganization} onDone={() => {
                    toast(tr("source.groupsSaved", selectedSources.length), "ok");
                    leaveOrganization();
                    exitManaging();
                  }} />
            : organizationView.kind === "siteAccess"
              ? <SourceSiteAccessPanel key={organizationView.id} sourceId={organizationView.id} onStatusChange={() => { void loadCookieOverview(); }} />
            : organizationView.kind === "share"
              ? <div className="space-y-3">
                  <p className="text-[13px] text-mut">{tr("source.shareLinkExpiresHint")}</p>
                  <TextArea
                    readOnly
                    aria-label={tr("source.shareLinkLabel")}
                    value={organizationView.url}
                    rows={2}
                    onFocus={(e) => e.currentTarget.select()}
                    onClick={(e) => e.currentTarget.select()}
                    className="w-full p-2.5 rounded-(--r-sm) bg-s3 text-[12px] text-on font-mono break-all resize-none"
                  />
                  <div className="flex justify-end gap-3">
                    <Button type="button" variant="secondary" disabled={sourceActionsBusy} onClick={leaveOrganization} className={SOURCE_ACTION}>
                      {tr("common.back")}
                    </Button>
                    <Button type="button" variant="primary" disabled={sourceActionsBusy} onClick={() => void retryCopyShareLink(organizationView.url)} className={`${SOURCE_ACTION} px-5`}>
                      {actionId === "share:retry" ? tr("settings.copying") : tr("source.retryCopy")}
                    </Button>
                  </div>
                </div>
              : <SourceOrganizationFields key={organizationView.id} sourceId={organizationView.id}
                sourceName={organizationView.name}
                organization={organization} commit={commitOrganization} onDone={leaveOrganization} />}
        </div>
      )}
      {!embedded && !organizationView && (
        <div className="shrink-0 px-4 pt-1 pb-2">
          <div className="px-1 relative flex items-center justify-between gap-2">
            <div className="text-[12px] font-semibold text-dim">
              {tr("i18n.installed")}{installed.length > 0 ? ` (${installed.length})` : ""}
            </div>
            <div className="src-panel-tools">
              {installed.length >= 2 && (
                <Button variant="ghost" className="src-panel-tool" disabled={sourceActionsBusy}
                  aria-label={managing ? tr("common.done") : tr("common.batchManage")}
                  title={managing ? tr("common.done") : tr("common.batchManage")}
                  onClick={() => (managing ? exitManaging() : setManaging(true))}>
                  {managing ? <IClose size={16} /> : <IList size={16} />}
                </Button>
              )}
              {installed.length > 0 && (checks.batch?.phase === "running" || checks.batch?.phase === "stopping"
                ? <Button variant="ghost" className="src-panel-tool" disabled={checks.batch.phase === "stopping"}
                    aria-label={tr("source.stopChecks")} title={tr("source.stopChecks")} onClick={checks.stop}>
                    <IClose size={16} />
                  </Button>
                : <Button variant="ghost" className="src-panel-tool" disabled={sourceActionsBusy || !!subscription}
                    aria-label={tr("source.checkAllSources")} title={tr("source.checkAllSources")}
                    onClick={() => void checks.start(installed, installed, true)}>
                    <IScan size={16} />
                  </Button>)}
              {installed.length > 0 && (
                <SourceSelect ref={sourceFilterRef} label={tr("source.filterVideoSources")}
                  value={activeFilter} onChange={setSourceFilter}
                  iconOnly icon={<IFilter size={16} />} triggerClassName="src-panel-tool"
                  groups={filterChoiceGroups} />
              )}
              {installed.length > 0 && (
                <Button variant="ghost" className="src-panel-tool" aria-haspopup="menu" aria-expanded={panelMenuOpen}
                  aria-label={tr("common.more")} title={tr("common.more")}
                  ref={panelMenuTrigger}
                  onClick={(event) => { panelMenuTrigger.current = event.currentTarget; setPanelMenuOpen((v) => !v); }}>
                  <IMore size={16} />
                </Button>
              )}
            </div>
            {panelMenuOpen && (
              <div ref={panelMenuRef} role="menu" aria-label={tr("common.more")} className="src-menu src-panel-menu">
                <Button role="menuitem" className="src-menu-item"
                  onClick={() => { closePanelMenu(); setCookieManagerOpen(true); }}>
                  <span className="src-menu-icon" aria-hidden="true"><IShield size={15} /></span>
                  <span className="src-menu-label">{tr("source.cookieManagerButton")}</span>
                  {cookieBySource.size > 0 && <span className="src-menu-hint">{cookieBySource.size}</span>}
                </Button>
                <Button role="menuitem" className="src-menu-item"
                  onClick={() => { closePanelMenu(); showOrganizationView({ kind: "groups" }, panelMenuTrigger.current); }}>
                  <span className="src-menu-icon" aria-hidden="true"><ILayers size={15} /></span>
                  <span className="src-menu-label">{tr("source.manageGroups")}</span>
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
      <div
        ref={scrollBodyRef}
        hidden={!!organizationView}
        className={embedded ? "px-5 py-4 space-y-4" : "flex-1 min-h-0 scroll-y overflow-y-auto pt-0 px-4 pb-4 space-y-4"}
      >
        <div className={embedded ? "rounded-(--r-md) bg-s2 border border-[var(--ios-edge)] p-4 space-y-3" : "ios-surface rounded-(--r-md) bg-s2 p-3.5 space-y-2.5"}>
            {subscription ? (
              <>
                <SourceGroupPicker value={importSelection} onChange={setImportGroups} disabled={busy || sourceActionsBusy} />
                {error && <p role="alert" className="text-[12px] text-danger break-words">{error}</p>}
                <LiveSourceTransferProgress kind="import" active={busy} />
                <Suspense fallback={<div className="flex justify-center py-6"><Loader className="w-5 h-5" /></div>}>
                  <SubscriptionPicker
                    preview={subscription}
                    busy={busy}
                    onCancel={() => { setSubscription(null); setError(""); }}
                    onConfirm={confirmSubscription}
                  />
                </Suspense>
              </>
            ) : (
              <>
              <div className="src-import-row">
                <Button variant="secondary" disabled={sourceActionsBusy} onClick={() => fileRef.current?.click()} className="src-import-file">
                  <IFileText size={18} />
                  <span>{tr("source.file")}</span>
                </Button>
                <Button variant="primary" disabled={busy || sourceActionsBusy} onClick={() => void pasteAndImport()} className="src-import-submit">
                  {busy ? (
                    <span className="inline-flex items-center justify-center gap-2">
                      <SourceTransferSpinner size="sm" tone="on-primary" />
                      <span>{tr("common.importing")}</span>
                    </span>
                  ) : tr("source.pasteAndImport")}
                </Button>
                <input ref={fileRef} type="file" accept=".json,.hgsrc,.txt" className="hidden" onChange={(e) => void onFilePick(e.target.files?.[0])} />
              </div>
              {error && <p role="alert" className="text-[12px] text-danger break-words">{error}</p>}
              <LiveSourceTransferProgress kind="import" active={busy} />
            </>
          )}
        </div>

        <div className="space-y-2.5">
          {embedded && !organizationView && (
            <div className="px-1 relative flex items-center justify-between gap-2">
              <div className="text-[12px] font-semibold text-dim">
                {tr("i18n.installed")}{installed.length > 0 ? ` (${installed.length})` : ""}
              </div>
              <div className="src-panel-tools">
                {installed.length >= 2 && (
                  <Button variant="ghost" className="src-panel-tool" disabled={sourceActionsBusy}
                    aria-label={managing ? tr("common.done") : tr("common.batchManage")}
                    title={managing ? tr("common.done") : tr("common.batchManage")}
                    onClick={() => (managing ? exitManaging() : setManaging(true))}>
                    {managing ? <IClose size={16} /> : <IList size={16} />}
                  </Button>
                )}
                {installed.length > 0 && (checks.batch?.phase === "running" || checks.batch?.phase === "stopping"
                  ? <Button variant="ghost" className="src-panel-tool" disabled={checks.batch.phase === "stopping"}
                      aria-label={tr("source.stopChecks")} title={tr("source.stopChecks")} onClick={checks.stop}>
                      <IClose size={16} />
                    </Button>
                  : <Button variant="ghost" className="src-panel-tool" disabled={sourceActionsBusy || !!subscription}
                      aria-label={tr("source.checkAllSources")} title={tr("source.checkAllSources")}
                      onClick={() => void checks.start(installed, installed, true)}>
                      <IScan size={16} />
                    </Button>)}
                {installed.length > 0 && (
                  <SourceSelect ref={sourceFilterRef} label={tr("source.filterVideoSources")}
                    value={activeFilter} onChange={setSourceFilter}
                    iconOnly icon={<IFilter size={16} />} triggerClassName="src-panel-tool"
                    groups={filterChoiceGroups} />
                )}
                {installed.length > 0 && (
                  <Button variant="ghost" className="src-panel-tool" aria-haspopup="menu" aria-expanded={panelMenuOpen}
                    aria-label={tr("common.more")} title={tr("common.more")}
                    ref={panelMenuTrigger}
                    onClick={(event) => { panelMenuTrigger.current = event.currentTarget; setPanelMenuOpen((v) => !v); }}>
                    <IMore size={16} />
                  </Button>
                )}
              </div>
              {panelMenuOpen && (
                <div ref={panelMenuRef} role="menu" aria-label={tr("common.more")} className="src-menu src-panel-menu">
                  <Button role="menuitem" className="src-menu-item"
                    onClick={() => { closePanelMenu(); setCookieManagerOpen(true); }}>
                    <span className="src-menu-icon" aria-hidden="true"><IShield size={15} /></span>
                    <span className="src-menu-label">{tr("source.cookieManagerButton")}</span>
                    {cookieBySource.size > 0 && <span className="src-menu-hint">{cookieBySource.size}</span>}
                  </Button>
                  <Button role="menuitem" className="src-menu-item"
                    onClick={() => { closePanelMenu(); showOrganizationView({ kind: "groups" }, panelMenuTrigger.current); }}>
                    <span className="src-menu-icon" aria-hidden="true"><ILayers size={15} /></span>
                    <span className="src-menu-label">{tr("source.manageGroups")}</span>
                  </Button>
                </div>
              )}
            </div>
          )}
          {checks.batch && <p role="status" className="px-1 text-[13px] text-mut">
            {(checks.batch.phase === "stopped" || checks.batch.phase === "stopping") &&
              <span>{checks.batch.phase === "stopped" ? tr("source.checksStopped") : tr("source.stoppingChecks")}{" · "}</span>}
            {tr("source.checkedPassedNotPassed", checks.batch.done, checks.batch.total,
              checks.batch.passed, checks.batch.done - checks.batch.passed)}
          </p>}
          {checks.storageError && <p role="alert" className="px-1 text-[13px] text-danger">
            {tr("source.recentCheckResultsAreKeptFor")}
          </p>}
          {((state?.sources.length ?? 0) > 0 || !!sourceQuery) && (
            <LocalSearchInput
              value={sourceQuery}
              onChange={setSourceQuery}
              placeholder={tr("source.searchInstalledSources")}
              ariaLabel={tr("source.searchInstalledSources")}
              clearLabel={tr("common.clearSearch")}
            />
          )}
          {activeFilter === "multi" && <SourceGroupPicker inline allowCreate={false} value={{ ids: validFilterIds, name: "" }}
            onChange={setFilterGroups} />}
          {organizationError && <p role="alert" className="text-[13px] text-danger">{organizationError}</p>}
          {managing && confirmBatch && selectedSources.length > 0 && (
            <div role="alertdialog" aria-label={tr("account.batchRemove")} className="rounded-(--r-md) bg-danger/10 ring-1 ring-danger/40 p-3 space-y-2">
              <p className="text-[12.5px] font-medium text-on">{tr("source.removeSelectedVideoSources", selectedSources.length)}</p>
              {selectedActive && <p className="text-[11.5px] text-danger">{tr("source.includesTheSourceCurrentlyInUse")}</p>}
              {selectedHidden > 0 && <p className="text-[11.5px] text-mut">{tr("source.ofThemAreHiddenByThe", selectedHidden)}</p>}
              <div className="flex items-center gap-3 pt-0.5">
                <Button
                  variant="secondary"
                  autoFocus
                  disabled={sourceActionsBusy}
                  onClick={() => setConfirmBatch(false)}
                  className={`flex-1 ${SOURCE_ACTION}`}
                >
                  {tr("common.cancel")}
                </Button>
                <Button
                  variant="danger"
                  disabled={sourceActionsBusy}
                  aria-busy={actionId === "rm:batch"}
                  onClick={() => void removeSelected()}
                  className={`flex-1 px-5 ${SOURCE_ACTION}`}
                >
                  {actionId === "rm:batch" ? tr("account.removing") : tr("common.remove2")}
                </Button>
              </div>
            </div>
          )}
          {managing && !confirmBatch && (state?.sources.length ?? 0) > 0 && (
            <div className={`src-batch-bar rounded-(--r-md) bg-s2/80 border border-[var(--ios-edge)] p-2.5 space-y-2 ${isMobile ? "is-mobile" : ""}`}>
              <div className={`src-batch-select-row ${isMobile ? "is-mobile" : ""}`}>
                <Button
                  disabled={sourceActionsBusy}
                  onClick={() => setSelectedIds((prev) => {
                    const next = new Set(prev);
                    visibleSources.forEach((s) => next.add(s.id));
                    return next;
                  })}
                  variant="secondary" className={`${SOURCE_ACTION} src-batch-btn`}
                >
                  {tr("common.selectAll")}
                </Button>
                <Button
                  disabled={sourceActionsBusy}
                  onClick={() => setSelectedIds(new Set(visibleSources.filter((s) => !s.active).map((s) => s.id)))}
                  variant="secondary" className={`${SOURCE_ACTION} src-batch-btn`}
                >
                  {tr("source.inactive")}
                </Button>
                <Button
                  disabled={sourceActionsBusy || visibleFailedIds.length === 0}
                  onClick={() => setSelectedIds(new Set(visibleFailedIds))}
                  variant="secondary" className={`${SOURCE_ACTION} src-batch-btn`}
                >
                  {tr("source.failedOnly")}
                </Button>
                <Button
                  disabled={sourceActionsBusy}
                  onClick={() => setSelectedIds(new Set())}
                  variant="secondary" className={`${SOURCE_ACTION} src-batch-btn`}
                >
                  {tr("common.clear")}
                </Button>
              </div>
              <Button variant="secondary" className={SOURCE_ACTION + " w-full"} disabled={sourceActionsBusy || !selectedSources.length}
                onClick={event => showOrganizationView({ kind: "batchGroups", name: tr("source.groupsBatch", selectedSources.length) }, event.currentTarget)}>
                {tr("source.groupsBatch", selectedSources.length)}
              </Button>
              <div className={`src-batch-commit-row ${isMobile ? "is-mobile" : ""}`}>
                <Button
                  variant="primary"
                  disabled={sourceActionsBusy || selectedSources.length === 0}
                  aria-busy={actionId === "share:batch"}
                  onClick={(event) => void shareSources(
                    selectedSources.map((s) => s.id),
                    selectedSources.length === 1 ? selectedSources[0].name : tr("source.shareSelected", selectedSources.length),
                    "share:batch",
                    event.currentTarget,
                    true,
                  )}
                  className={`${SOURCE_ACTION} src-batch-btn px-3`}
                >
                  {actionId === "share:batch" ? (
                    <span className="inline-flex items-center justify-center gap-1.5">
                      <SourceTransferSpinner size="sm" tone="on-primary" />
                      <span>{tr("source.sharingLink")}</span>
                    </span>
                  ) : tr("source.shareSelected", selectedSources.length)}
                </Button>
                <Button
                  variant="danger"
                  disabled={sourceActionsBusy || selectedSources.length === 0}
                  onClick={() => setConfirmBatch(true)}
                  className={`${SOURCE_ACTION} src-batch-btn px-3`}
                >
                  {tr("source.removeSelected", selectedSources.length)}
                </Button>
              </div>
            </div>
          )}
          <LiveSourceTransferProgress kind="export" active={actionId === "share:batch"} />

          {(() => {
            const lineHostText = lineError || (lineBase ? hostOf(lineBase) : lineLoaded ? tr("common.notSet") : tr("network.loading"));
            const activeCardHasLines = Boolean(
              onOpenLines
              && !managing
              && renderedSources.some((s) => s.active && s.capabilities?.lines),
            );
            if (!onOpenLines || activeCardHasLines) return null;
            return (
              <Surface className="src-active-lines-card">
                <Button
                  type="button"
                  onClick={onOpenLines}
                  className="src-card-line-btn pressable"
                >
                  <span className="src-card-line-icon" aria-hidden="true"><IBoltF size={14} /></span>
                  <span className="src-card-line-main">
                    <span className="src-card-line-label">{tr("settings.playbackLine")}</span>
                    <span className="src-card-line-host">{lineHostText}</span>
                  </span>
                  <IChevR size={14} className="text-mut shrink-0" />
                </Button>
                {onToggleAutoLine && (
                  <div className="src-card-auto-line">
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium text-on">{tr("settings.autoLineSelection")}</div>
                      <div className="text-[11.5px] text-mut">{tr("settings.probeAlternativeLinesWhenDefaultIs")}</div>
                    </div>
                    <Toggle desktop label={tr("settings.autoLineSelection")} on={autoLineOn} onChange={onToggleAutoLine} />
                  </div>
                )}
              </Surface>
            );
          })()}

          {!state?.sources.length ? (
            <Surface className="rounded-(--r-md) bg-s2 p-4 text-center space-y-2.5">
              <div className="text-[12px] text-mut">{tr("common.noSourcesYet")}</div>
              <Button variant="secondary" disabled={busy} onClick={() => void tryDemoOffline()} className={`${SOURCE_ACTION} max-w-full`}>
                {tr("source.tryOfflineDemoSource")}
              </Button>
            </Surface>
          ) : !visibleSources.length ? (
            <Surface className="rounded-(--r-md) bg-s2 p-4 text-center text-[12px] text-mut">
              {tr("settings.noMatchingSourcesFound")}
            </Surface>
          ) : (
            <div
              ref={dragSort.containerRef}
              className={`relative ${managing ? "space-y-2.5" : ""}`}
              style={managing ? undefined : { height: slotLayout.totalHeight }}
            >
              {renderedSources.map((src) => {
            const checked = selectedIds.has(src.id);
            const entry = organizationEntry(organization, src.id);
            const displayName = sourceDisplayName(src, organization);
            const groupNames = organization.groups.filter(group => groupIdsOf(entry).includes(group.id));
            const channelCount = src.catalog?.channels?.length ?? 0;
            const menuOpen = activeMenuSource?.id === src.id;
            const sharing = actionId === `share:${src.id}`;
            const checkFailed = isSourceCheckFailed(checks.resultFor(src));
            if (managing) {
              return (
                <SourceBatchRow
                  key={src.id}
                  src={src}
                  displayName={displayName}
                  checked={checked}
                  disabled={sourceActionsBusy}
                  onToggle={toggleSelect}
                />
              );
            }
            const slot = slotLayout.slots[src.id];
            const draggingThis = dragSort.draggingId === src.id;
            return (
              <div
                key={src.id}
                ref={measureSourceSlot(src.id)}
                className={`src-card-slot${draggingThis ? " is-dragging-slot" : ""}`}
                style={{ transform: `translateY(${slot?.top ?? 0}px)` }}
              >
                <SourceCard
                  src={src}
                  entry={entry}
                  displayName={displayName}
                  groupNames={groupNames}
                  channelCount={channelCount}
                  menuOpen={menuOpen}
                  sharing={sharing}
                  checkFailed={checkFailed}
                  lineError={lineError}
                  lineBase={lineBase}
                  lineLoaded={lineLoaded}
                  autoLineOn={autoLineOn}
                  sourceActionsBusy={sourceActionsBusy}
                  onToggleActive={(on) => {
                    if (on) void activate(src.id, sourceDisplayName(src, organization));
                    else void activate(null);
                  }}
                  onOpenMenu={(id, el, edge) => toggleSourceMenu(id, el, edge)}
                  onOpenLines={onOpenLines}
                  onToggleAutoLine={onToggleAutoLine}
                  dragHandlers={dragSort.bindCard(src.id)}
                  isDragging={dragSort.draggingId === src.id}
                  consumeSuppressClick={dragSort.consumeSuppressClick}
                />
              </div>
            );
              })}
            </div>
          )}
        </div>
          {hasMoreSources && (
            <div ref={loadMoreRef} className="flex justify-center pt-1">
              <Button
                variant="secondary"
                className={SOURCE_ACTION}
                onClick={() => setVisibleLimit((prev) => prev + RENDER_BATCH_SIZE)}
              >
                {tr("common.loadMore")}
              </Button>
            </div>
          )}
      </div>
      {!isMobile && openMenu && activeMenuSource && activeMenuEntry && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          tabIndex={-1}
          aria-label={tr("source.moreActions")}
          className={`src-menu ${menuPos?.above ? "is-above" : ""}`}
          style={menuPos
            ? { top: menuPos.top, right: menuPos.right, width: menuPos.width, maxHeight: menuPos.maxHeight }
            : { top: 0, right: 10, opacity: 0 }}
          onKeyDown={onMenuKeyDown}
        >
          {menuItems}
        </div>
      )}
    </div>
  );

  const removeConfirmDialog = (
    <ConfirmDialog
      open={open && !scanOpen && confirmRemoveSource !== null}
      onClose={() => { if (!actionId) { setConfirmRemoveSource(null); setRemoveError(""); } }}
      title={tr("source.removeSourceTitle")}
      body={
        confirmRemoveSource ? (
          <>
            <p className="break-words">
              {tr("source.removeSourceConfirm", sourceDisplayName(confirmRemoveSource, organization))}
            </p>
            {confirmRemoveSource.active && (
              <p className="mt-3 rounded-(--r-sm) bg-danger/10 ring-1 ring-danger/35 px-3 py-2 text-[13px] text-danger leading-relaxed">
                {tr("source.removeActiveSourceWarning")}
              </p>
            )}
          </>
        ) : ""
      }
      confirmLabel={actionId === `rm:${confirmRemoveSource?.id}` ? tr("account.removing") : tr("common.remove2")}
      danger
      busy={Boolean(confirmRemoveSource && actionId === `rm:${confirmRemoveSource.id}`)}
      error={removeError || null}
      onConfirm={async () => {
        if (!confirmRemoveSource) return;
        const ok = await remove(confirmRemoveSource.id);
        if (ok) {
          setConfirmRemoveSource(null);
          setRemoveError("");
        }
      }}
    />
  );

  const lanDialog = open && lanOpen ? (
    <Suspense fallback={null}>
      <LanInterconnect
        open={open && lanOpen}
        initialTarget={lanTarget}
        onClose={() => { setLanOpen(false); setLanTarget(null); void load(); }}
        onSourcesChanged={() => { void load(); }}
      />
    </Suspense>
  ) : null;

  const cookieManagerDialog = open && cookieManagerOpen ? (
    <Suspense fallback={null}>
      <SiteCookieManagerModal
        open={open && cookieManagerOpen}
        onClose={() => { setCookieManagerOpen(false); void loadCookieOverview(); }}
        onManageSource={(id, name) => {
          setCookieManagerOpen(false);
          showOrganizationView({ kind: "siteAccess", id, name }, null);
        }}
        onChanged={() => { void loadCookieOverview(); }}
      />
    </Suspense>
  ) : null;

  const mobileActionSheet = isMobile ? (
    <Sheet
      open={open && !scanOpen && !lanOpen && !cookieManagerOpen && !!(openMenu && activeMenuSource && activeMenuEntry)}
      onClose={() => closeMenu(true)}
      label={activeMenuSource ? `${sourceDisplayName(activeMenuSource, organization)} · ${tr("source.moreActions")}` : tr("source.moreActions")}
    >
      {activeMenuSource && activeMenuEntry && (
        <div data-sheet-body="" className="src-action-sheet flex flex-col min-h-0 max-h-full">
          <div className="src-action-sheet-head shrink-0 flex items-center justify-between gap-3 px-4 pt-2 pb-3 border-b border-s3">
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-bold text-on truncate">{sourceDisplayName(activeMenuSource, organization)}</div>
              <div className="text-[12px] text-mut font-mono truncate">
                {activeMenuEntry.alias && activeMenuEntry.alias !== activeMenuSource.name
                  ? `${activeMenuSource.name} · v${activeMenuSource.version}`
                  : `v${activeMenuSource.version}`}
              </div>
            </div>
            <Button onClick={() => closeMenu(true)} aria-label={tr("common.close")} className="ios-icon-button">
              <IClose size={18} />
            </Button>
          </div>
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label={tr("source.moreActions")}
            className="src-action-sheet-list flex-1 min-h-0 overflow-y-auto p-2.5"
            onKeyDown={onMenuKeyDown}
          >
            {menuItems}
          </div>
        </div>
      )}
    </Sheet>
  ) : null;

  const mobileScanModal = isMobile && (scanOpen || scanRendered) ? (
    <Suspense fallback={null}>
      <TvQrSyncModal
        open={open && scanOpen}
        initialView="scan"
        onClose={() => setScanOpen(false)}
        onLanTarget={(raw) => {
          setScanOpen(false);
          setLanTarget(raw);
          setLanOpen(true);
        }}
        onSuccess={(importedIds) => {
          if (importedIds?.length) assignImportedToGroup(importedIds, importSelection);
          void load();
        }}
        onSubscription={(p) => { setError(""); setSubscription(p); }}
      />
    </Suspense>
  ) : null;

  if (embedded) {
    return (
      <>
        {body}
        {mobileActionSheet}
        {removeConfirmDialog}
        {lanDialog}
        {cookieManagerDialog}
        {mobileScanModal}
      </>
    );
  }

  return (
    <>
      {isMobile
        ? <Sheet open={open && !scanOpen && !lanOpen && !cookieManagerOpen} onClose={closePanel} label={panelTitle} avoidNativeKeyboard className="hghubx-src-sheet">{body}</Sheet>
        : <Modal open={open && !scanOpen && !lanOpen && !cookieManagerOpen} onClose={closePanel} label={panelTitle} width={720}>{body}</Modal>}
      {mobileActionSheet}
      {removeConfirmDialog}
      {lanDialog}
      {cookieManagerDialog}
      {mobileScanModal}
    </>
  );
}
