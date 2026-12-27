import { DecorTray } from "./FloorPlan/DecorTray";
import { library, decorKey, itemType } from "./FloorPlan/decorLibrary";
import { useLayoutUndo } from "./FloorPlan/useLayoutUndo";
import "./FloorPlan/studio.css";
import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import toast from "react-hot-toast";
import { useEventContext } from "../../../context/EventContext";
import { useAuth } from "../../../api/hooks/useAuth";
import { useTablesApi, useDeleteTable } from "../../../api/hooks/useTablesApi";
import { useGuestsApi, useAssignGuestToTable, useUnassignGuestFromTable } from "../../../api/hooks/useGuestsApi";
import { useGetFloorPlan, useSaveFloorPlan } from "../../../api/hooks/useFloorPlanApi";
import { useFloorPlanState } from "./useFloorPlanState";
import type { FloorItem } from "./useFloorPlanState";
import { FloorCanvas } from "./FloorPlan/FloorCanvas";
import { FloorGuestPanel } from "./FloorPlan/FloorGuestPanel";
import { Spinner } from "../../atoms/Spinner";
import { Button } from "../../atoms/Button";
import { TableFormModal } from "../../molecules/TableFormModal";
import { DeleteConfirmationModal } from "../../molecules/DeleteConfirmationModal";
import { NoEventsState } from "../../molecules/NoEventsState";
import { PageLoader } from "../../atoms/PageLoader";
import { isDemoActive, DemoGate } from "../../../demo";

let idCounter = 0;
function uid() {
  return `fp-${Date.now()}-${++idCounter}`;
}

type ToolMode =
  | "select"
  | "round"
  | "rect"
  | "square"
  | "deco"
  | "stage"
  | "danceFloor"
  | "wall"
  | "pillar"
  | "walkway";

