import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ChevronDown,
  Command,
  Pin,
  Printer,
  Redo2,
  Save,
  Share2,
  Undo2,
} from "lucide-react";
import { Button } from "../components/ui/button";
import { Separator } from "../components/ui/separator";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../components/ui/tooltip";
import { useMessages } from "../i18n";
import { cn } from "../lib/utils";
import { downloadJson } from "../io/json";
import { downloadPdf, printDocumentPdf } from "../io/pdf";
import { shareOrDownloadSvg } from "../io/shareDrawing";
import { useCadStore } from "../store/cadStore";
import {
  TOOL_CATALOG,
  TOOL_GROUPS,
  type SubToolId,
  type ToolDef,
  type ToolGroupId,
} from "../tools/catalog";
import type { ToolId } from "../domain/types";
import { ToolbarSlot, runEnter3d } from "../core";

const FLYOUT_CLOSE_MS = 160;
/** Keep hover-expanded groups open after pointer leaves (reach tools / survive layout shift). */
const GROUP_CLOSE_MS = 2500;
const PINNED_GROUPS_KEY = "cad.pinnedToolGroups";

function loadPinnedGroups(): Set<ToolGroupId> {
  try {
    const raw = localStorage.getItem(PINNED_GROUPS_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return new Set();
    const known = new Set(TOOL_GROUPS.map((g) => g.id));
    return new Set(
      arr.filter((id): id is ToolGroupId => typeof id === "string" && known.has(id as ToolGroupId)),
    );
  } catch {
    return new Set();
  }
}

function savePinnedGroups(ids: Set<ToolGroupId>) {
  try {
    localStorage.setItem(PINNED_GROUPS_KEY, JSON.stringify([...ids]));
  } catch {
    /* ignore quota / private mode */
  }
}

export function Toolbar() {
  const activeTool = useCadStore((s) => s.activeTool);
  const activeSubTool = useCadStore((s) => s.activeSubTool);
  const setTool = useCadStore((s) => s.setTool);
  const setSubTool = useCadStore((s) => s.setSubTool);
  const undo = useCadStore((s) => s.undo);
  const redo = useCadStore((s) => s.redo);
  const setPaletteOpen = useCadStore((s) => s.setPaletteOpen);
  const doc = useCadStore((s) => s.doc);
  const mode = useCadStore((s) => s.mode);
  const setMode = useCadStore((s) => s.setMode);
  const simulation = useCadStore((s) => s.simulation);
  const msg = useMessages();

  const onSave = () => downloadJson(doc);
  const onShare = async () => {
    await shareOrDownloadSvg(doc);
  };
  const onPrint = () => {
    void printDocumentPdf(doc).catch(() => {
      void downloadPdf(doc).catch(() => {
        /* ignore */
      });
    });
  };

  const [flyoutTool, setFlyoutTool] = useState<ToolId | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Hover-expanded group (auto-collapses on leave). */
  const [hoverGroup, setHoverGroup] = useState<ToolGroupId | null>(null);
  /** Click-pinned groups stay expanded across tool changes (persisted). */
  const [pinnedGroups, setPinnedGroups] = useState<Set<ToolGroupId>>(
    loadPinnedGroups,
  );
  const groupCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const openFlyout = (id: ToolId) => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
    setFlyoutTool(id);
  };

  const scheduleCloseFlyout = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => {
      setFlyoutTool(null);
      closeTimer.current = null;
    }, FLYOUT_CLOSE_MS);
  };

  const clearGroupCloseTimer = () => {
    if (groupCloseTimer.current) {
      clearTimeout(groupCloseTimer.current);
      groupCloseTimer.current = null;
    }
  };

  const keepGroupOpen = (id: ToolGroupId) => {
    clearGroupCloseTimer();
    setHoverGroup(id);
  };

  const pinGroup = (id: ToolGroupId) => {
    clearGroupCloseTimer();
    setPinnedGroups((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      savePinnedGroups(next);
      return next;
    });
    setHoverGroup(id);
  };

  const unpinGroup = (id: ToolGroupId) => {
    clearGroupCloseTimer();
    setPinnedGroups((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      savePinnedGroups(next);
      return next;
    });
    setHoverGroup((cur) => (cur === id ? null : cur));
  };

  const togglePinGroup = (id: ToolGroupId) => {
    if (pinnedGroups.has(id)) unpinGroup(id);
    else pinGroup(id);
  };

  const scheduleCloseGroup = (id: ToolGroupId) => {
    if (pinnedGroups.has(id)) return;
    clearGroupCloseTimer();
    groupCloseTimer.current = setTimeout(() => {
      setHoverGroup((cur) => (cur === id ? null : cur));
      groupCloseTimer.current = null;
    }, GROUP_CLOSE_MS);
  };

  useEffect(() => {
    return () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
      if (groupCloseTimer.current) clearTimeout(groupCloseTimer.current);
    };
  }, []);

  return (
    <div className="toolbar">
      <div className="tool-group" role="group" aria-label={msg.ui.file}>
        <IconOnly label={msg.ui.save} onClick={onSave} icon={<Save size={16} />} />
        <IconOnly
          label={msg.ui.share}
          onClick={() => void onShare()}
          icon={<Share2 size={16} />}
        />
        <IconOnly
          label={msg.ui.print}
          onClick={onPrint}
          icon={<Printer size={16} />}
        />
      </div>
      <Separator className="mx-1" />
      {TOOL_GROUPS.map((g, gi) => (
        <div key={g.id} className="tool-group-wrap">
          {gi > 0 && <Separator className="mx-1" />}
          <CollapsibleToolGroup
            group={g}
            groupLabel={msg.groups[g.id] ?? g.label}
            activeTool={activeTool}
            activeSubTool={activeSubTool}
            flyoutTool={flyoutTool}
            menuOpen={hoverGroup === g.id || pinnedGroups.has(g.id)}
            pinned={pinnedGroups.has(g.id)}
            inactive={
              (g.id === "solid" && mode === "2d") ||
              (g.id === "draw" && mode === "3d")
            }
            onWake={() => {
              if (g.id === "solid") setMode("3d");
              if (g.id === "draw") setMode("2d");
              pinGroup(g.id);
            }}
            onKeepMenu={() => keepGroupOpen(g.id)}
            onTogglePin={() => togglePinGroup(g.id)}
            onCloseMenu={() => scheduleCloseGroup(g.id)}
            onOpenFlyout={openFlyout}
            onCloseFlyout={scheduleCloseFlyout}
            onKeepFlyout={openFlyout}
            onActivate={(id) => {
              setTool(id);
            }}
            onPickSubtool={(toolId, subId) => {
              setTool(toolId);
              setSubTool(subId);
              setFlyoutTool(null);
            }}
          />
        </div>
      ))}

      <Separator className="mx-1" />
      <ToolbarSlot placement="afterTools" />
      <Separator className="mx-1" />
      <div className="tool-group">
        <IconOnly label={msg.ui.undo} onClick={undo} icon={<Undo2 size={16} />} />
        <IconOnly label={msg.ui.redo} onClick={redo} icon={<Redo2 size={16} />} />
        <IconOnly
          label={msg.ui.commandPalette}
          onClick={() => setPaletteOpen(true)}
          icon={<Command size={16} />}
        />
        <ToolbarSlot placement="actions" />
      </div>

      <div className="mode-switch" role="group" aria-label={msg.ui.viewportMode}>
        <button
          type="button"
          className={mode === "2d" ? "active" : ""}
          aria-pressed={mode === "2d"}
          onClick={() => setMode("2d")}
        >
          2D
        </button>
        <button
          type="button"
          className={mode === "3d" && !simulation.open ? "active" : ""}
          aria-pressed={mode === "3d" && !simulation.open}
          onClick={() => {
            runEnter3d();
            setMode("3d");
          }}
          title={msg.ui.viewport3d}
        >
          3D
        </button>
        <ToolbarSlot placement="modeSwitch" />
      </div>
    </div>
  );
}

