import { useCallback, useEffect, useState } from "react";
import DashboardLayout, { SectionTitle, LiveStatus } from "../components/DashboardLayout";
import { useBuilding } from "../context/BuildingContext";
import { T } from "../theme/tokens";
import { api } from "../lib/api";

// Buildings and floors.
//
// Buildings used to be three rows seeded by schema.sql with no way to add,
// rename or remove one, and floors did not exist at all — a table's position
// was a free-text "zone" that nothing validated, so "Silent Study" and
// "Silent study" were different places as far as the database was concerned.
//
// A floor is deliberately light: a name and a level. The level orders them, so
// "Ground" sorts below "Second" regardless of what they are called.

export default function Locations() {
  const { buildings, refresh: refreshBuildings } = useBuilding();
  const [floors, setFloors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const [newBuilding, setNewBuilding] = useState({ id: "", name: "", code: "" });
  const [newFloor, setNewFloor] = useState({ building_id: "", name: "", level: 1 });
  const [editingBuilding, setEditingBuilding] = useState(null);
  const [editingFloor, setEditingFloor] = useState(null);

  const load = useCallback(async () => {
    try {
      const { floors: rows } = await api.listFloors();
      setFloors(rows);
      setError("");
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  // Fetch on mount: state is only set once the request settles.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { load(); }, [load]);

  // The first building until one is picked; derived, not stored by an effect.
  const newFloorBuilding = newFloor.building_id || String(buildings?.[0]?.id || "");

  const run = async (fn) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await load();
      if (refreshBuildings) await refreshBuildings();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const addBuilding = () => run(async () => {
    await api.createBuilding(newBuilding);
    setNewBuilding({ id: "", name: "", code: "" });
  });

  const addFloor = () => run(async () => {
    await api.createFloor({ ...newFloor, building_id: newFloorBuilding, level: Number(newFloor.level) || 1 });
    setNewFloor((f) => ({ ...f, name: "", level: Number(f.level) + 1 }));
  });

  const removeBuilding = (b) => {
    if (!window.confirm(`Delete ${b.name}? This cannot be undone.`)) return;
    run(() => api.deleteBuilding(b.id));
  };

  const removeFloor = (f) => {
    const on = floors.find((x) => x.id === f.id)?.devices || 0;
    const msg = on > 0
      ? `Delete ${f.name}? ${on} device(s) will keep working but lose their floor assignment.`
      : `Delete ${f.name}?`;
    if (!window.confirm(msg)) return;
    run(() => api.deleteFloor(f.id));
  };

  const input = {
    background: T.card2, border: `1px solid ${T.line2}`, borderRadius: 10,
    padding: "9px 12px", color: T.ink, fontSize: 13, outline: "none", minWidth: 0,
  };
  const btn = (primary) => ({
    padding: "9px 16px", borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: "pointer",
    background: primary ? T.yellow : "transparent",
    color: primary ? T.bg : T.inkSoft,
    border: `1px solid ${primary ? T.yellow : T.line2}`,
  });

  if (loading) {
    return (
      <DashboardLayout>
        <div style={{ padding: 24, color: T.inkSoft }}>Loading locations…</div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <style>{`
        .lo-page { display: flex; flex-direction: column; gap: 16px; }
        .lo-card { background: ${T.card}; border: 1px solid ${T.line}; border-radius: 20px; padding: 22px; }
        .lo-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
                  background: ${T.card2}; border-radius: 14px; padding: 13px 16px; }
        .lo-form { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin-top: 14px;
                   padding-top: 16px; border-top: 1px solid ${T.line}; }
        .lo-split { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; align-items: start; }
        @media (max-width: 980px) { .lo-split { grid-template-columns: minmax(0, 1fr); } }
      `}</style>

      <div className="lo-page">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 14 }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "1.5px", color: T.yellow, marginBottom: 5 }}>
              ADMIN CONSOLE
            </div>
            <h1 style={{ fontSize: 27, fontWeight: 700, letterSpacing: "-.5px", color: T.ink,
                         fontFamily: "Space Grotesk, sans-serif", margin: 0 }}>
              Locations
            </h1>
            <p style={{ color: T.inkSoft, fontSize: 14, marginTop: 4 }}>
              Buildings and their floors. Devices are assigned to a floor when registered.
            </p>
          </div>
          <LiveStatus />
        </div>

        {error && (
          <div style={{ background: "rgba(255,77,79,.10)", border: "1px solid rgba(255,77,79,.38)",
                        borderRadius: 14, padding: "13px 18px", color: T.red, fontSize: 13 }}>
            {error}
          </div>
        )}

        <div className="lo-split">
          <div className="lo-card">
            <SectionTitle>Buildings</SectionTitle>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {(buildings || []).map((b) => (
                <div key={b.id} className="lo-row">
                  {editingBuilding?.id === b.id ? (
                    <>
                      <input style={{ ...input, flex: 1 }} value={editingBuilding.name}
                        onChange={(e) => setEditingBuilding({ ...editingBuilding, name: e.target.value })} />
                      <input style={{ ...input, width: 90 }} value={editingBuilding.code}
                        onChange={(e) => setEditingBuilding({ ...editingBuilding, code: e.target.value })} />
                      <button style={btn(true)} disabled={busy} onClick={() => run(async () => {
                        await api.updateBuilding(b.id, { name: editingBuilding.name, code: editingBuilding.code });
                        setEditingBuilding(null);
                      })}>Save</button>
                      <button style={btn(false)} onClick={() => setEditingBuilding(null)}>Cancel</button>
                    </>
                  ) : (
                    <>
                      <span style={{ fontWeight: 700, fontFamily: "Space Grotesk", color: T.ink, minWidth: 46 }}>{b.id}</span>
                      <span style={{ flex: 1, minWidth: 120, color: T.ink, fontSize: 14 }}>{b.name}</span>
                      <span style={{ fontSize: 12, color: T.inkFaint }}>
                        {floors.filter((f) => f.building_id === b.id).length} floor(s)
                      </span>
                      <button style={btn(false)} onClick={() => setEditingBuilding({ id: b.id, name: b.name, code: b.code || "" })}>Edit</button>
                      <button style={{ ...btn(false), color: T.red, borderColor: "rgba(255,77,79,.35)" }}
                        onClick={() => removeBuilding(b)}>Delete</button>
                    </>
                  )}
                </div>
              ))}
            </div>

            <div className="lo-form">
              <input style={{ ...input, width: 90 }} placeholder="B2" value={newBuilding.id}
                onChange={(e) => setNewBuilding({ ...newBuilding, id: e.target.value.toUpperCase() })} />
              <input style={{ ...input, flex: 1 }} placeholder="Building 2 Library" value={newBuilding.name}
                onChange={(e) => setNewBuilding({ ...newBuilding, name: e.target.value })} />
              <input style={{ ...input, width: 100 }} placeholder="Bldg 2" value={newBuilding.code}
                onChange={(e) => setNewBuilding({ ...newBuilding, code: e.target.value })} />
              <button style={btn(true)} disabled={busy || !newBuilding.id || !newBuilding.name}
                onClick={addBuilding}>Add building</button>
            </div>
            <p style={{ fontSize: 12, color: T.inkFaint, marginTop: 10, lineHeight: 1.5 }}>
              A building cannot be deleted while devices are still assigned to it — its
              readings and violations would lose the place they belong to.
            </p>
          </div>

          <div className="lo-card">
            <SectionTitle>Floors</SectionTitle>
            {floors.length === 0 ? (
              <p style={{ fontSize: 13, color: T.inkFaint, lineHeight: 1.55 }}>
                No floors yet. Add one below, then assign devices to it from the Devices page.
              </p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {floors.map((f) => (
                  <div key={f.id} className="lo-row">
                    {editingFloor?.id === f.id ? (
                      <>
                        <input style={{ ...input, flex: 1 }} value={editingFloor.name}
                          onChange={(e) => setEditingFloor({ ...editingFloor, name: e.target.value })} />
                        <input style={{ ...input, width: 70 }} type="number" value={editingFloor.level}
                          onChange={(e) => setEditingFloor({ ...editingFloor, level: e.target.value })} />
                        <button style={btn(true)} disabled={busy} onClick={() => run(async () => {
                          await api.updateFloor(f.id, { name: editingFloor.name, level: Number(editingFloor.level) || 1 });
                          setEditingFloor(null);
                        })}>Save</button>
                        <button style={btn(false)} onClick={() => setEditingFloor(null)}>Cancel</button>
                      </>
                    ) : (
                      <>
                        <span style={{ fontWeight: 700, fontFamily: "Space Grotesk", color: T.yellow, minWidth: 46 }}>
                          {f.building_id}
                        </span>
                        <span style={{ flex: 1, minWidth: 110, color: T.ink, fontSize: 14 }}>{f.name}</span>
                        <span style={{ fontSize: 12, color: T.inkFaint }}>level {f.level}</span>
                        <span style={{ fontSize: 12, color: f.devices > 0 ? T.ink : T.inkFaint }}>
                          {f.devices} device(s)
                        </span>
                        <button style={btn(false)} onClick={() => setEditingFloor({ id: f.id, name: f.name, level: f.level })}>Edit</button>
                        <button style={{ ...btn(false), color: T.red, borderColor: "rgba(255,77,79,.35)" }}
                          onClick={() => removeFloor(f)}>Delete</button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="lo-form">
              <select style={{ ...input, width: 110 }} value={newFloorBuilding}
                onChange={(e) => setNewFloor({ ...newFloor, building_id: e.target.value })}>
                {(buildings || []).map((b) => <option key={b.id} value={b.id}>{b.id}</option>)}
              </select>
              <input style={{ ...input, flex: 1 }} placeholder="Ground Floor" value={newFloor.name}
                onChange={(e) => setNewFloor({ ...newFloor, name: e.target.value })} />
              <input style={{ ...input, width: 80 }} type="number" placeholder="1" value={newFloor.level}
                onChange={(e) => setNewFloor({ ...newFloor, level: e.target.value })} />
              <button style={btn(true)} disabled={busy || !newFloorBuilding || !newFloor.name}
                onClick={addFloor}>Add floor</button>
            </div>
            <p style={{ fontSize: 12, color: T.inkFaint, marginTop: 10, lineHeight: 1.5 }}>
              Level orders the floors, so a ground floor sorts below an upper one whatever
              it is named. Deleting a floor leaves its devices working but unassigned.
            </p>
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}
