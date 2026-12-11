import { useEffect, useMemo, useState } from "react";
import DashboardLayout, { LiveStatus } from "../components/DashboardLayout";
import BuildingSelector from "../components/BuildingSelector";
import { useBuilding } from "../context/BuildingContext";
import { T } from "../theme/tokens";
import { fmtLastSeen, fmtDuration } from "../lib/format";
import ZoneCoordinators from "../components/ZoneCoordinators";
import { api } from "../lib/api";

// A cased, battery-powered unit has no serial cable, so this line is the only
// sign of how well it is working. Link = share of the readings it should have
// sent in the last 5 minutes (one every ~1.1 s) that reached the server; Mic =
// whether the values move at all (a stuck or unpowered mic barely does).
const EXPECTED_READINGS_5M = 270;
function DeviceHealth({ n }) {
  if (n.disabled || !n.online || !n.readings_5m) return null;
  const link = Math.min(100, Math.round((100 * n.readings_5m) / EXPECTED_READINGS_5M));
  const linkColor = link >= 70 ? T.green : link >= 40 ? T.yellow : T.red;
  const sd = n.raw_sd_5m == null ? null : Number(n.raw_sd_5m);
  const micStuck = sd !== null && n.readings_5m >= 30 && sd < 5;
  return (
    <span style={{ display: "block", fontSize: 11, fontWeight: 400, marginTop: 2, color: T.inkFaint }}
      title="Last 5 minutes. Link: readings that reached the server. Mic: whether the sound level varies.">
      link <span style={{ color: linkColor, fontWeight: 600 }}>{link}%</span>
      {" · "}mic{" "}
      <span style={{ color: micStuck ? T.red : T.green, fontWeight: 600 }}>
        {micStuck ? "stuck - check wiring" : "OK"}
      </span>
    </span>
  );
}