function CollapsibleToolGroup({
  group,
  groupLabel,
  activeTool,
  activeSubTool,
  flyoutTool,
  menuOpen,
  pinned,
  inactive,
  onWake,
  onKeepMenu,
  onTogglePin,
  onCloseMenu,
  onOpenFlyout,
  onCloseFlyout,
  onKeepFlyout,
  onActivate,
  onPickSubtool,
}: {
  group: { id: ToolGroupId; label: string };
  groupLabel: string;
  activeTool: ToolId;
  activeSubTool: string | null;
  flyoutTool: ToolId | null;
  menuOpen: boolean;
  pinned: boolean;
  /** Dimmed / non-hoverable — e.g. 3D tools while viewport is 2D. */
  inactive: boolean;
  /** Click while inactive (switch viewport mode + open group). */
  onWake: () => void;
  onKeepMenu: () => void;
  onTogglePin: () => void;
  onCloseMenu: () => void;
  onOpenFlyout: (id: ToolId) => void;
  onCloseFlyout: () => void;
  onKeepFlyout: (id: ToolId) => void;
  onActivate: (id: ToolId) => void;
  onPickSubtool: (toolId: ToolId, subId: SubToolId) => void;
}) {
  const tools = toolsInGroup(group.id);
  const hasActive = !inactive && tools.some((t) => t.id === activeTool);
  const flyoutInGroup =
    !inactive &&
    flyoutTool != null &&
    tools.some((t) => t.id === flyoutTool);
  /** Active tool, click-pin, hover, or subtool flyout keeps the group expanded. */
  const expanded = !inactive && (hasActive || menuOpen || flyoutInGroup || pinned);

  const toolButtons = tools.map((t) => (
    <ToolButton
      key={t.id}
      def={t}
      active={activeTool === t.id}
      activeSubTool={activeSubTool}
      flyoutOpen={flyoutTool === t.id}
      onOpenFlyout={() => {
        onKeepMenu();
        onOpenFlyout(t.id);
      }}
      onCloseFlyout={() => {
        onCloseFlyout();
        // Leaving a tool/flyout: grace period before collapsing the group.
        if (!hasActive && !pinned) onCloseMenu();
      }}
      onKeepFlyout={() => {
        onKeepMenu();
        onKeepFlyout(t.id);
      }}
      onActivate={() => onActivate(t.id)}
      onPickSubtool={(subId) => onPickSubtool(t.id, subId)}
    />
  ));

  return (
    <div
      className={cn(
        "tool-group",
        !expanded && "tool-group--collapsed",
        inactive && "tool-group--inactive",
        pinned && "tool-group--pinned",
      )}
      role="group"
      aria-label={groupLabel}
      aria-disabled={inactive || undefined}
      onMouseEnter={() => {
        if (!inactive) onKeepMenu();
      }}
      onMouseLeave={() => {
        // Delay collapse so the pointer can travel to a portaled subtool flyout.
        // Pinned groups stay open until the label is clicked again.
        if (!inactive && !hasActive && !pinned) onCloseMenu();
      }}
    >
      {expanded ? (
        <>
          <button
            type="button"
            className="tool-group-collapse-trigger"
            aria-expanded
            aria-pressed={pinned}
            title={
              pinned
                ? "Unpin — allow group to collapse"
                : "Pin — keep group expanded"
            }
            onClick={() => onTogglePin()}
          >
            <span className="tool-group-label">{groupLabel}</span>
            {pinned ? (
              <Pin size={11} aria-hidden className="tool-group-pin-icon" />
            ) : (
              <ChevronDown size={12} aria-hidden />
            )}
          </button>
          {toolButtons}
        </>
      ) : (
        <button
          type="button"
          className="tool-group-collapse-trigger"
          aria-expanded={false}
          aria-pressed={false}
          title={
            inactive
              ? group.id === "solid"
                ? "Switch to 3D to use solid tools"
                : "Switch to 2D to sketch"
              : "Expand and pin group"
          }
          onClick={() => {
            if (inactive) onWake();
            else onTogglePin();
          }}
        >
          <span className="tool-group-label">{groupLabel}</span>
          <ChevronDown size={12} aria-hidden />
        </button>
      )}
    </div>
  );
}

