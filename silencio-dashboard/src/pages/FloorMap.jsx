import { useCallback, useEffect, useRef, useState } from "react";
import DashboardLayout, { LiveStatus } from "../components/DashboardLayout";
import BuildingSelector from "../components/BuildingSelector";
import { useBuilding } from "../context/BuildingContext.jsx";
import { useDashboardData } from "../context/DashboardDataContext.jsx";
import { api } from "../lib/api";
import { T, STATUS_META, statusOf, formatDba, THRESHOLD } from "../theme/tokens";
import { fmtLastSeen } from "../lib/format";
import SnoozeForm from "../components/SnoozeForm";

// Table tile geometry. The zone regions are measured from these, so a change
// to the tile size has to be made here rather than in the tile's own style.
const TILE_W = 120;
const TILE_H = 86;
// Breathing room between the outermost table and its zone border, plus the
// strip above it that the zone name sits in.
const ZONE_PAD = 26;
const ZONE_LABEL_H = 22;

const actionBtn = (color) => ({
  width: "100%",
  padding: "10px 14px",
  borderRadius: 10,
  background: "transparent",
  border: `1px solid ${color}`,
  color,
  fontSize: 13,
  fontWeight: 600,
  cursor: "pointer",
  fontFamily: "inherit",
});

const FLOOR_LAYOUT_STORAGE_KEY = "silencio_floor_layout";
const PENDING_FLOOR_SAVE_KEY = "silencio_floor_pending_saves";
const SAVE_RETRY_DELAYS = [500, 1200, 2500];

function getStoredLayout(buildingId) {
  if (!window?.localStorage || !buildingId) return {};
  try {
    const store = JSON.parse(localStorage.getItem(FLOOR_LAYOUT_STORAGE_KEY) || "{}");
    return store[buildingId] || {};
  } catch {
    return {};
  }
}