export default function Devices() {
  const { building, buildings, loading: buildingsLoading } = useBuilding();
  const [devices, setDevices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [togglingId, setTogglingId] = useState(null);
  const [newNodeId, setNewNodeId] = useState("");
  const [newTable, setNewTable] = useState("T-01");
  const [newZone, setNewZone] = useState("");
  const [newDisabled, setNewDisabled] = useState(false);
  const [newBuildingId, setNewBuildingId] = useState("");
  const [newFloorId, setNewFloorId] = useState("");
  const [newNotes, setNewNotes] = useState("");
  const [floors, setFloors] = useState([]);
  // The id the server would assign, shown while adding so it is visible before
  // saving rather than appearing afterwards.
  const [suggestedId, setSuggestedId] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { devices: nextDevices } = await api.listDevices();
        if (!alive) return;
        setDevices(nextDevices);
        setError("");
      } catch (e) {
        if (!alive) return;
        setError(e.message);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    api.listFloors().then(({ floors: f }) => setFloors(f)).catch(() => {});
  }, []);

  // Ask the server what the next id would be for the chosen building, so the
  // form shows the real value rather than guessing at one that might collide.
  useEffect(() => {
    if (!showAdd || editingId) return;
    const b = newBuildingId || building?.id;
    if (!b) return;
    let alive = true;
    api.nextNodeId(b)
      .then(({ node_id }) => { if (alive) setSuggestedId(node_id); })
      .catch(() => { if (alive) setSuggestedId(""); });
    return () => { alive = false; };
  }, [showAdd, editingId, newBuildingId, building?.id, devices.length]);

  const visibleDevices = useMemo(
    () => devices.filter((d) => d.building_id === building?.id),
    [devices, building?.id]
  );

  const buildingFloors = useMemo(
    () => floors.filter((f) => f.building_id === (newBuildingId || building?.id)),
    [floors, newBuildingId, building?.id]
  );

  const resetForm = () => {
    setNewNodeId("");
    setNewTable("T-01");
    setNewZone("");
    setNewDisabled(false);
    setNewBuildingId(building?.id || "B1");
    setNewFloorId("");
    setNewNotes("");
  };

  const refreshDashboard = () => {
    window.dispatchEvent(new CustomEvent("silencio:dashboard-refresh"));
  };

  const openAdd = () => {
    setEditingId(null);
    resetForm();
    setShowAdd(true);
  };

  const openEdit = (device) => {
    setEditingId(device.id);
    setNewNodeId(device.node_id || "");
    setNewTable(device.table_name || "T-01");
    setNewZone(device.zone || "");
    setNewDisabled(device.disabled === true);
    setNewBuildingId(device.building_id || building?.id || "B1");
    setNewFloorId(device.floor_id ? String(device.floor_id) : "");
    setNewNotes(device.notes || "");
    setShowAdd(true);
  };

  const handleSaveDevice = async () => {
    // node_id is no longer required when adding: the server assigns the next one
    // in sequence for the building. It is still sent when editing, and when
    // registering a unit that already has an id flashed into it.
    if (!newTable.trim() || !newZone.trim() || (editingId && !newNodeId.trim())) {
      setAddError("Table and zone are required.");
      return;
    }
    setAddError("");
    setAdding(true);
    try {
      const payload = {
        table_name: newTable.trim(),
        zone: newZone.trim(),
        building_id: newBuildingId || building?.id || "B1",
        disabled: !!newDisabled,
        floor_id: newFloorId || null,
        notes: newNotes.trim(),
      };
      if (newNodeId.trim()) payload.node_id = newNodeId.trim();

      if (editingId) {
        await api.updateDevice(editingId, payload);
      } else {
        await api.createDevice(payload);
      }

      const { devices: nextDevices } = await api.listDevices();
      setDevices(nextDevices);
      refreshDashboard();
      window.dispatchEvent(new CustomEvent("silencio:admin-refresh"));
      resetForm();
      setEditingId(null);
      setShowAdd(false);
    } catch (e) {
      setAddError(e.message);
    } finally {
      setAdding(false);
    }
  };

  // Toggles the administrative flag only. `online` is deliberately not sent:
  // whether a node is reporting is a fact the hardware establishes, not a
  // setting an admin can assert. Sending it here let the dashboard mark a dead
  // sensor as online.
  const handleToggleDisabled = async (device) => {
    setTogglingId(device.id);
    try {
      await api.updateDevice(device.id, {
        node_id: device.node_id,
        table_name: device.table_name,
        zone: device.zone,
        building_id: device.building_id,
        disabled: device.disabled !== true,
      });
      const { devices: nextDevices } = await api.listDevices();
      setDevices(nextDevices);
      refreshDashboard();
    } catch (e) {
      setError(e.message);
    } finally {
      setTogglingId(null);
    }
  };

  const handleDeleteDevice = async (device) => {
    const confirmed = window.confirm(`Delete device ${device.node_id} (${device.table_name})? This cannot be undone.`);
    if (!confirmed) return;
    try {
      await api.deleteDevice(device.id);
      const { devices: nextDevices } = await api.listDevices();
      setDevices(nextDevices);
      refreshDashboard();
      window.dispatchEvent(new CustomEvent("silencio:admin-refresh"));
    } catch (e) {
      setError(e.message);
    }
  };

  if (loading || !building) {
    return (
      <DashboardLayout>
        <div style={{ padding: 24, color: T.inkSoft }}>Loading devices…</div>
        {error && <div style={{ padding: 24, color: T.red }}>{error}</div>}
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <style>{`
        @keyframes fadeOnly { from { opacity: 0; } to { opacity: 1; } }
        @keyframes scrollWave { from { transform: translateX(0); } to { transform: translateX(-50%); } }
        @keyframes slideUp { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
        @keyframes growBar { from { width: 0; } }
        @keyframes dotPulse {
          0%, 100% { opacity: .55; transform: scale(1); }
          50%      { opacity: 1;   transform: scale(1.25); }
        }
        @keyframes statusPulse {
          0%, 100% { opacity: 1; }
          50%      { opacity: .55; }
        }

        .dv-page { animation: fadeOnly .5s ease both; position: relative; }
        .dv-card { animation: fadeOnly .45s ease both; animation-delay: .08s; }

        .dv-rows > * { animation: slideUp .35s ease both; }
        .dv-rows > *:nth-child(1) { animation-delay: .12s; }
        .dv-rows > *:nth-child(2) { animation-delay: .16s; }
        .dv-rows > *:nth-child(3) { animation-delay: .20s; }
        .dv-rows > *:nth-child(4) { animation-delay: .24s; }
        .dv-rows > *:nth-child(5) { animation-delay: .28s; }
        .dv-rows > *:nth-child(6) { animation-delay: .32s; }
        .dv-rows > *:nth-child(7) { animation-delay: .36s; }
        .dv-rows > *:nth-child(8) { animation-delay: .40s; }
        .dv-rows > *:nth-child(9) { animation-delay: .44s; }
        .dv-rows > *:nth-child(10) { animation-delay: .48s; }
        .dv-rows > *:nth-child(11) { animation-delay: .52s; }
        .dv-rows > *:nth-child(12) { animation-delay: .56s; }

        .dv-row {
          transition: background .15s ease;
        }
        .dv-row:hover { background: rgba(255, 212, 0, 0.04); }

        .dv-bat-fill {
          animation: growBar .8s cubic-bezier(.2,.7,.3,1) both;
          transition: width .4s ease;
        }
        .dv-status-dot.online { animation: dotPulse 2.2s ease-in-out infinite; }
        .dv-status-dot.offline { animation: statusPulse 2.5s ease-in-out infinite; }
        .dv-dot { animation: dotPulse 1.8s ease-in-out infinite; }

        .dv-wave-wrap {
          position: fixed; left: 236px; right: 0; bottom: 0; height: 90px;
          pointer-events: none; overflow: hidden; opacity: .25; z-index: 0;
        }
        .dv-wave-track {
          width: 200%; height: 100%;
          animation: scrollWave 32s linear infinite;
          filter: drop-shadow(0 0 6px rgba(255, 212, 0, 1))
                  drop-shadow(0 0 16px rgba(255, 212, 0, 0.6))
                  drop-shadow(0 0 28px rgba(255, 212, 0, 0.3));
        }
        .dv-content { position: relative; z-index: 1; }

        .dv-add-btn {
          transition: transform .15s ease, box-shadow .2s ease, background .15s ease;
        }
        .dv-add-btn:hover {
          transform: translateY(-1px);
          box-shadow: 0 6px 22px rgba(255, 212, 0, .28);
        }

        .dv-add-panel {
          animation: slideUp .18s ease both;
        }
        .dv-input:focus {
          border-color: ${T.yellow};
          box-shadow: 0 0 0 3px rgba(255, 212, 0, .15);
          background: #17171B;
          outline: none;
        }
      `}</style>

      <div className="dv-wave-wrap">
        <svg className="dv-wave-track" viewBox="0 0 1200 60" preserveAspectRatio="none">
          <path
            d="M0 30 Q 75 5, 150 30 T 300 30 T 450 30 T 600 30 T 750 30 T 900 30 T 1050 30 T 1200 30"
            fill="none" stroke={T.yellow} strokeWidth="1.2" strokeLinecap="round"
          />
        </svg>
      </div>

      <div className="dv-page dv-content" key={building.id}>
        <CustomTopBar
          online={visibleDevices.filter(n => n.online).length}
          total={visibleDevices.length}
          buildingName={building.name}
        />

        {error && (
          <div style={{
            marginBottom: 14, padding: "10px 16px", borderRadius: 12,
            border: "1px solid rgba(255, 77, 79, 0.45)", background: "rgba(255, 77, 79, 0.1)",
            color: T.red, fontSize: 13, fontWeight: 600,
            display: "flex", justifyContent: "space-between", alignItems: "center",
          }}>
            <span>{error}</span>
            <button onClick={() => setError("")} style={{ background: "none", border: "none", color: T.red, cursor: "pointer", fontWeight: 800 }}>Ã—</button>
          </div>
        )}

        <ZoneCoordinators buildingId={building.id} />

        <div className="dv-card" style={{
          background: T.card, borderRadius: 20, padding: 0,
          border: `1px solid ${T.line}`, overflow: "hidden"
        }}>
          <div style={{
            display: "grid", gridTemplateColumns: "1fr 1fr 1.4fr 1.4fr 1fr 1fr auto",
            padding: "14px 22px", borderBottom: `1px solid ${T.line}`,
            fontSize: 11, color: T.inkFaint, fontWeight: 600, letterSpacing: "0.5px",
            background: T.bg2,
          }}>
            <span>NODE</span><span>TABLE</span><span>ZONE</span><span>READINGS</span><span>LAST SEEN</span><span>STATUS</span><span>ACTION</span>
          </div>
          <div className="dv-rows">
            {visibleDevices.length === 0 ? (
              <div style={{
                padding: 40, textAlign: "center", color: T.inkFaint, fontSize: 14,
              }}>
                No devices deployed in {building.name}
              </div>
            ) : (
              visibleDevices.map((n, i) => (
                <div key={n.id} className="dv-row" style={{
                  display: "grid", gridTemplateColumns: "1fr 1fr 1.4fr 1.4fr 1fr 1fr auto",
                  padding: "15px 22px",
                  borderBottom: i < visibleDevices.length - 1 ? `1px solid ${T.line}` : "none",
                  fontSize: 14, alignItems: "center",
                }}>
                  <span style={{ fontWeight: 600 }}>
                    {n.node_id}
                    {n.created_by && (
                      <span style={{ display: "block", fontSize: 11, color: T.inkFaint, fontWeight: 400, marginTop: 2 }}>
                        by {n.created_by.split("@")[0]}
                      </span>
                    )}
                  </span>
                  <span>{n.table_name}</span>
                  <span style={{ color: T.inkSoft, fontSize: 13 }}>
                    {n.zone}
                    <span style={{ display: "block", fontSize: 11, color: T.inkFaint, marginTop: 2 }}>
                      {n.floor_name ? `${n.floor_name}` : "no floor assigned"}
                    </span>
                  </span>
                  <span style={{ fontSize: 13, fontWeight: 600, color: n.readings > 0 ? T.ink : T.inkFaint }}>
                    {n.readings > 0 ? Number(n.readings).toLocaleString() : "never reported"}
                    <DeviceHealth n={n} />
                  </span>
                  <span style={{ color: T.inkSoft, fontSize: 13 }}>{fmtLastSeen(n.last_seen)}</span>
                  <span style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 13, fontWeight: 600, color: n.disabled ? T.yellow : n.online ? T.green : T.inkFaint }}>
                    <span className={`dv-status-dot ${n.disabled ? "offline" : n.online ? "online" : "offline"}`}
                      style={{ width: 8, height: 8, borderRadius: "50%", background: n.disabled ? T.yellow : n.online ? T.green : T.off, display: "inline-block" }} />
                    <span>
                      {n.disabled ? "Disabled" : n.online ? "Online" : "Offline"}
                      {/* Battery run time, measured by the server from when the
                          unit started and stopped reporting (it cannot read its
                          own 18650). While running: how long so far. Once it
                          has gone quiet: how long the last run lasted. */}
                      {!n.disabled && n.power_on_at && (
                        <span style={{ display: "block", fontSize: 11, color: T.inkFaint, fontWeight: 400, marginTop: 2 }}>
                          {n.online ? "running" : "last run"} {fmtDuration(n.run_seconds)}
                        </span>
                      )}
                      {!n.disabled && !n.power_on_at && n.last_run_seconds != null && (
                        <span style={{ display: "block", fontSize: 11, color: T.inkFaint, fontWeight: 400, marginTop: 2 }}>
                          last run {fmtDuration(n.last_run_seconds)}
                        </span>
                      )}
                      {/* Measured battery, from units with an ADS1115. Shown
                          only while fresh: an old voltage is not today's charge. */}
                      {n.battery_fresh && n.battery_mv && (
                        <span style={{ display: "block", fontSize: 11, fontWeight: 600, marginTop: 2,
                          color: n.battery <= 20 ? T.red : n.battery <= 40 ? T.yellow : T.inkSoft }}
                          title="Measured battery voltage; % is approximate for an 18650">
                          battery {n.battery}% · {(n.battery_mv / 1000).toFixed(2)} V
                        </span>
                      )}
                    </span>
                  </span>
                  <div style={{ display: "flex", gap: 8, justifySelf: "end" }}>
                    {/* Reflects the administrative flag only.
                        It used to read `n.disabled || !n.online`, which merged
                        two different things: "an admin switched this off" and
                        "the hardware is not reporting right now". The click only
                        ever toggled `disabled`, so on a device that was simply
                        unplugged the button said "Turn on" and disabled it —
                        the opposite of what it offered. Whether a node is
                        actually reporting is shown in the status column and is
                        not something this button can change. */}
                    <button
                      onClick={() => handleToggleDisabled(n)}
                      disabled={togglingId === n.id}
                      title={n.disabled
                        ? "Include this table in monitoring again"
                        : "Stop alerting on this table. It stays registered and keeps its history."}
                      style={{
                        padding: "6px 10px", borderRadius: 10,
                        border: `1px solid ${n.disabled ? "rgba(38, 194, 129, 0.45)" : "rgba(255, 212, 0, 0.4)"}`,
                        background: n.disabled ? "rgba(38, 194, 129, 0.12)" : "rgba(255, 212, 0, 0.1)",
                        color: n.disabled ? T.green : T.yellow,
                        cursor: togglingId === n.id ? "wait" : "pointer",
                        opacity: togglingId === n.id ? 0.6 : 1,
                        fontSize: 12, fontWeight: 700, minWidth: 66,
                      }}>
                      {togglingId === n.id ? "…" : n.disabled ? "Enable" : "Disable"}
                    </button>
                    <button onClick={() => openEdit(n)} style={{
                      padding: "6px 10px", borderRadius: 10,
                      border: `1px solid ${T.line}`, background: "transparent", color: T.inkSoft,
                      cursor: "pointer", fontSize: 12, fontWeight: 700,
                    }}>
                      Edit
                    </button>
                    <button onClick={() => handleDeleteDevice(n)} style={{
                      padding: "6px 10px", borderRadius: 10,
                      border: `1px solid rgba(255, 77, 79, 0.4)`, background: "rgba(255, 77, 79, 0.12)", color: T.red,
                      cursor: "pointer", fontSize: 12, fontWeight: 700,
                    }}>
                      Delete
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {showAdd && (
          <div className="dv-add-panel" style={{
            position: "fixed",
            left: 256,
            bottom: 84,
            width: 360,
            background: T.card,
            border: `1px solid ${T.line}`,
            borderRadius: 16,
            padding: 16,
            boxShadow: "0 16px 32px rgba(0,0,0,.35)",
            zIndex: 20,
          }}>
            <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 10 }}>{editingId ? "Edit device" : "Add device"}</div>
            <div style={{ display: "grid", gap: 10 }}>
              <div>
                <label style={labelStyle}>
                  NODE ID {!editingId && <span style={{ color: T.inkFaint, fontWeight: 500 }}>— assigned automatically</span>}
                </label>
                <input className="dv-input" value={newNodeId} onChange={(e) => setNewNodeId(e.target.value)}
                  style={inputStyle}
                  placeholder={editingId ? "ND-B8-03" : (suggestedId || "assigned on save")} />
                {!editingId && (
                  <div style={{ fontSize: 11, color: T.inkFaint, marginTop: 5, lineHeight: 1.45 }}>
                    Leave blank to use <strong style={{ color: T.ink }}>{suggestedId || "the next id"}</strong>.
                    Type one only when registering a unit already flashed with its own id —
                    it must match the firmware exactly.
                  </div>
                )}
              </div>
              <div>
                <label style={labelStyle}>TABLE</label>
                <input className="dv-input" value={newTable} onChange={(e) => setNewTable(e.target.value)} style={inputStyle} placeholder="T-03" />
              </div>
              <div>
                <label style={labelStyle}>ZONE</label>
                <input className="dv-input" value={newZone} onChange={(e) => setNewZone(e.target.value)} style={inputStyle} placeholder="Silent Study" />
              </div>
              <div>
                <label style={labelStyle}>ASSIGNED BUILDING</label>
                <select className="dv-input" value={newBuildingId || building.id} onChange={(e) => { setNewBuildingId(e.target.value); setNewFloorId(""); }} style={inputStyle}>
                  {(buildingsLoading ? [] : buildings).map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label style={labelStyle}>FLOOR</label>
                <select className="dv-input" value={newFloorId} onChange={(e) => setNewFloorId(e.target.value)} style={inputStyle}>
                  <option value="">Not assigned</option>
                  {buildingFloors.map((f) => (
                    <option key={f.id} value={f.id}>{f.name} (level {f.level})</option>
                  ))}
                </select>
                {buildingFloors.length === 0 && (
                  <div style={{ fontSize: 11, color: T.inkFaint, marginTop: 5 }}>
                    No floors defined for this building yet — add them on the Locations page.
                  </div>
                )}
              </div>
              <div>
                <label style={labelStyle}>NOTES</label>
                <input className="dv-input" value={newNotes} onChange={(e) => setNewNotes(e.target.value)}
                  style={inputStyle} placeholder="e.g. under the table by the window" />
              </div>
              {/* There is no "Online" checkbox. Whether a node is reporting is
                  something the hardware establishes by sending readings — it is
                  not a property an administrator can assert. The form used to
                  offer one, which let a dead sensor be marked online from the
                  dashboard. */}
              <label style={{ display: "flex", alignItems: "center", gap: 8, color: T.inkSoft, fontSize: 12 }}>
                <input type="checkbox" checked={newDisabled} onChange={(e) => setNewDisabled(e.target.checked)} />
                Disabled — stop alerting on this table (it stays registered and keeps its history)
              </label>
              {addError && <div style={{ color: T.red, fontSize: 13 }}>{addError}</div>}
              <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
                <button onClick={() => { setShowAdd(false); setEditingId(null); setAddError(""); resetForm(); }} className="dv-add-btn" style={{ padding: "10px 14px", borderRadius: 12, border: `1px solid ${T.line2}`, background: "transparent", color: T.inkSoft, fontWeight: 700, cursor: "pointer" }}>Cancel</button>
                <button onClick={handleSaveDevice} disabled={adding} className="dv-add-btn" style={{ padding: "10px 14px", borderRadius: 12, border: "none", background: T.yellow, color: T.bg, fontWeight: 800, cursor: adding ? "wait" : "pointer", opacity: adding ? 0.7 : 1 }}>{editingId ? "Update device" : "Save device"}</button>
              </div>
            </div>
          </div>
        )}

        <button
          className="dv-add-btn"
          onClick={() => {
            if (showAdd) {
              setShowAdd(false);
              setEditingId(null);
              setAddError("");
              resetForm();
            } else {
              openAdd();
            }
          }}
          style={{
            position: "fixed",
            left: 256,
            bottom: 26,
            zIndex: 20,
            padding: "14px 18px",
            borderRadius: 14,
            border: "none",
            background: T.yellow,
            color: T.bg,
            fontWeight: 800,
            fontSize: 14,
            cursor: "pointer",
            boxShadow: "0 8px 22px rgba(255, 212, 0, .22)",
          }}
        >
          {showAdd ? "Close" : "+ Add device"}
        </button>
      </div>
    </DashboardLayout>
  );
}

const labelStyle = {
  display: "block", fontSize: 11, color: "#A1A1AA", fontWeight: 600,
  letterSpacing: "0.4px", marginBottom: 7, fontFamily: "Space Grotesk, sans-serif",
};

const inputStyle = {
  width: "100%", padding: "10px 12px", borderRadius: 11, background: "#141417",
  border: `1.3px solid #323239`, color: "#F4F4F5", fontSize: 14, outline: "none",
  fontFamily: "inherit",
};

function CustomTopBar({ online, total, buildingName }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 26 }}>
      <div>
        <h1 style={{ fontSize: 27, fontWeight: 700, letterSpacing: "-.5px", color: T.ink, fontFamily: "Space Grotesk, sans-serif" }}>Devices</h1>
        <p style={{ color: T.inkSoft, fontSize: 14, marginTop: 4 }}>
          {buildingName} · <span style={{ color: T.green, fontWeight: 600 }}>{online}</span> of {total} online
        </p>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <BuildingSelector />
        <LiveStatus />
      </div>
    </div>
  );
}