export default function FloorPlanPage() {
  const { eventId, eventsLoading } = useEventContext();
  const { userRole } = useAuth();
  const plan = useGetFloorPlan(eventId ?? "");
  if (eventsLoading || plan.isLoading) return <PageLoader message="Loading..." />;
  if (!eventId)
    return (
      <NoEventsState
        title="No Event Selected"
        message="Select or create an event to start designing your floor plan."
      />
    );
  if (!plan.isSuccess) return <button onClick={() => plan.refetch()}>Could not load the floor plan. Try again</button>;
  return <FloorPlanEditor key={eventId + "-" + userRole} initialItems={plan.data} eventId={eventId} />;
}
function FloorPlanEditor({ initialItems, eventId }: { initialItems: FloorItem[]; eventId: string }) {
  const { userRole } = useAuth();
  const isReadOnly = userRole === 6;
  const { data: tables = [], isLoading: tablesLoading } = useTablesApi(eventId ?? "");
  const { data: guests = [], isLoading: guestsLoading } = useGuestsApi(eventId ?? "");
  const saveFloorPlan = useSaveFloorPlan(eventId ?? "");
  const assignGuest = useAssignGuestToTable(eventId ?? "");
  const unassignGuest = useUnassignGuestFromTable(eventId ?? "");
  const deleteTable = useDeleteTable(eventId ?? "");

  const {
    floorItems,
    setFloorItems,
    addItem,
    updateItem,
    removeItem,
    autoArrange,
    syncTables,
    changeTableShape,
    standardizeTables,
  } = useFloorPlanState(initialItems);

  const { undo, canUndo } = useLayoutUndo(eventId, floorItems, setFloorItems);
  const [zoom, setZoom] = useState(1);
  const [panX, setPanX] = useState(0);
  const [panY, setPanY] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [multiPickMode, setMultiPickMode] = useState(false);
  const groupDragSnapshots = useRef<Map<string, { x: number; y: number }>>(new Map());

  const selectedId = selectedIds.size > 0 ? [...selectedIds][0] : null;
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [toolMode, setToolMode] = useState<ToolMode>("select");
  const [showTableModal, setShowTableModal] = useState(false);
  const [editTableId, setEditTableId] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  useEffect(() => {
    if (!pick) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPick(null);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [pick]);
  const [overview, setOverview] = useState(false);
  const [showGuestPanel, setShowGuestPanel] = useState(false);
  const [draggedGuest, setDraggedGuest] = useState<{ id: string; pax: number } | null>(null);

  const [seatPopover, setSeatPopover] = useState<{
    tableId: string;
    seatIndex: number;
    anchorX: number;
    anchorY: number;
  } | null>(null);

  const [occupiedMenu, setOccupiedMenu] = useState<{
    tableId: string;
    guestId: string;
    guestName: string;
    guestPax: number;
    guestFlag?: string;
    anchorX: number;
    anchorY: number;
  } | null>(null);

  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const FLOOR_TIPS = [
    { icon: "⇧", text: "Shift+Click tables to select multiple, then drag any of them to move the group together" },
    { icon: "✦", text: "Pick a shape tool then click the canvas to place a new table instantly" },
    { icon: "↔", text: "Drag a guest card onto a table: green ring means it fits, red ring means full" },
    { icon: "⊡", text: "Double-click any table to edit its name, capacity, or view seated guests" },
    { icon: "◎", text: "Click a seat to assign a guest, or click an occupied seat to unassign (Undo available)" },
    { icon: "⊕", text: "Hover over a table to see its full guest list and seating progress" },
    { icon: "⌕", text: "Scroll to zoom in/out; drag the minimap in the bottom-right to navigate" },
  ];
  const [tipIndex, setTipIndex] = useState(0);
  const [tipsVisible, setTipsVisible] = useState(false);
  const [tipFading, setTipFading] = useState(false);

  const changeTip = useCallback((next: number) => {
    setTipFading(true);
    setTimeout(() => {
      setTipIndex(next);
      setTipFading(false);
    }, 200);
  }, []);

  useEffect(() => {
    if (!tipsVisible) return;
    const t = setInterval(() => {
      changeTip((tipIndex + 1) % FLOOR_TIPS.length);
    }, 10000);
    return () => clearInterval(t);
  }, [tipsVisible, tipIndex, changeTip, FLOOR_TIPS.length]);

  const [standardizeOpen, setStandardizeOpen] = useState(false);
  const [stdShape, setStdShape] = useState<"round" | "rect" | "square">("round");
  const [stdSizeMode, setStdSizeMode] = useState<"byCapacity" | "uniform">("byCapacity");
  const standardizeBtnRef = useRef<HTMLButtonElement | null>(null);
  const [standardizeAnchor, setStandardizeAnchor] = useState<{ top: number; left: number } | null>(null);

  const openStandardize = useCallback(() => {
    const r = standardizeBtnRef.current?.getBoundingClientRect();
    if (r) {
      setStandardizeAnchor({ top: r.bottom + 6, left: r.left });
    }
    setStandardizeOpen(true);
  }, []);

  const snapSize = 10;

  const pendingPlacement = React.useRef<{ x: number; y: number; shape: string } | null>(null);
  const pendingShape = React.useRef<string | null>(null);
  const pendingTablePos = React.useRef<{ x: number; y: number } | null>(null);

  // Add missing tables without moving existing ones.
  useEffect(() => {
    if (tables.length > 0) {
      const shape = pendingShape.current || "round";
      syncTables(
        tables.map((t) => ({ id: t.id, capacity: t.capacity || 8 })),
        shape,
        pendingTablePos.current,
      );
      pendingShape.current = null;
      pendingTablePos.current = null;
    }
  }, [tables, syncTables]);

  const handlePanChange = useCallback((x: number, y: number) => {
    setPanX(x);
    setPanY(y);
  }, []);

  const handleMoveItem = useCallback(
    (id: string, x: number, y: number) => {
      if (!floorItems.find((t) => t.id === id)?.meta?.pinned) updateItem(id, { x, y });
    },
    [updateItem, floorItems],
  );

  const handleResizeItem = useCallback(
    (id: string, w: number, h: number) => {
      updateItem(id, { width: w, height: h });
    },
    [updateItem],
  );

  const handleSelect = useCallback(
    (id: string | null, addToSelection?: boolean) => {
      if (id === null) {
        setSelectedIds(new Set());
        return;
      }
      if (addToSelection || multiPickMode) {
        setSelectedIds((prev) => {
          const next = new Set(prev);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          return next;
        });
      } else {
        setSelectedIds(new Set([id]));
      }
    },
    [multiPickMode],
  );

  const handleGroupDragStart = useCallback(() => {
    const snaps = new Map<string, { x: number; y: number }>();
    selectedIds.forEach((id) => {
      const item = floorItems.find((i) => i.id === id);
      if (item) snaps.set(id, { x: item.x, y: item.y });
    });
    groupDragSnapshots.current = snaps;
  }, [selectedIds, floorItems]);

  const handleGroupDragMove = useCallback(
    (dx: number, dy: number) => {
      groupDragSnapshots.current.forEach((snap, id) => {
        if (!floorItems.find((t) => t.id === id)?.meta?.pinned) updateItem(id, { x: snap.x + dx, y: snap.y + dy });
      });
    },
    [updateItem, floorItems],
  );

  const handleDeleteSelected = () => {
    if (selectedIds.size === 0) return;
    const ids = [...selectedIds];
    if (ids.length === 1) {
      const item = floorItems.find((i) => i.id === ids[0]);
      if (!item) return;
      if (item.type === "table") {
        setPendingDeleteId(ids[0]);
        return;
      }
      removeItem(ids[0]);
      setSelectedIds(new Set());
      toast.success("Element removed");
    } else {
      const nonTables = ids.filter((id) => floorItems.find((i) => i.id === id)?.type !== "table");
      const tableCount = ids.length - nonTables.length;
      nonTables.forEach((id) => removeItem(id));
      setSelectedIds(new Set());
      if (nonTables.length > 0) toast.success(`${nonTables.length} item${nonTables.length > 1 ? "s" : ""} removed`);
      if (tableCount > 0) toast.error(`${tableCount} table${tableCount > 1 ? "s" : ""} must be deleted individually`);
    }
  };

  const confirmDeleteTable = () => {
    if (!pendingDeleteId) return;
    const id = pendingDeleteId;
    deleteTable.mutate(id, {
      onSuccess: () => {
        removeItem(id);
        setSelectedIds(new Set());
        setPendingDeleteId(null);
        toast.success("Table deleted");
      },
      onError: () => {
        toast.error("Failed to delete table");
        setPendingDeleteId(null);
      },
    });
  };

  const handleDoubleClickTable = useCallback((id: string) => {
    setEditTableId(id);
    setShowTableModal(true);
  }, []);

  const handleShapeTool = useCallback(
    (shape: ToolMode) => {
      if (shape === "select") {
        setToolMode("select");
        return;
      }
      if (selectedId) {
        const item = floorItems.find((i) => i.id === selectedId);
        if (item?.type === "table") {
          changeTableShape(selectedId, shape);
          toast.success(`Table shape changed to ${shape}`);
          return;
        }
      }
      setToolMode(shape);
      toast(`Click on canvas to place ${shape} table`, { icon: "📍" });
    },
    [selectedId, floorItems, changeTableShape],
  );

  const handleSeatClick = (
    tableId: string,
    seatIndex: number,
    guestId: string | null,
    anchorX: number,
    anchorY: number,
  ) => {
    if (guestId) {
      const g = guests.find((x) => x.id === guestId);
      if (!g) return;
      setOccupiedMenu({
        tableId,
        guestId,
        guestName: g.name,
        guestPax: g.pax ?? 1,
        guestFlag: g.flag,
        anchorX,
        anchorY,
      });
    } else {
      setSeatPopover({ tableId, seatIndex, anchorX, anchorY });
    }
  };

  const lastMove = useRef(0);
  useEffect(
    () => () => {
      lastMove.current = -1;
      toast.dismiss("seat-move");
      toast.dismiss("seat-over");
    },
    [],
  );

  const unassignWithUndo = useCallback(
    (guestId: string, previousTableId: string, guestName: string) => {
      const move = ++lastMove.current;
      toast.dismiss("seat-move");
      unassignGuest.mutate(guestId, {
        onSuccess: () => {
          if (move !== lastMove.current) return;
          toast.dismiss("seat-over");
          toast(
            (t) => (
              <div className="flex items-center gap-3">
                <span className="text-sm">Unassigned {guestName}</span>
                <button
                  className="text-xs font-semibold text-primary hover:text-button underline"
                  onClick={() => {
                    toast.dismiss(t.id);
                    if (move !== lastMove.current) return;
                    lastMove.current++;
                    assignGuest.mutate(
                      { guestId, tableId: previousTableId },
                      {
                        onSuccess: () => toast.success("Undone"),
                        onError: () => toast.error("Could not undo"),
                      },
                    );
                  }}
                >
                  Undo
                </button>
              </div>
            ),
            {
              id: "seat-move",
              duration: 6000,
              style: { background: "#1f2937", color: "#fff" },
            },
          );
        },
        onError: () => toast.error("Failed to unassign guest"),
      });
    },
    [unassignGuest, assignGuest],
  );

  const handleDropGuest = useCallback(
    (tableId: string, guestId: string) => {
      if (isReadOnly) return;
      const guest = guests.find((g) => g.id === guestId);
      if (!guest) return;
      const dest = tables.find((t) => t.id === tableId);
      if (!dest) {
        setDraggedGuest(null);
        return;
      }
      // Over-capacity seating is allowed: the whole party moves, then we warn with the resulting count.
      const afterCount =
        guests.filter((p) => p.tableId === tableId && p.id !== guestId).reduce((a, b) => a + (b.pax || 1), 0) +
        (guest.pax || 1);
      const previousTableId = guest.tableId ?? null;
      if (previousTableId === tableId) {
        setDraggedGuest(null);
        return;
      }
      const move = ++lastMove.current;
      toast.dismiss("seat-move");
      assignGuest.mutate(
        { guestId, tableId },
        {
          onSuccess: () => {
            if (move !== lastMove.current) return;
            if (afterCount > dest.capacity) {
              toast(`\u26a0\ufe0f ${dest.name} is over capacity (${afterCount}/${dest.capacity}). Party seated anyway.`, {
                id: "seat-over",
                duration: 5000,
                style: { background: "#fef3c7", color: "#92400e" },
              });
            } else {
              toast.dismiss("seat-over");
            }
            toast(
              (t) => (
                <div className="flex items-center gap-3">
                  {guest.name} → {dest.name}
                  <button
                    className="underline font-semibold"
                    onClick={() => {
                      toast.dismiss(t.id);
                      if (move !== lastMove.current) return toast.error("The seating has changed");
                      lastMove.current++;
                      const opts = {
                        onSuccess: () => {
                          toast.success("Move undone");
                        },
                        onError: () => {
                          toast.error("Could not undo this move");
                        },
                      };
                      if (previousTableId) assignGuest.mutate({ guestId, tableId: previousTableId }, opts);
                      else unassignGuest.mutate(guestId, opts);
                    }}
                  >
                    Undo
                  </button>
                </div>
              ),
              { duration: 6000, id: "seat-move" },
            );
          },
          onError: () => toast.error("Failed to assign guest"),
        },
      );
      setDraggedGuest(null);
    },
    [assignGuest, unassignGuest, guests, tables, isReadOnly],
  );

  const rotateSelected = useCallback(() => {
    if (!selectedId) return;
    const item = floorItems.find((i) => i.id === selectedId);
    if (!item || item.type === "table") return;
    const next = ((item.rotation ?? 0) + 45) % 360;
    updateItem(selectedId, { rotation: next });
  }, [selectedId, floorItems, updateItem]);

  const handleCanvasClick = useCallback(
    (x: number, y: number) => {
      if (toolMode === "select") return;
      pendingPlacement.current = { x, y, shape: toolMode };
      setEditTableId(null);
      setShowTableModal(true);
    },
    [toolMode],
  );

  // Fires only on a successful create (not on cancel), so the click position is
  // captured for syncTables and a cancelled modal never leaves a stale position.
  const handleTableCreated = useCallback(() => {
    if (pendingPlacement.current) {
      pendingShape.current = pendingPlacement.current.shape;
      pendingTablePos.current = { x: pendingPlacement.current.x, y: pendingPlacement.current.y };
    }
  }, []);

  const handleTableModalClose = useCallback(() => {
    setShowTableModal(false);
    setEditTableId(null);
    if (pendingPlacement.current) {
      pendingPlacement.current = null;
      setToolMode("select");
    }
  }, []);

  // Demo visitors get the whole editor — dragging, shapes, seating, all of it —
  // and meet the account only at the point of keeping the result. They have
  // already seen why they'd want it, which is the opposite of blurring the
  // canvas and asking them to sign up for something they can't see.
  const [saveGate, setSaveGate] = useState(false);
  const demo = isDemoActive();

  const handleSaveLayout = useCallback(() => {
    if (demo) {
      setSaveGate(true);
      return;
    }
    saveFloorPlan.mutate(floorItems, {
      onSuccess: () => toast.success("Layout saved"),
      onError: () => toast.error("Failed to save layout"),
    });
  }, [demo, saveFloorPlan, floorItems]);

  const fitToItems = useCallback((items: FloorItem[]) => {
    const toFit = items;
    if (toFit.length === 0) {
      setZoom(1);
      setPanX(0);
      setPanY(0);
      return;
    }
    const minX = Math.min(...toFit.map((i) => i.x));
    const minY = Math.min(...toFit.map((i) => i.y));
    const maxX = Math.max(...toFit.map((i) => i.x + i.width));
    const maxY = Math.max(...toFit.map((i) => i.y + i.height));
    const padding = 72;
    const bboxW = maxX - minX + padding * 2;
    const bboxH = maxY - minY + padding * 2;
    const container = document.querySelector(".floor-canvas") as HTMLElement | null;
    const cw = container?.clientWidth ?? 800;
    const ch = container?.clientHeight ?? 500;
    const fit = Math.min(cw / bboxW, ch / bboxH);
    const newZoom = Math.max(0.3, Math.min(1.2, fit));
    const bboxCenterX = (minX + maxX) / 2;
    const bboxCenterY = (minY + maxY) / 2;
    setZoom(newZoom);
    setPanX(cw / 2 - bboxCenterX * newZoom);
    setPanY(ch / 2 - bboxCenterY * newZoom);
  }, []);

  const pendingFitRef = useRef(true);
  const adjustZoom = (d: number) => {
    const c = document.querySelector(".floor-canvas")!,
      x = c.clientWidth / 2,
      y = c.clientHeight / 2,
      z = Math.max(0.3, Math.min(2, zoom + d));
    setPanX(x - ((x - panX) * z) / zoom);
    setPanY(y - ((y - panY) * z) / zoom);
    setZoom(z);
  };
  useEffect(() => {
    pendingFitRef.current = true;
  }, [eventId]);
  useEffect(() => {
    if (pendingFitRef.current && floorItems.length > 0) {
      const raf = setTimeout(() => {
        pendingFitRef.current = false;
        fitToItems(floorItems);
      }, 45);
      return () => clearTimeout(raf);
    }
  }, [floorItems, fitToItems]);

  useEffect(() => {
    const f = () => fitToItems(floorItems);
    window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, [floorItems, fitToItems]);
  const handleResetView = useCallback(() => {
    fitToItems(floorItems);
  }, [fitToItems, floorItems]);

  const handleAutoArrangeLayout = useCallback(() => {
    autoArrange(tables.map((t) => t.id));
    pendingFitRef.current = true;
    toast.success("Tables auto-arranged");
  }, [autoArrange, tables]);

  const handleApplyStandardize = useCallback(() => {
    if (tables.length === 0) {
      toast.error("No tables to standardize");
      setStandardizeOpen(false);
      return;
    }
    const n = standardizeTables(stdShape, stdSizeMode);
    autoArrange(tables.map((t) => t.id));
    pendingFitRef.current = true;
    setStandardizeOpen(false);
    const shapeLabel = stdShape === "rect" ? "long" : stdShape;
    const sizeLabel = stdSizeMode === "uniform" ? "uniform" : "auto";
    toast.success(`Standardized ${n} tables: ${shapeLabel}, ${sizeLabel} size`);
  }, [standardizeTables, autoArrange, tables, stdShape, stdSizeMode]);

  const stats = useMemo(() => {
    const seatedPax = guests.filter((g) => g.tableId).reduce((s, g) => s + (g.pax ?? 1), 0);
    const unassignedPax = guests.filter((g) => !g.tableId).reduce((s, g) => s + (g.pax ?? 1), 0);
    const totalCapacity = tables.reduce((s, t) => s + (t.capacity || 0), 0);
    return { seatedPax, unassignedPax, totalCapacity };
  }, [guests, tables]);

  const editTable = editTableId ? tables.find((t) => t.id === editTableId) : undefined;
  const pendingDeleteTable = pendingDeleteId ? tables.find((t) => t.id === pendingDeleteId) : undefined;

  const selectedItem = selectedId ? floorItems.find((i) => i.id === selectedId) : null;
  const selectedTable = selectedItem?.type === "table" ? tables.find((t) => t.id === selectedId) : null;
  const selectedShape = selectedItem?.type === "table" ? (selectedItem.meta?.shape as string) || "round" : null;

  const toolBtn = (active: boolean) =>
    `p-1.5 rounded-md transition-all ${
      active
        ? "bg-primary text-white shadow-sm"
        : "text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-white dark:hover:bg-slate-700"
    }`;

  const iconBtn =
    "p-1.5 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-slate-700 transition";

  return (
    <div className="fp-studio flex flex-col h-full overflow-hidden">
      <div className="fp-header flex items-center justify-between gap-3 px-5 pt-4 pb-2 flex-wrap">
        <h1 className="text-2xl font-display font-semibold text-primary">Floor Plan</h1>
        <div className="numbers">
          <b>{tables.length}</b> tables <i />{" "}
          <b>
            {stats.seatedPax}/{stats.totalCapacity}
          </b>{" "}
          seated (pax) <i /> <b>{stats.unassignedPax}</b> unassigned (pax)
        </div>
        {!isReadOnly && (
          <div data-tour="floorplan-actions" className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              className="![background-image:none] !bg-primary !shadow-primary/25 hover:!bg-button"
              onClick={handleSaveLayout}
              loading={saveFloorPlan.isPending}
            >
              {!saveFloorPlan.isPending && (
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth={2}
                  stroke="currentColor"
                  className="h-4 w-4 mr-1.5"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M17.593 3.322c1.1.128 1.907 1.077 1.907 2.185V21L12 17.25 4.5 21V5.507c0-1.108.806-2.057 1.907-2.185a48.507 48.507 0 0111.186 0z"
                  />
                </svg>
              )}
              {saveFloorPlan.isPending ? "Saving..." : "Save Layout"}
            </Button>
            <Button
              onClick={() => {
                setEditTableId(null);
                setShowTableModal(true);
              }}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={2.5}
                stroke="currentColor"
                className="h-4 w-4 mr-1.5"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
              </svg>
              New Table
            </Button>
          </div>
        )}
      </div>

      {tipsVisible && (
        <div className="flex items-center gap-2 px-5 py-1 animate-fade-in">
          <div className="flex items-center gap-2 flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-primary/5 border border-primary/15">
            <span className="text-primary text-xs flex-shrink-0 w-4 text-center font-bold select-none">
              {FLOOR_TIPS[tipIndex].icon}
            </span>
            <p
              className="text-[11px] text-slate-600 dark:text-slate-300 flex-1 min-w-0 truncate transition-opacity duration-200"
              style={{ opacity: tipFading ? 0 : 1 }}
            >
              {FLOOR_TIPS[tipIndex].text}
            </p>
            <div className="flex items-center gap-0.5 flex-shrink-0">
              <button
                onClick={() => changeTip((tipIndex - 1 + FLOOR_TIPS.length) % FLOOR_TIPS.length)}
                className="p-0.5 rounded text-primary/50 hover:text-primary transition"
                title="Previous tip"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth={2.5}
                  stroke="currentColor"
                  className="h-3 w-3"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
                </svg>
              </button>
              <span className="text-[10px] text-primary/40 font-medium select-none w-8 text-center">
                {tipIndex + 1}/{FLOOR_TIPS.length}
              </span>
              <button
                onClick={() => changeTip((tipIndex + 1) % FLOOR_TIPS.length)}
                className="p-0.5 rounded text-primary/50 hover:text-primary transition"
                title="Next tip"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth={2.5}
                  stroke="currentColor"
                  className="h-3 w-3"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
                </svg>
              </button>
              <button
                onClick={() => setTipsVisible(false)}
                className="ml-1 p-0.5 rounded text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition"
                title="Dismiss tips"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth={2.5}
                  stroke="currentColor"
                  className="h-3 w-3"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="toolrow flex items-center gap-2 px-5 py-1.5 overflow-x-auto overflow-y-visible">
        {!isReadOnly && (
          <>
            <div
              data-tour="floorplan-toolbar"
              className="flex items-center gap-0.5 p-0.5 rounded-lg bg-gray-100/80 dark:bg-slate-800/80 border border-gray-200/60 dark:border-gray-700/60 flex-shrink-0"
            >
              <button
                onClick={() => handleShapeTool("round")}
                className={toolBtn(toolMode === "round")}
                title="Round table"
              >
                <div
                  className={`w-4 h-4 rounded-full border-2 ${toolMode === "round" ? "border-white/60" : "border-primary/60"}`}
                />
              </button>
              <button
                onClick={() => handleShapeTool("rect")}
                className={toolBtn(toolMode === "rect")}
                title="Long table"
              >
                <div
                  className={`w-6 h-3.5 rounded-sm border-2 ${toolMode === "rect" ? "border-white/60" : "border-secondary/60"}`}
                />
              </button>
              <button
                onClick={() => handleShapeTool("square")}
                className={toolBtn(toolMode === "square")}
                title="Square table"
              >
                <div
                  className={`w-4 h-4 rounded-sm border-2 ${toolMode === "square" ? "border-white/60" : "border-emerald-500/60"}`}
                />
              </button>
              <div className="w-px h-5 bg-gray-300/50 dark:bg-gray-600/50 mx-0.5" />

              <DecorTray
                key={eventId}
                zoom={zoom}
                snap={snapEnabled ? snapSize : 0}
                start={() => {
                  setToolMode("select");
                  setSelectedIds(new Set());
                  setMultiPickMode(false);
                  setOverview(false);
                }}
                place={(r, p) => {
                  const id = uid(),
                    type = itemType(r);
                  addItem({
                    id,
                    type,
                    x: p.x - r[2] / 2,
                    y: p.y - r[3] / 2,
                    width: r[2],
                    height: r[3],
                    meta: { art: r[0] },
                  });
                  setSelectedIds(new Set([id]));
                }}
              />
              <button
                onClick={handleAutoArrangeLayout}
                className={toolBtn(false)}
                title="Auto-arrange tables on canvas"
              >
                <span className="text-sm leading-none">✨</span>
              </button>
            </div>

            <button
              ref={standardizeBtnRef}
              onClick={openStandardize}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition ${
                standardizeOpen
                  ? "bg-primary text-white border-primary shadow-sm shadow-primary/25"
                  : "bg-white dark:bg-slate-800 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-primary/40 hover:text-primary dark:hover:text-primary"
              }`}
              title="Standardize all tables (shape + size) and re-arrange"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={2}
                stroke="currentColor"
                className="h-3.5 w-3.5"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M3.75 6A2.25 2.25 0 0 1 6 3.75h2.25A2.25 2.25 0 0 1 10.5 6v2.25a2.25 2.25 0 0 1-2.25 2.25H6a2.25 2.25 0 0 1-2.25-2.25V6ZM3.75 15.75A2.25 2.25 0 0 1 6 13.5h2.25a2.25 2.25 0 0 1 2.25 2.25V18a2.25 2.25 0 0 1-2.25 2.25H6A2.25 2.25 0 0 1 3.75 18v-2.25ZM13.5 6a2.25 2.25 0 0 1 2.25-2.25H18A2.25 2.25 0 0 1 20.25 6v2.25A2.25 2.25 0 0 1 18 10.5h-2.25a2.25 2.25 0 0 1-2.25-2.25V6ZM13.5 15.75a2.25 2.25 0 0 1 2.25-2.25H18a2.25 2.25 0 0 1 2.25 2.25V18A2.25 2.25 0 0 1 18 20.25h-2.25A2.25 2.25 0 0 1 13.5 18v-2.25Z"
                />
              </svg>
              Standardize
            </button>

            <button
              onClick={() => setMultiPickMode((m) => !m)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition ${
                multiPickMode
                  ? "bg-primary text-white border-primary shadow-sm shadow-primary/25"
                  : "bg-white dark:bg-slate-800 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-primary/40 hover:text-primary dark:hover:text-primary"
              }`}
              title="Pick + mode: click items one by one to add/remove from selection"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={2}
                stroke="currentColor"
                className="h-3.5 w-3.5"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M15.042 21.672 13.684 16.6m0 0-2.51 2.225.569-9.47 5.227 7.917-3.286-.672Zm-7.518-.267A8.25 8.25 0 1 1 20.25 10.5M8.288 14.212A5.25 5.25 0 1 1 17.25 10.5"
                />
              </svg>
              Pick +
            </button>
          </>
        )}

        {!isReadOnly && (
          <button
            className="mini"
            disabled={!canUndo}
            title="Undo layout change"
            onClick={() => {
              undo();
              setSelectedIds(new Set());
            }}
          >
            ↶ Undo layout
          </button>
        )}
        <button className="mini" onClick={() => setOverview(!overview)}>
          {overview ? "Hide map" : "Overview"}
        </button>
        <button className="mini" onClick={() => setTipsVisible(!tipsVisible)}>
          Tips
        </button>
        <div className="ml-auto flex items-center gap-1.5">
          <div className="flex items-center rounded-lg bg-white dark:bg-slate-800 border border-gray-200 dark:border-gray-700 overflow-hidden">
            <button
              onClick={() => adjustZoom(-0.1)}
              className="px-2 py-1 text-sm text-gray-500 hover:bg-gray-50 dark:hover:bg-slate-700 transition"
            >
              −
            </button>
            <span className="px-2 py-1 text-[11px] font-medium text-gray-600 dark:text-gray-300 min-w-[42px] text-center border-x border-gray-200 dark:border-gray-700">
              {Math.round(zoom * 100)}%
            </span>
            <button
              onClick={() => adjustZoom(0.1)}
              className="px-2 py-1 text-sm text-gray-500 hover:bg-gray-50 dark:hover:bg-slate-700 transition"
            >
              +
            </button>
          </div>

          <button
            onClick={() => setSnapEnabled((s) => !s)}
            className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold border transition ${
              snapEnabled
                ? "bg-primary/10 border-primary/30 text-primary dark:bg-primary/20"
                : "bg-white dark:bg-slate-800 border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400"
            }`}
            title={`Snap to grid: ${snapEnabled ? "ON" : "OFF"}`}
          >
            Snap
          </button>

          <button onClick={handleResetView} className={iconBtn} title="Fit all tables to view">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth={2}
              stroke="currentColor"
              className="h-4 w-4"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M9 9V4.5M9 9H4.5M9 9L3.75 3.75M9 15v4.5M9 15H4.5M9 15l-5.25 5.25M15 9h4.5M15 9V4.5M15 9l5.25-5.25M15 15h4.5M15 15v4.5m0-4.5l5.25 5.25"
              />
            </svg>
          </button>
          <button onClick={() => window.print()} className={iconBtn} title="Print layout">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
              strokeWidth={2}
              stroke="currentColor"
              className="h-4 w-4"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M6.72 13.829c-.24.03-.48.062-.72.096m.72-.096a42.415 42.415 0 0110.56 0m-10.56 0L6.34 18m10.94-4.171c.24.03.48.062.72.096m-.72-.096L17.66 18m0 0l.229 2.523a1.125 1.125 0 01-1.12 1.227H7.231c-.662 0-1.18-.568-1.12-1.227L6.34 18m11.318 0h1.091A2.25 2.25 0 0021 15.75V9.456c0-1.081-.768-2.015-1.837-2.175a48.055 48.055 0 00-1.913-.247M6.34 18H5.25A2.25 2.25 0 013 15.75V9.456c0-1.081.768-2.015 1.837-2.175a48.041 48.041 0 011.913-.247m10.5 0a48.536 48.536 0 00-10.5 0m10.5 0V3.375c0-.621-.504-1.125-1.125-1.125h-8.25c-.621 0-1.125.504-1.125 1.125v3.659M18 10.5h.008v.008H18V10.5zm-3 0h.008v.008H15V10.5z"
              />
            </svg>
          </button>
        </div>
      </div>

      <div className="work flex-1 flex gap-3 overflow-hidden px-5 pb-4 min-h-0">
        {selectedIds.size > 0 && (
          <div
            data-near-bottom={selectedItem && panY + (selectedItem.y + selectedItem.height / 2) * zoom > 200}
            className="selection flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-primary/10 border border-primary/20 animate-fade-in"
          >
            <span className="text-[11px] font-semibold text-primary whitespace-nowrap">
              {selectedIds.size > 1
                ? `${selectedIds.size} items`
                : selectedItem?.type === "table"
                  ? (selectedTable?.name ?? "Table")
                  : selectedItem?.type === "stage"
                    ? "Stage"
                    : selectedItem?.type === "danceFloor"
                      ? "Dance Floor"
                      : selectedItem?.type === "pillar"
                        ? "Pillar"
                        : selectedItem?.type === "walkway"
                          ? "Walkway"
                          : selectedItem?.type === "deco"
                            ? library.find((r) => r[0] === decorKey(selectedItem))?.[1] || "Decoration"
                            : "Wall"}
            </span>

            {!isReadOnly && selectedItem && selectedTable && selectedIds.size === 1 && (
              <>
                <button className="mini" onClick={() => handleDoubleClickTable(selectedTable.id)}>
                  Edit
                </button>
                <button
                  className="mini"
                  onClick={() =>
                    setSeatPopover({
                      tableId: selectedTable.id,
                      seatIndex: 0,
                      anchorX: innerWidth / 2,
                      anchorY: innerHeight / 2,
                    })
                  }
                >
                  + Assign
                </button>
                <button
                  className="mini"
                  onClick={() =>
                    updateItem(selectedItem.id, { meta: { ...selectedItem.meta, pinned: !selectedItem.meta?.pinned } })
                  }
                >
                  {selectedItem.meta?.pinned ? "Unpin" : "Pin position"}
                </button>
              </>
            )}
            {!isReadOnly && selectedIds.size === 1 && selectedItem?.type === "table" && (
              <div className="flex items-center gap-0.5 ml-1 p-0.5 rounded bg-primary/15">
                {(["round", "rect", "square"] as const).map((s) => (
                  <button
                    key={s}
                    onClick={() => changeTableShape(selectedId!, s)}
                    className={`p-1 rounded transition ${selectedShape === s ? "bg-white shadow-sm" : "hover:bg-white/60"}`}
                    title={`Change to ${s}`}
                  >
                    {s === "round" && <div className="w-3 h-3 rounded-full border-2 border-primary" />}
                    {s === "rect" && <div className="w-5 h-2.5 rounded-sm border-2 border-primary" />}
                    {s === "square" && <div className="w-3 h-3 rounded-sm border-2 border-primary" />}
                  </button>
                ))}
              </div>
            )}

            {!isReadOnly && selectedIds.size === 1 && selectedItem && selectedItem.type !== "table" && (
              <button
                className="mini"
                onClick={() => {
                  const id = uid();
                  addItem({ ...selectedItem, id, x: selectedItem.x + selectedItem.width + 10 });
                  setSelectedIds(new Set([id]));
                }}
              >
                Duplicate
              </button>
            )}
            {!isReadOnly && selectedIds.size === 1 && selectedItem?.type !== "table" && (
              <button
                onClick={rotateSelected}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium text-primary hover:bg-primary/15 transition"
                title={`Rotate 45° (current: ${selectedItem?.rotation ?? 0}°)`}
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth={2}
                  stroke="currentColor"
                  className="h-3 w-3"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99"
                  />
                </svg>
                Rotate
              </button>
            )}

            {!isReadOnly && (
              <button
                onClick={handleDeleteSelected}
                disabled={deleteTable.isPending}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/30 transition disabled:opacity-50"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth={2}
                  stroke="currentColor"
                  className="h-3 w-3"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0"
                  />
                </svg>
                {deleteTable.isPending ? "Deleting..." : "Delete"}
              </button>
            )}

            <button
              onClick={() => setSelectedIds(new Set())}
              className="ml-0.5 p-0.5 rounded text-primary/60 hover:text-primary transition"
              title="Deselect"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={2.5}
                stroke="currentColor"
                className="h-3 w-3"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        )}

        {tablesLoading || guestsLoading ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 text-primary animate-fade-in">
            <Spinner />
            <p className="text-sm text-text/50 dark:text-white/50">Loading floor plan...</p>
          </div>
        ) : (
          <>
            <FloorCanvas
              readOnly={isReadOnly}
              onPartyDrag={setDraggedGuest}
              overview={overview}
              floorItems={floorItems}
              tables={tables}
              guests={guests}
              zoom={zoom}
              panX={panX}
              panY={panY}
              selectedIds={[...selectedIds]}
              snapEnabled={snapEnabled}
              snapSize={snapSize}
              toolMode={toolMode}
              draggedGuest={isReadOnly ? null : draggedGuest}
              onZoomChange={setZoom}
              onPanChange={handlePanChange}
              onSelect={handleSelect}
              onGroupDragStart={isReadOnly ? () => {} : handleGroupDragStart}
              onGroupDragMove={isReadOnly ? () => {} : handleGroupDragMove}
              onMoveItem={isReadOnly ? () => {} : handleMoveItem}
              onDoubleClickTable={isReadOnly ? () => {} : handleDoubleClickTable}
              onDropGuest={isReadOnly ? () => {} : handleDropGuest}
              onDeleteSelected={isReadOnly ? () => {} : handleDeleteSelected}
              onCanvasClick={isReadOnly ? () => {} : handleCanvasClick}
              onSeatClick={isReadOnly ? () => {} : handleSeatClick}
              onResizeItem={isReadOnly ? () => {} : handleResizeItem}
            />
            <div data-tour="floorplan-guest-panel" className="hidden lg:flex h-full">
              <FloorGuestPanel
                choose={
                  isReadOnly
                    ? undefined
                    : (id) => {
                        setShowGuestPanel(false);
                        setPick(id);
                      }
                }
                guests={guests}
                tables={tables.map((t) => ({ id: t.id, name: t.name }))}
                onGuestDragStart={isReadOnly ? undefined : (id, pax) => setDraggedGuest({ id, pax })}
                onGuestDragEnd={isReadOnly ? undefined : () => setDraggedGuest(null)}
              />
            </div>
            <button
              onClick={() => setShowGuestPanel(true)}
              className="lg:hidden absolute bottom-6 left-6 z-40 bg-primary text-white px-4 py-3 rounded-full shadow-lg shadow-primary/25 flex items-center gap-2 hover:brightness-110 transition active:scale-95"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={2}
                stroke="currentColor"
                className="h-4 w-4"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z"
                />
              </svg>
              <span className="text-sm font-semibold">Guests</span>
              {stats.unassignedPax > 0 && (
                <span className="bg-amber-400 text-amber-900 text-[10px] font-bold px-1.5 py-0.5 rounded-full">
                  {stats.unassignedPax}
                </span>
              )}
            </button>
          </>
        )}
      </div>

      {!isReadOnly && pick && (
        <div className="fixed inset-0 z-50 bg-black/25 flex items-center justify-center" onClick={() => setPick(null)}>
          <div role="dialog" aria-label="Choose a table" className="chooser" onClick={(e) => e.stopPropagation()}>
            <button style={{ float: "right" }} onClick={() => setPick(null)}>
              ✕
            </button>
            {guests
              .filter((p) => p.id === pick)
              .map((p) => (
                <div key={p.id}>
                  <b style={{ fontSize: 18 }}>{p.name}</b>
                  <p>{p.pax} pax · Choose a table</p>
                  {tables.map((tb) => {
                    const count = guests.filter((q) => q.tableId === tb.id).reduce((a, q) => a + (q.pax || 1), 0),
                      here = p.tableId === tb.id,
                      over = count + (p.pax || 1) > tb.capacity;
                    return (
                      <button
                        className="option"
                        key={tb.id}
                        onClick={() => {
                          if (here) {
                            const it = floorItems.find((i) => i.id === tb.id);
                            if (it) {
                              setSelectedIds(new Set([tb.id]));
                              fitToItems([it]);
                            }
                          } else handleDropGuest(tb.id, p.id);
                          setPick(null);
                        }}
                      >
                        {tb.name}
                        <span>
                          {here
                            ? "Locate"
                            : over
                              ? "\u26a0 Over capacity (" + (count + (p.pax || 1)) + "/" + tb.capacity + ")"
                              : count + " → " + (count + (p.pax || 1)) + "/" + tb.capacity}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
          </div>
        </div>
      )}
      <TableFormModal
        isOpen={showTableModal}
        onClose={handleTableModalClose}
        onCreated={handleTableCreated}
        initial={editTable ? { id: editTable.id, name: editTable.name, capacity: editTable.capacity } : undefined}
        guests={editTable ? guests.filter((g) => g.tableId === editTable.id) : []}
      />

      <DeleteConfirmationModal
        isOpen={!!pendingDeleteId}
        isDeleting={deleteTable.isPending}
        onConfirm={confirmDeleteTable}
        onCancel={() => setPendingDeleteId(null)}
        title="Delete Table"
        description="Are you sure you want to delete this table? Guests assigned to it will be unassigned. This action cannot be undone."
      >
        {pendingDeleteTable && (
          <div className="bg-gray-50 dark:bg-gray-900/50 rounded-xl p-4 border border-gray-100 dark:border-gray-700">
            <p className="text-sm font-medium text-slate-800 dark:text-white mb-1">{pendingDeleteTable.name}</p>
            <p className="text-xs text-gray-500 dark:text-gray-400">Capacity: {pendingDeleteTable.capacity}</p>
          </div>
        )}
      </DeleteConfirmationModal>

      {showGuestPanel && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setShowGuestPanel(false)} />
          <div className="relative ml-auto h-full w-80 max-w-[85vw] animate-slide-left">
            <button
              onClick={() => setShowGuestPanel(false)}
              className="absolute top-3 right-3 z-10 bg-gray-100 dark:bg-slate-700 rounded-full w-8 h-8 flex items-center justify-center text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-slate-600 transition"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={2.5}
                stroke="currentColor"
                className="h-4 w-4"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
            <FloorGuestPanel
              choose={
                isReadOnly
                  ? undefined
                  : (id) => {
                      setShowGuestPanel(false);
                      setPick(id);
                    }
              }
              guests={guests}
              tables={tables.map((t) => ({ id: t.id, name: t.name }))}
              onGuestDragStart={isReadOnly ? undefined : (id, pax) => setDraggedGuest({ id, pax })}
              onGuestDragEnd={isReadOnly ? undefined : () => setDraggedGuest(null)}
            />
          </div>
        </div>
      )}

      {seatPopover && (
        <div className="fixed inset-0 z-50" onClick={() => setSeatPopover(null)}>
          <div
            className="absolute bg-white dark:bg-slate-800 rounded-xl shadow-2xl border border-gray-200 dark:border-gray-700 w-64 max-h-72 overflow-hidden flex flex-col animate-fade-in"
            style={{
              left: Math.max(8, Math.min(seatPopover.anchorX - 128, window.innerWidth - 272)),
              top: Math.max(8, seatPopover.anchorY - 280),
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-3 border-b border-gray-100 dark:border-gray-700 bg-gray-50 dark:bg-slate-900">
              <p className="text-sm font-semibold text-slate-800 dark:text-white">Assign party to table</p>
              <p className="text-xs text-gray-500">{tables.find((t) => t.id === seatPopover.tableId)?.name}</p>
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-0.5" style={{ scrollbarWidth: "thin" }}>
              {guests.filter((g) => !g.tableId).length === 0 ? (
                <p className="text-sm text-gray-400 text-center py-4">No unassigned guests</p>
              ) : (
                guests
                  .filter((g) => !g.tableId)
                  .map((g) => (
                    <button
                      key={g.id}
                      onClick={() => {
                        handleDropGuest(seatPopover.tableId, g.id);
                        setSeatPopover(null);
                      }}
                      className="w-full text-left px-3 py-2 rounded-lg hover:bg-primary/5 transition flex items-center justify-between group"
                    >
                      <div>
                        <span className="text-sm font-medium text-slate-800 dark:text-white">{g.name}</span>
                        {g.flag === "VIP" && (
                          <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-400 text-white text-[10px] font-bold">
                            VIP
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-gray-400 group-hover:text-primary">{g.pax ?? 1} pax</span>
                    </button>
                  ))
              )}
            </div>
          </div>
        </div>
      )}

      {occupiedMenu && (
        <div className="fixed inset-0 z-50" onClick={() => setOccupiedMenu(null)}>
          <div
            className="absolute bg-white dark:bg-slate-800 rounded-xl shadow-2xl border border-gray-200 dark:border-gray-700 w-64 overflow-hidden flex flex-col animate-fade-in"
            style={{
              left: Math.max(8, Math.min(occupiedMenu.anchorX - 128, window.innerWidth - 272)),
              top: Math.max(8, occupiedMenu.anchorY - 180),
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-3 border-b border-gray-100 dark:border-gray-700 bg-gray-50 dark:bg-slate-900">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-gradient-to-br from-emerald-500 to-emerald-700 flex items-center justify-center text-white text-sm font-bold">
                  {occupiedMenu.guestName.charAt(0).toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-slate-800 dark:text-white truncate">
                    {occupiedMenu.guestName}
                  </p>
                  <div className="flex items-center gap-1.5">
                    <p className="text-[11px] text-gray-500 dark:text-gray-400">{occupiedMenu.guestPax} pax</p>
                    {occupiedMenu.guestFlag === "VIP" && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-400 text-white text-[9px] font-bold">VIP</span>
                    )}
                  </div>
                </div>
              </div>
            </div>
            <div className="p-1.5">
              <button
                className="mini"
                onClick={() => {
                  setPick(occupiedMenu.guestId);
                  setOccupiedMenu(null);
                }}
              >
                Move party
              </button>
              <button
                onClick={() => {
                  unassignWithUndo(occupiedMenu.guestId, occupiedMenu.tableId, occupiedMenu.guestName);
                  setOccupiedMenu(null);
                }}
                className="w-full text-left px-3 py-2 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20 text-red-600 dark:text-red-400 text-sm font-medium flex items-center gap-2 transition"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                  strokeWidth={2}
                  stroke="currentColor"
                  className="h-4 w-4"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M18.364 18.364A9 9 0 0 0 5.636 5.636m12.728 12.728A9 9 0 0 1 5.636 5.636m12.728 12.728L5.636 5.636"
                  />
                </svg>
                Unassign from table
              </button>
              <button
                onClick={() => setOccupiedMenu(null)}
                className="w-full text-left px-3 py-2 rounded-lg hover:bg-gray-100 dark:hover:bg-slate-700 text-gray-600 dark:text-gray-300 text-sm transition"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {standardizeOpen &&
        standardizeAnchor &&
        createPortal(
          <>
            <div className="fixed inset-0 z-[60]" onClick={() => setStandardizeOpen(false)} />
            <div
              className="fixed z-[61] w-72 bg-white dark:bg-slate-800 rounded-xl shadow-2xl border border-gray-200 dark:border-gray-700 overflow-hidden animate-fade-in"
              style={{
                top: Math.min(standardizeAnchor.top, window.innerHeight - 340),
                left: Math.min(Math.max(8, standardizeAnchor.left), window.innerWidth - 296),
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 py-3 bg-gradient-to-r from-primary to-button text-white">
                <div className="flex items-center gap-2">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                    strokeWidth={2}
                    stroke="currentColor"
                    className="h-4 w-4"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M3.75 6A2.25 2.25 0 0 1 6 3.75h2.25A2.25 2.25 0 0 1 10.5 6v2.25a2.25 2.25 0 0 1-2.25 2.25H6a2.25 2.25 0 0 1-2.25-2.25V6ZM3.75 15.75A2.25 2.25 0 0 1 6 13.5h2.25a2.25 2.25 0 0 1 2.25 2.25V18a2.25 2.25 0 0 1-2.25 2.25H6A2.25 2.25 0 0 1 3.75 18v-2.25ZM13.5 6a2.25 2.25 0 0 1 2.25-2.25H18A2.25 2.25 0 0 1 20.25 6v2.25A2.25 2.25 0 0 1 18 10.5h-2.25a2.25 2.25 0 0 1-2.25-2.25V6ZM13.5 15.75a2.25 2.25 0 0 1 2.25-2.25H18a2.25 2.25 0 0 1 2.25 2.25V18A2.25 2.25 0 0 1 18 20.25h-2.25A2.25 2.25 0 0 1 13.5 18v-2.25Z"
                    />
                  </svg>
                  <p className="text-sm font-semibold">Standardize Tables</p>
                </div>
                <p className="text-[10px] text-white/80 mt-0.5 leading-tight">
                  Unify shape and size across all {tables.length} tables
                </p>
              </div>

              <div className="p-4 space-y-3">
                <div>
                  <p className="text-[10px] uppercase tracking-wider font-semibold text-gray-500 dark:text-gray-400 mb-1.5">
                    Shape
                  </p>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(["round", "rect", "square"] as const).map((s) => (
                      <button
                        key={s}
                        onClick={() => setStdShape(s)}
                        className={`flex flex-col items-center justify-center gap-1 py-2 rounded-lg border-2 transition ${
                          stdShape === s
                            ? "border-primary bg-primary/10"
                            : "border-gray-200 dark:border-gray-700 hover:border-primary/40"
                        }`}
                      >
                        {s === "round" && (
                          <div
                            className={`w-5 h-5 rounded-full border-2 ${stdShape === s ? "border-primary" : "border-gray-400"}`}
                          />
                        )}
                        {s === "rect" && (
                          <div
                            className={`w-7 h-3 rounded-sm border-2 ${stdShape === s ? "border-primary" : "border-gray-400"}`}
                          />
                        )}
                        {s === "square" && (
                          <div
                            className={`w-5 h-5 rounded-sm border-2 ${stdShape === s ? "border-primary" : "border-gray-400"}`}
                          />
                        )}
                        <span
                          className={`text-[10px] font-medium capitalize ${
                            stdShape === s ? "text-primary" : "text-gray-500 dark:text-gray-400"
                          }`}
                        >
                          {s === "rect" ? "Long" : s}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="text-[10px] uppercase tracking-wider font-semibold text-gray-500 dark:text-gray-400 mb-1.5">
                    Size
                  </p>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      onClick={() => setStdSizeMode("byCapacity")}
                      className={`py-2 px-2 rounded-lg border-2 text-left transition ${
                        stdSizeMode === "byCapacity"
                          ? "border-primary bg-primary/10"
                          : "border-gray-200 dark:border-gray-700 hover:border-primary/40"
                      }`}
                    >
                      <p
                        className={`text-[11px] font-semibold ${stdSizeMode === "byCapacity" ? "text-primary" : "text-gray-700 dark:text-gray-200"}`}
                      >
                        Auto
                      </p>
                      <p className="text-[9px] text-gray-500 dark:text-gray-400 leading-tight">Scale by capacity</p>
                    </button>
                    <button
                      onClick={() => setStdSizeMode("uniform")}
                      className={`py-2 px-2 rounded-lg border-2 text-left transition ${
                        stdSizeMode === "uniform"
                          ? "border-primary bg-primary/10"
                          : "border-gray-200 dark:border-gray-700 hover:border-primary/40"
                      }`}
                    >
                      <p
                        className={`text-[11px] font-semibold ${stdSizeMode === "uniform" ? "text-primary" : "text-gray-700 dark:text-gray-200"}`}
                      >
                        Uniform
                      </p>
                      <p className="text-[9px] text-gray-500 dark:text-gray-400 leading-tight">All sized to largest</p>
                    </button>
                  </div>
                </div>

                <div className="flex items-start gap-1.5 px-2 py-1.5 bg-amber-50 dark:bg-amber-900/20 rounded-lg border border-amber-100 dark:border-amber-900/40">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                    strokeWidth={2}
                    stroke="currentColor"
                    className="h-3 w-3 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M12 9v3.75m9-.75a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 3.75h.008v.008H12v-.008Z"
                    />
                  </svg>
                  <p className="text-[10px] text-amber-700 dark:text-amber-300 leading-snug">
                    Also re-runs auto-arrange so the resized tables don't overlap.
                  </p>
                </div>
              </div>

              <div className="flex gap-2 px-4 pb-4">
                <button
                  onClick={() => setStandardizeOpen(false)}
                  className="flex-1 py-2 rounded-lg text-xs font-medium text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-slate-700 hover:bg-gray-200 dark:hover:bg-slate-600 transition"
                >
                  Cancel
                </button>
                <button
                  onClick={handleApplyStandardize}
                  className="flex-1 py-2 rounded-lg text-xs font-semibold bg-gradient-to-r from-primary to-button text-white shadow-sm shadow-primary/25 hover:brightness-110 transition"
                >
                  Apply
                </button>
              </div>
            </div>
          </>,
          document.body,
        )}

      <DemoGate
        isOpen={saveGate}
        onClose={() => setSaveGate(false)}
        action="save this layout"
        reason="Table positions are stored against your event, so keeping this arrangement past today needs somewhere to keep it."
        source="floorplan_save"
      />
    </div>
  );
}