function ToolButton({
  def,
  active,
  activeSubTool,
  flyoutOpen,
  onOpenFlyout,
  onCloseFlyout,
  onKeepFlyout,
  onActivate,
  onPickSubtool,
}: {
  def: ToolDef;
  active: boolean;
  activeSubTool: string | null;
  flyoutOpen: boolean;
  onOpenFlyout: () => void;
  onCloseFlyout: () => void;
  onKeepFlyout: () => void;
  onActivate: () => void;
  onPickSubtool: (id: SubToolId) => void;
}) {
  const msg = useMessages();
  const toolMsg = msg.tools[def.id];
  const label = toolMsg?.label ?? def.label;
  const tooltip = toolMsg?.tooltip ?? def.tooltip;
  const hasSub = !!def.subtools && def.subtools.length > 0;
  const activeSub = hasSub
    ? def.subtools!.find((s) => s.id === activeSubTool) ??
      def.subtools!.find((s) => s.id === def.defaultSubtool) ??
      def.subtools![0]
    : null;
  const activeSubLabel = activeSub
    ? (msg.subtools[activeSub.id]?.label ?? activeSub.label)
    : null;
  const Icon = active && activeSub ? activeSub.icon : def.icon;
  const anchorRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  const placeFlyout = () => {
    const el = anchorRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ top: r.bottom + 4, left: r.left + r.width / 2 });
  };

  const button = (
    <Button
      type="button"
      variant="toolbar"
      size="toolbar"
      data-active={active}
      data-has-sub={hasSub || undefined}
      aria-label={
        active && activeSubLabel ? `${label}: ${activeSubLabel}` : label
      }
      aria-haspopup={hasSub ? "menu" : undefined}
      aria-expanded={hasSub ? flyoutOpen : undefined}
      onClick={onActivate}
    >
      <Icon size={16} />
      {hasSub && <span className="tool-sub-caret" aria-hidden />}
    </Button>
  );

  return (
    <div
      ref={anchorRef}
      className="tool-flyout-anchor"
      onMouseEnter={() => {
        if (!hasSub) return;
        placeFlyout();
        onOpenFlyout();
      }}
      onMouseLeave={() => {
        if (hasSub) onCloseFlyout();
      }}
    >
      {hasSub ? (
        button
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>{button}</TooltipTrigger>
          <TooltipContent>
            <strong>{label}</strong>
            <div className="opacity-80">{tooltip}</div>
          </TooltipContent>
        </Tooltip>
      )}

      {hasSub &&
        flyoutOpen &&
        def.subtools &&
        createPortal(
          <div
            className="tool-flyout"
            role="menu"
            aria-label={`${label} subtools`}
            style={{ top: pos.top, left: pos.left }}
            onMouseEnter={onKeepFlyout}
            onMouseLeave={onCloseFlyout}
          >
            <div className="tool-flyout-title">{label}</div>
            <div className="tool-flyout-row">
              {def.subtools.map((s) => {
                const SubIcon = s.icon;
                const subLabel = msg.subtools[s.id]?.label ?? s.label;
                const subTip = msg.subtools[s.id]?.tooltip ?? s.tooltip;
                return (
                  <Tooltip key={s.id}>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="toolbar"
                        size="toolbar"
                        role="menuitem"
                        data-active={active && activeSubTool === s.id}
                        aria-label={subLabel}
                        onClick={() => onPickSubtool(s.id)}
                      >
                        <SubIcon size={14} />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">
                      <strong>{subLabel}</strong>
                      <div className="opacity-80">{subTip}</div>
                    </TooltipContent>
                  </Tooltip>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

function IconOnly({
  label,
  onClick,
  icon,
}: {
  label: string;
  onClick: () => void;
  icon: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="toolbar"
          size="toolbar"
          onClick={onClick}
          aria-label={label}
        >
          {icon}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function toolsInGroup(group: ToolGroupId) {
  return TOOL_CATALOG.filter((t) => t.group === group);
}