function setStoredLayout(buildingId, nodeId, x, y) {
  if (!window?.localStorage || !buildingId || !nodeId) return;
  try {
    const store = JSON.parse(localStorage.getItem(FLOOR_LAYOUT_STORAGE_KEY) || "{}");
    store[buildingId] = store[buildingId] || {};
    store[buildingId][nodeId] = { x: Math.round(x), y: Math.round(y) };
    localStorage.setItem(FLOOR_LAYOUT_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore storage failures
  }
}

function getPendingFloorSaves() {
  if (!window?.localStorage) return {};
  try {
    return JSON.parse(localStorage.getItem(PENDING_FLOOR_SAVE_KEY) || "{}");
  } catch {
    return {};
  }
}

function setPendingFloorSaves(pending) {
  if (!window?.localStorage) return;
  try {
    localStorage.setItem(PENDING_FLOOR_SAVE_KEY, JSON.stringify(pending));
  } catch {
    // ignore storage failures
  }
}

function addPendingSave(buildingId, nodeId, table, x, y) {
  if (!window?.localStorage || !buildingId || !nodeId) return;
  const pending = getPendingFloorSaves();
  pending[buildingId] = pending[buildingId] || {};
  pending[buildingId][nodeId] = { table, x: Math.round(x), y: Math.round(y) };
  setPendingFloorSaves(pending);
}

function removePendingSave(buildingId, nodeId) {
  if (!window?.localStorage || !buildingId || !nodeId) return;
  const pending = getPendingFloorSaves();
  if (pending[buildingId]) {
    delete pending[buildingId][nodeId];
    if (Object.keys(pending[buildingId]).length === 0) {
      delete pending[buildingId];
    }
    setPendingFloorSaves(pending);
  }
}

export default function FloorMap() {
  const { building } = useBuilding();
  const { data, loading, error, refresh } = useDashboardData();
  const threshold = data?.settings?.threshold ?? THRESHOLD;
  const [sel, setSel] = useState(null);
  const [dragState, setDragState] = useState(null);
  // Which floor is on screen. Null means "this building has one floor, or none
  // defined" — the map then behaves exactly as it did before floors existed.
  const [activeFloor, setActiveFloor] = useState(null);
  // Snoozing, mirrored from the Live Monitor so both pages behave identically
  // and neither becomes the "real" one.
  const [snoozeTarget, setSnoozeTarget] = useState(null);
  const [snoozing, setSnoozing] = useState(false);
  const [snoozeError, setSnoozeError] = useState("");

  const [layout, setLayout] = useState({});
  const layoutRef = useRef(layout);
  const lastLocalSaveRef = useRef(0);
  // Which building the layout has been seeded for. Seeding is a per-building
  // event, not a per-poll one.
  const seededFor = useRef(null);
  // Mirrors dragState so the sync effect can avoid the node under the cursor
  // without re-running on every mouse move.
  const dragRef = useRef(null);

  useEffect(() => {
    layoutRef.current = layout;
  }, [layout]);

  useEffect(() => {
    dragRef.current = dragState;
  }, [dragState]);

  // Land on the lowest floor of whichever building is selected. Keyed on the
  // building and the floor list rather than on `data`, because the dashboard
  // re-polls every couple of seconds and resetting the chosen floor that often would
  // yank the map back to the ground floor while someone was working upstairs.
  // Derived on each render rather than reset in an effect, so the choice
  // survives polls and falls back to the lowest floor when it no longer exists.
  const floorList = data?.floors || [];
  const shownFloor = floorList.length === 0
    ? null
    : activeFloor && floorList.some((f) => String(f.id) === String(activeFloor))
      ? activeFloor
      : String(floorList[0].id);

  // Seed once per building, from the server, with local positions applied only
  // where a save has not yet succeeded.
  //
  // This used to be a useMemo keyed on the whole `data` object, compared by
  // identity. The dashboard polls every 5 seconds and hands back a freshly
  // parsed payload each time, so the comparison was always unequal and the map
  // reset itself on every poll — clearing the operator's selection and
  // cancelling any drag in progress. You had about five seconds to move a table.
  //
  // The merge order was wrong too: localStorage was spread last, so a stale
  // local copy permanently outranked the server. A table moved on one machine
  // would never appear moved on another. That is the same mistake the alert
  // acknowledgements had and that the comment in DashboardDataContext describes
  // fixing; the floor map still had it.
  useEffect(() => {
    const buildingId = building?.id;
    const serverFloor = data?.floor;
    if (!buildingId || !serverFloor) return;
    if (seededFor.current === buildingId) return;

    seededFor.current = buildingId;
    const stored = getStoredLayout(buildingId);
    const pending = getPendingFloorSaves()[buildingId] || {};
    const seeded = { ...serverFloor };
    for (const nodeId of Object.keys(pending)) {
      const local = stored[nodeId] || pending[nodeId];
      if (local && Number.isFinite(local.x) && Number.isFinite(local.y)) {
        seeded[nodeId] = { x: local.x, y: local.y };
      }
    }
    setLayout(seeded);
    setSel(null);
    setDragState(null);
  }, [building?.id, data?.floor]);

  // Adopt positions moved on another machine, without disturbing this one:
  // never move a node that is being dragged or whose own save is still pending.
  useEffect(() => {
    const buildingId = building?.id;
    const serverFloor = data?.floor;
    if (!buildingId || !serverFloor || seededFor.current !== buildingId) return;
    const pending = getPendingFloorSaves()[buildingId] || {};

    setLayout((current) => {
      let changed = false;
      const next = { ...current };
      for (const [nodeId, pos] of Object.entries(serverFloor)) {
        if (pending[nodeId]) continue;
        if (dragRef.current?.nodeId === nodeId) continue;
        const now = current[nodeId];
        if (!now || now.x !== pos.x || now.y !== pos.y) {
          next[nodeId] = pos;
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [building?.id, data?.floor]);

  const saveFloorPositionWithRetry = useCallback(async (nodeId, table, x, y) => {
    if (!building?.id || !nodeId || !table) return;
    for (let attempt = 0; attempt <= SAVE_RETRY_DELAYS.length; attempt++) {
      try {
        await api.saveFloorPosition({ building_id: building.id, node_id: nodeId, table_name: table, x: Math.round(x), y: Math.round(y) });
        removePendingSave(building.id, nodeId);
        return;
      } catch (e) {
        console.error(`Floor save failed for ${nodeId}, attempt ${attempt + 1}`, e);
        if (attempt < SAVE_RETRY_DELAYS.length) {
          await new Promise((resolve) => setTimeout(resolve, SAVE_RETRY_DELAYS[attempt]));
        }
      }
    }
    addPendingSave(building.id, nodeId, table, x, y);
  }, [building]);

  const persistFloor = useCallback(async (nodeId, table, x, y) => {
    if (!building?.id || !nodeId || !table) return;
    setStoredLayout(building.id, nodeId, x, y);
    await saveFloorPositionWithRetry(nodeId, table, x, y);
  }, [building, saveFloorPositionWithRetry]);

  useEffect(() => {
    if (!building?.id) return;
    const pending = getPendingFloorSaves()[building.id] || {};
    Object.entries(pending).forEach(([nodeId, { table, x, y }]) => {
      saveFloorPositionWithRetry(nodeId, table, x, y);
    });
  }, [building?.id, saveFloorPositionWithRetry]);

  useEffect(() => {
    if (!dragState) return undefined;

    const handleMove = (event) => {
      event.preventDefault();
      const { nodeId, originX, originY, startX, startY, isDragging } = dragState;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      const distance = Math.sqrt(dx * dx + dy * dy);
      if (!isDragging && distance < 2) return;

      setDragState((prev) => ({
        ...prev,
        isDragging: true,
      }));

      const x = Math.max(0, originX + dx);
      const y = Math.max(0, originY + dy);
      setLayout((prev) => ({
        ...prev,
        [nodeId]: { x, y },
      }));

      const now = Date.now();
      if (!lastLocalSaveRef.current || now - lastLocalSaveRef.current > 250) {
        setStoredLayout(building?.id, nodeId, x, y);
        lastLocalSaveRef.current = now;
      }
    };

    const handleUp = async (event) => {
      const { nodeId, table, originX, originY, startX, startY, isDragging } = dragState;
      const dx = event?.clientX ? event.clientX - startX : 0;
      const dy = event?.clientY ? event.clientY - startY : 0;
      const x = Math.max(0, originX + dx);
      const y = Math.max(0, originY + dy);
      setDragState(null);
      if (isDragging) {
        setLayout((prev) => ({
          ...prev,
          [nodeId]: { x, y },
        }));
        setStoredLayout(building?.id, nodeId, x, y);
        await persistFloor(nodeId, table, x, y);
      }
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);

    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
    };
  }, [dragState, persistFloor, building?.id]);

  const notify = (message, type = "success") =>
    window.dispatchEvent(new CustomEvent("silencio:notify", { detail: { message, type } }));

  const confirmSnooze = async (node, minutes, reason) => {
    setSnoozing(true);
    setSnoozeError("");
    try {
      await api.snoozeDevice(node.id, minutes, reason);
      setSnoozeTarget(null);
      refresh();
      notify(`${node.table} snoozed for ${minutes} min.`);
    } catch (e) {
      setSnoozeError(e.message);
    } finally {
      setSnoozing(false);
    }
  };

  const resume = async (node) => {
    try {
      await api.resumeDevice(node.id);
      refresh();
      notify(`${node.table} alerts resumed.`);
    } catch (e) {
      notify(e.message, "error");
    }
  };

  const resolvePosition = (node, index) => {
    const candidate = layout[node.id] || data.floor?.[node.id];
    if (candidate && typeof candidate.x === "number" && typeof candidate.y === "number") {
      return candidate;
    }
    return {
      x: 100 + (index % 4) * 160,
      y: 100 + Math.floor(index / 4) * 150,
    };
  };

  const handlePointerDown = (event, nodeId, table) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startY = event.clientY;
    const origin = resolvePosition({ id: nodeId, table }, 0);
    setDragState({ nodeId, table, startX, startY, originX: origin.x, originY: origin.y, isDragging: false });
  };

  // A building with two floors would otherwise draw both levels' tables on the
  // same plan, overlapping, with nothing to tell them apart. Only B8 has that
  // today, but the map has to be right for it before sensors go in there.
  const floors = data?.floors || [];
  // Disabled tables are out of service by choice; leaving them on the map as
  // grey "offline" tiles reads as a broken sensor.
  const allNodes = (data?.nodes || []).filter((n) => !n.disabled);

  // Tables that have not been assigned a floor still have to appear somewhere,
  // or registering a device would make it vanish from the map. They show on
  // every floor until someone places them.
  const nodes = shownFloor
    ? allNodes.filter((n) => !n.floorId || String(n.floorId) === String(shownFloor))
    : allNodes;
  const unplaced = floors.length > 1 ? allNodes.filter((n) => !n.floorId).length : 0;

  const selNode = nodes.find((n) => n.id === sel);

  const renderNodes = nodes.map((node, index) => {
    const basePos = resolvePosition(node, index);
    return {
      ...node,
      pos: {
        x: basePos.x,
        y: basePos.y,
      },
    };
  });

  // Zone regions, derived rather than drawn.
  //
  // A zone has no geometry anywhere in the data model - it is just a name on
  // each device - so the region is the bounding box of the tables that belong
  // to it. That has two consequences worth the trade: nobody has to draw a
  // floor plan, and the regions follow the tables as they are dragged, so the
  // map can never disagree with the layout it is drawn from.
  //
  // The alternative was a stored floor-plan image per floor. That is more
  // faithful to a real building, but it needs an image that does not exist yet
  // and would go stale the moment furniture moved.
  const zoneRegions = (() => {
    const byZone = new Map();
    for (const node of renderNodes) {
      const zone = node.zone || "Unassigned";
      if (!byZone.has(zone)) byZone.set(zone, []);
      byZone.get(zone).push(node);
    }
    return [...byZone.entries()].map(([zone, members]) => {
      const xs = members.map((n) => n.pos.x);
      const ys = members.map((n) => n.pos.y);
      // Clamped at 0 so a table dragged to the very edge does not push its
      // region off the plan and clip the label with it.
      const x = Math.max(0, Math.min(...xs) - ZONE_PAD);
      const y = Math.max(0, Math.min(...ys) - ZONE_PAD - ZONE_LABEL_H);
      return {
        zone,
        x,
        y,
        w: Math.max(...xs) + TILE_W + ZONE_PAD - x,
        h: Math.max(...ys) + TILE_H + ZONE_PAD - y,
        tables: members.length,
        // A zone reads as "in violation" when any table in it is, which is the
        // question a librarian crossing the room is actually asking.
        alerting: members.some((n) => statusOf(n, threshold) === "violation"),
      };
    });
  })();

  if (loading || !building || !data) {
    return (
      <DashboardLayout>
        <div style={{ padding: 24, color: T.inkSoft }}>Loading floor map…</div>
        {error && <div style={{ padding: 24, color: T.red }}>{error}</div>}
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <style>{`
        @keyframes fadeOnly { from { opacity: 0; } to { opacity: 1; } }
        @keyframes slideInRight { from { opacity: 0; transform: translateX(12px); } to { opacity: 1; transform: none; } }
        @keyframes scrollWave { from { transform: translateX(0); } to { transform: translateX(-50%); } }
        @keyframes violationPulse {
          0%, 100% { box-shadow: 0 0 20px rgba(255, 77, 79, 0.30); }
          50%      { box-shadow: 0 0 28px rgba(255, 77, 79, 0.55); }
        }
        @keyframes dotPulse {
          0%, 100% { opacity: .55; transform: scale(1); }
          50%      { opacity: 1;   transform: scale(1.25); }
        }
        @keyframes eq { 0%,100% { transform: scaleY(0.4); } 50% { transform: scaleY(1); } }

        .fm-page { animation: fadeOnly .5s ease both; position: relative; }

        .fm-tile {
          transition: transform .15s ease, border-color .15s ease, box-shadow .2s ease;
        }
        .fm-tile:hover:not(.fm-selected) {
          transform: translateY(-2px);
          border-color: rgba(255, 212, 0, 0.5);
          box-shadow: 0 6px 18px rgba(0, 0, 0, 0.4);
        }
        .fm-tile.fm-violation {
          animation: violationPulse 2.4s ease-in-out infinite;
        }
        .fm-selected {
          box-shadow: 0 0 0 2px ${T.yellow}, 0 0 22px rgba(255, 212, 0, 0.35) !important;
          transform: translateY(-2px);
        }
        .fm-detail { animation: slideInRight .28s ease both; }
        .fm-close { transition: color .15s ease, transform .15s ease; }
        .fm-close:hover { color: ${T.ink}; transform: scale(1.1); }
        .fm-dot { animation: dotPulse 1.8s ease-in-out infinite; }

        .fm-wave-wrap {
          position: fixed; left: 236px; right: 0; bottom: 0; height: 90px;
          pointer-events: none; overflow: hidden; opacity: .25; z-index: 0;
        }
        .fm-wave-track {
          width: 200%; height: 100%;
          animation: scrollWave 32s linear infinite;
          filter: drop-shadow(0 0 6px rgba(255, 212, 0, 1))
                  drop-shadow(0 0 16px rgba(255, 212, 0, 0.6))
                  drop-shadow(0 0 28px rgba(255, 212, 0, 0.3));
        }
        .fm-content { position: relative; z-index: 1; }

        .fm-eq { display: inline-flex; align-items: flex-end; gap: 2px; height: 11px; }
        .fm-eq span {
          display: inline-block; width: 2px; height: 100%;
          background: currentColor; border-radius: 1px;
          transform-origin: bottom; animation: eq 1.2s ease-in-out infinite;
        }
        .fm-eq span:nth-child(2) { animation-delay: .15s; }
        .fm-eq span:nth-child(3) { animation-delay: .30s; }
        .fm-eq span:nth-child(4) { animation-delay: .45s; }
      `}</style>

      <div className="fm-wave-wrap">
        <svg className="fm-wave-track" viewBox="0 0 1200 60" preserveAspectRatio="none">
          <path
            d="M0 30 Q 75 5, 150 30 T 300 30 T 450 30 T 600 30 T 750 30 T 900 30 T 1050 30 T 1200 30"
            fill="none" stroke={T.yellow} strokeWidth="1.2" strokeLinecap="round"
          />
        </svg>
      </div>

      <div className="fm-page fm-content">
        <CustomTopBar buildingName={building.name} />

        <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 16, position: "relative" }}>
          <div style={{
            background: T.card, borderRadius: 20, padding: 26,
            border: `1px solid ${T.line}`
          }}>
            {/* Legend with EQ chips */}
            <div style={{ display: "flex", gap: 18, marginBottom: 18, flexWrap: "wrap" }}>
              {["quiet", "moderate", "violation", "pending", "offline"].map((s) => (
                <span key={s} style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 13, color: T.inkSoft }}>
                  <span className="fm-eq" style={{ color: STATUS_META[s].color }}>
                    <span /><span /><span /><span />
                  </span>
                  {STATUS_META[s].label}
                </span>
              ))}
            </div>

            {/* Only worth showing when there is a choice to make. A building
                with a single floor gets the map it always had. */}
            {floors.length > 1 && (
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 18, flexWrap: "wrap" }}>
                {floors.map((f) => {
                  const isActive = String(f.id) === String(shownFloor);
                  const count = allNodes.filter((n) => String(n.floorId) === String(f.id)).length;
                  return (
                    <button key={f.id} onClick={() => { setActiveFloor(String(f.id)); setSel(null); }}
                      style={{
                        background: isActive ? T.yellow : T.bg2,
                        color: isActive ? T.bg : T.inkSoft,
                        border: `1px solid ${isActive ? T.yellow : T.line2}`,
                        borderRadius: 999, padding: "7px 15px", fontSize: 13,
                        fontWeight: isActive ? 700 : 500, cursor: "pointer",
                      }}>
                      {f.name}
                      <span style={{ opacity: .7, marginLeft: 7, fontSize: 12 }}>{count}</span>
                    </button>
                  );
                })}
                {unplaced > 0 && (
                  <span style={{ fontSize: 12, color: T.inkFaint, marginLeft: 4 }}>
                    {unplaced} table{unplaced === 1 ? "" : "s"} not assigned to a floor — shown on every floor
                    until you set one in Devices.
                  </span>
                )}
              </div>
            )}

            <div style={{
              background: T.bg2,
              // A faint tile grid, so the plan reads as a floor rather than as
              // an empty panel. Deliberately low contrast: it is a surface, not
              // information, and must never compete with the table tiles.
              backgroundImage:
                `linear-gradient(${T.line} 1px, transparent 1px),` +
                `linear-gradient(90deg, ${T.line} 1px, transparent 1px)`,
              backgroundSize: "48px 48px",
              backgroundPosition: "-1px -1px",
              borderRadius: 16, padding: 18,
              border: `1px solid ${T.line2}`, position: "relative", minHeight: 600,
              overflow: "hidden" }}>

              {/* Zone regions sit under the tables. Drawn before them in source
                  order rather than with z-index, so dragging a table always
                  lifts it above its zone without any stacking context to fight. */}
              {zoneRegions.map((z) => (
                <div key={z.zone} aria-hidden="true" style={{
                  position: "absolute", left: z.x, top: z.y, width: z.w, height: z.h,
                  borderRadius: 18,
                  border: `1px solid ${z.alerting ? "rgba(255,77,79,.38)" : T.line2}`,
                  background: z.alerting ? "rgba(255,77,79,.05)" : "rgba(255,255,255,.015)",
                  pointerEvents: "none",
                  transition: "border-color .4s ease, background-color .4s ease",
                }}>
                  <div style={{
                    position: "absolute", top: 6, left: 14,
                    fontSize: 10.5, letterSpacing: ".14em", textTransform: "uppercase",
                    fontWeight: 600,
                    color: z.alerting ? T.red : T.inkFaint,
                    whiteSpace: "nowrap",
                  }}>
                    {z.zone}
                    <span style={{ opacity: .55, marginLeft: 8, letterSpacing: 0 }}>
                      {z.tables} table{z.tables === 1 ? "" : "s"}
                    </span>
                  </div>
                </div>
              ))}

              {/* An empty plan used to render as a blank grey rectangle, which
                  reads as a broken page rather than as a building with no
                  sensors in it yet. Say which of the two it is. */}
              {renderNodes.length === 0 && (
                <div style={{
                  position: "absolute", inset: 0, display: "flex", flexDirection: "column",
                  alignItems: "center", justifyContent: "center", gap: 8, textAlign: "center", padding: 24,
                }}>
                  <div style={{ fontSize: 15, color: T.inkSoft, fontWeight: 600 }}>
                    {allNodes.length === 0
                      ? `No tables registered in ${building.name}`
                      : `No tables on this floor`}
                  </div>
                  <div style={{ fontSize: 13, color: T.inkFaint, maxWidth: 380, lineHeight: 1.5 }}>
                    {allNodes.length === 0
                      ? "Register a table unit in Devices and it will appear here, ready to be dragged into place."
                      : `${allNodes.length} table${allNodes.length === 1 ? " is" : "s are"} registered in this building but assigned to another floor.`}
                  </div>
                </div>
              )}

              {renderNodes.map((n) => {
                const pos = n.pos;
                const x = pos.x;
                const y = pos.y;
                const st = statusOf(n, threshold); const m = STATUS_META[st];
                const isSel = sel === n.id;
                return (
                  <button key={n.id}
                    onClick={() => setSel(isSel ? null : n.id)}
                    onPointerDown={(event) => handlePointerDown(event, n.id, n.table)}
                    className={`fm-tile${st === "violation" ? " fm-violation" : ""}${isSel ? " fm-selected" : ""}`}
                    style={{
                      position: "absolute", left: x, top: y, width: TILE_W, height: TILE_H,
                      borderRadius: 14, cursor: dragState?.table === n.table ? "grabbing" : "grab", textAlign: "left", padding: 14,
                      background: n.online ? "#1a1a1f" : "#161619",
                      border: `${st === "violation" ? 2 : 1.3}px solid ${m.color}`,
                      color: T.ink,
                      userSelect: "none",
                    }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ width: 10, height: 10, borderRadius: "50%", background: m.color }} />
                      <span style={{ fontWeight: 700, fontFamily: "Space Grotesk" }}>{n.table}</span>
                    </div>
                    <div style={{ fontSize: 24, fontWeight: 700, color: m.color, fontFamily: "Space Grotesk", marginTop: 8 }}>
                      {n.online ? formatDba(n.dba) : "—"}
                    </div>
                    <div style={{ fontSize: 10, color: T.inkFaint }}>{n.online ? "dBA" : "offline"}</div>
                  </button>
                );
              })}
            </div>
            <p style={{ fontSize: 12, color: T.inkFaint, marginTop: 12, textAlign: "center" }}>
              Click any table to inspect live readings
            </p>
          </div>

          {selNode && (
            <div className="fm-detail" style={{
              position: "absolute",
              right: 26,
              top: 26,
              width: 320,
              background: T.card,
              borderRadius: 20,
              padding: 22,
              border: `1px solid ${T.line}`,
              boxShadow: "0 22px 60px rgba(0,0,0,0.35)",
              zIndex: 20,
            }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <h3 style={{ fontSize: 20, fontWeight: 700, fontFamily: "Space Grotesk" }}>{selNode.table}</h3>
                <button className="fm-close" onClick={() => setSel(null)}
                  style={{ color: T.inkFaint, fontSize: 22, background: "none", border: "none", cursor: "pointer" }}>×</button>
              </div>
              <div style={{ fontSize: 13, color: T.inkSoft, marginBottom: 14 }}>{selNode.zone} · {selNode.id}</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <Stat label="Current" value={selNode.online ? formatDba(selNode.dba) : "—"} unit="dBA" color={STATUS_META[statusOf(selNode, threshold)].color} />
                <Stat label="Last seen" value={fmtLastSeen(selNode.lastSeen)} color={selNode.online ? T.green : T.inkFaint} />
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 10 }}>
                <Stat label="Raw ADC" value={selNode.rawAdc ?? "—"} unit="" color={T.inkSoft} />
                <Stat label="Moving average" value={selNode.rmsDba ?? "—"} unit="dBA" color={T.inkSoft} />
              </div>
              <div style={{ fontSize: 11, color: T.inkFaint, marginTop: 12 }}>
                {selNode.readingAt ? `Last sensor reading: ${new Date(selNode.readingAt).toLocaleTimeString()}` : "No sensor reading received yet"}
              </div>

              {/* The map answers "which table?", so it has to be able to act on
                  the answer. Without these, seeing a red table here meant
                  leaving for the Live Monitor, finding the same table in a list,
                  and acting there — the page that locates the problem could do
                  nothing about it. */}
              <div style={{ marginTop: 18, paddingTop: 16, borderTop: `1px solid ${T.line}` }}>
                {snoozeTarget === selNode.id ? (
                  <SnoozeForm
                    table={selNode.table}
                    busy={snoozing}
                    error={snoozeError}
                    onCancel={() => { setSnoozeTarget(null); setSnoozeError(""); }}
                    onConfirm={(minutes, reason) => confirmSnooze(selNode, minutes, reason)}
                  />
                ) : selNode.snoozed ? (
                  <div>
                    <div style={{ fontSize: 12, color: T.amber, marginBottom: 10, lineHeight: 1.5 }}>
                      Alerts paused{selNode.snoozeReason ? ` — ${selNode.snoozeReason}` : ""}
                      {selNode.snoozedBy ? ` (${selNode.snoozedBy})` : ""}
                    </div>
                    <button onClick={() => resume(selNode)} style={actionBtn(T.green)}>
                      Resume alerts
                    </button>
                  </div>
                ) : (
                  <button onClick={() => { setSnoozeTarget(selNode.id); setSnoozeError(""); }}
                    style={actionBtn(T.inkSoft)}>
                    Snooze this table
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </DashboardLayout>
  );
}

function CustomTopBar({ buildingName }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 26 }}>
      <div>
        <h1 style={{ fontSize: 27, fontWeight: 700, letterSpacing: "-.5px", color: T.ink, fontFamily: "Space Grotesk, sans-serif" }}>Floor Map</h1>
        <p style={{ color: T.inkSoft, fontSize: 14, marginTop: 4 }}>Live acoustic monitoring · {buildingName}</p>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <BuildingSelector />
        <LiveStatus />
      </div>
    </div>
  );
}

function Stat({ label, value, unit, color }) {
  return (
    <div style={{ background: T.bg2, borderRadius: 12, padding: "12px 14px" }}>
      <div style={{ fontSize: 11, color: T.inkFaint }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 700, color, fontFamily: "Space Grotesk" }}>
        {value}<span style={{ fontSize: 12 }}> {unit}</span>
      </div>
    </div>
  );
}