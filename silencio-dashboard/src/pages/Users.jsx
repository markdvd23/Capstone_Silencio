import { useState, useEffect } from "react";
import DashboardLayout, { SectionTitle, LiveStatus } from "../components/DashboardLayout";
import { useBuilding } from "../context/BuildingContext";
import { T } from "../theme/tokens";
import { api, session } from "../lib/api";

export default function Users() {
  const me = session.user();
  const { building, buildings, loading: buildingsLoading } = useBuilding();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showAdd, setShowAdd] = useState(false);

  // Add user form state
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState("Staff");
  const [newBuildingId, setNewBuildingId] = useState("");
  const [addError, setAddError] = useState("");
  const [adding, setAdding] = useState(false);

  const load = async () => {
    try {
      const { users } = await api.listUsers();
      setUsers(users);
      setError("");
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { users } = await api.listUsers();
        if (!alive) return;
        setUsers(users);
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
    const handleUserUpdated = () => {
      load();
    };
    window.addEventListener("silencio:user-updated", handleUserUpdated);
    return () => window.removeEventListener("silencio:user-updated", handleUserUpdated);
  }, []);

  const handleAdd = async () => {
    if (!newName || !newEmail || !newPassword) {
      setAddError("Please fill in all fields."); return;
    }
    setAddError(""); setAdding(true);
    try {
      await api.createUser({
        full_name: newName,
        email: newEmail,
        password: newPassword,
        role: newRole,
        building_id: newBuildingId || building?.id || "B1",
      });
      setNewName(""); setNewEmail(""); setNewPassword(""); setNewRole("Staff");
      setNewBuildingId(building?.id || "B1");
      setShowAdd(false);
      load();
      window.dispatchEvent(new CustomEvent("silencio:admin-refresh"));
    } catch (e) {
      setAddError(e.message);
    } finally {
      setAdding(false);
    }
  };

  const handleRoleChange = async (id, newRole) => {
    try {
      await api.setUserRole(id, newRole);
      load();
      window.dispatchEvent(new CustomEvent("silencio:admin-refresh"));
    } catch (e) {
      alert(e.message);
    }
  };

  // Self sign-ups that chose Library Admin arrive as Staff with
  // admin_requested set; approving is the ordinary role change.
  const handleDeclineAdmin = async (id) => {
    try {
      await api.declineAdminRequest(id);
      load();
      window.dispatchEvent(new CustomEvent("silencio:admin-refresh"));
    } catch (e) {
      setError(e.message);
    }
  };

  const handleBuildingChange = async (id, buildingId) => {
    try {
      const r = await api.setUserBuilding(id, buildingId);
      load();
      window.dispatchEvent(new CustomEvent("silencio:admin-refresh"));
      // A staff member's token still carries the old building, so their view
      // does not move until they sign in again. Say so rather than let it look
      // like the change did not take.
      if (r?.note) {
        window.dispatchEvent(new CustomEvent("silencio:notify", {
          detail: { message: r.note, type: "info" },
        }));
      }
    } catch (e) {
      setError(e.message);
    }
  };

  const handleToggleActive = async (id, current) => {
    try {
      await api.setUserActive(id, !current);
      load();
      window.dispatchEvent(new CustomEvent("silencio:admin-refresh"));
    } catch (e) {
      alert(e.message);
    }
  };

  const handleDeleteUser = async (id, fullName) => {
    if (!window.confirm(`Delete user ${fullName}? This cannot be undone.`)) return;
    try {
      await api.deleteUser(id);
      load();
      window.dispatchEvent(new CustomEvent("silencio:admin-refresh"));
    } catch (e) {
      alert(e.message);
    }
  };

  return (
    <DashboardLayout>
      <style>{`
        @keyframes fadeOnly { from { opacity: 0; } to { opacity: 1; } }
        @keyframes slideDown { from { opacity: 0; transform: translateY(-6px); max-height: 0; }
                              to   { opacity: 1; transform: none; max-height: 400px; } }
        @keyframes dotPulse {
          0%, 100% { opacity: .55; transform: scale(1); }
          50%      { opacity: 1;   transform: scale(1.25); }
        }
        @keyframes scrollWave { from { transform: translateX(0); } to { transform: translateX(-50%); } }

        .us-page { animation: fadeOnly .5s ease both; position: relative; }
        .us-card { transition: transform .18s ease, border-color .18s ease; }
        .us-card:hover { transform: translateY(-1px); border-color: rgba(255, 212, 0, 0.18); }
        .us-add-form { animation: slideDown .3s ease both; overflow: hidden; }
        .us-btn { transition: transform .15s ease, box-shadow .2s ease, background .15s ease, color .15s ease, border-color .15s ease; }
        .us-btn:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 6px 22px rgba(255, 212, 0, .28); }
        .us-input { transition: border-color .18s ease, box-shadow .18s ease, background .18s ease; }
        .us-input:focus {
          border-color: ${T.yellow};
          box-shadow: 0 0 0 3px rgba(255, 212, 0, .15);
          background: #17171B;
          outline: none;
        }
        .us-dot { animation: dotPulse 1.8s ease-in-out infinite; }
        .us-row { transition: background .15s ease; }
        .us-row:hover { background: rgba(255, 212, 0, 0.04); }

        .us-wave-wrap {
          position: fixed; left: 236px; right: 0; bottom: 0; height: 90px;
          pointer-events: none; overflow: hidden; opacity: .25; z-index: 0;
        }
        .us-wave-track {
          width: 200%; height: 100%;
          animation: scrollWave 32s linear infinite;
          filter: drop-shadow(0 0 6px rgba(255, 212, 0, 1))
                  drop-shadow(0 0 16px rgba(255, 212, 0, 0.6))
                  drop-shadow(0 0 28px rgba(255, 212, 0, 0.3));
        }
        .us-content { position: relative; z-index: 1; }
      `}</style>

      <div className="us-wave-wrap">
        <svg className="us-wave-track" viewBox="0 0 1200 60" preserveAspectRatio="none">
          <path
            d="M0 30 Q 75 5, 150 30 T 300 30 T 450 30 T 600 30 T 750 30 T 900 30 T 1050 30 T 1200 30"
            fill="none" stroke={T.yellow} strokeWidth="1.2" strokeLinecap="round"
          />
        </svg>
      </div>

      <div className="us-page us-content">
        <CustomTopBar count={users.length} />

        <div className="us-card" style={{
          background: T.card, borderRadius: 20, padding: 22,
          border: `1px solid ${T.line}`, marginBottom: 16,
        }}>
          <SectionTitle right={
            <button onClick={() => setShowAdd(!showAdd)} className="us-btn" style={{
              padding: "8px 14px", borderRadius: 11, background: showAdd ? T.card2 : T.yellow,
              color: showAdd ? T.inkSoft : T.bg, fontSize: 12, fontWeight: 700, border: showAdd ? `1px solid ${T.line2}` : "none", cursor: "pointer",
            }}>{showAdd ? "Cancel" : "+ Add user"}</button>
          }>All accounts</SectionTitle>

          {showAdd && (
            <div className="us-add-form" style={{ marginBottom: 18, padding: 18, background: T.bg2, borderRadius: 14, border: `1px solid ${T.line2}` }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div>
                  <label style={lbl}>FULL NAME</label>
                  <input className="us-input" value={newName} onChange={(e) => setNewName(e.target.value)} style={inp} />
                </div>
                <div>
                  <label style={lbl}>EMAIL</label>
                  <input className="us-input" type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} style={inp} />
                </div>
                <div>
                  <label style={lbl}>TEMPORARY PASSWORD</label>
                  <input className="us-input" type="text" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} style={inp} placeholder="They can change it after first login" />
                </div>
                <div>
                  <label style={lbl}>ROLE</label>
                  <div style={{ display: "flex", background: "#141417", border: `1.3px solid ${T.line2}`, borderRadius: 11, padding: 3, gap: 3 }}>
                    {["Staff", "Library Admin"].map((r) => (
                      <button key={r} onClick={() => setNewRole(r)} style={{
                        flex: 1, padding: 8, borderRadius: 9, border: "none", cursor: "pointer",
                        fontSize: 12, fontWeight: newRole === r ? 700 : 500,
                        background: newRole === r ? T.yellow : "transparent",
                        color: newRole === r ? T.bg : T.inkSoft,
                      }}>{r}</button>
                    ))}
                  </div>
                </div>
                <div style={{ gridColumn: "1 / -1" }}>
                  <label style={lbl}>ASSIGNED BUILDING</label>
                  <select className="us-input" value={newBuildingId || building?.id || "B1"} onChange={(e) => setNewBuildingId(e.target.value)} style={inp}>
                    {(buildingsLoading ? [] : buildings).map((b) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              {addError && <div style={{ marginTop: 12, color: T.red, fontSize: 13 }}>{addError}</div>}
              <button onClick={handleAdd} disabled={adding} className="us-btn" style={{
                marginTop: 14, padding: "10px 18px", borderRadius: 11,
                background: T.yellow, color: T.bg, fontWeight: 700, fontSize: 13, border: "none",
                cursor: adding ? "wait" : "pointer", opacity: adding ? 0.7 : 1,
              }}>{adding ? "Creating…" : "Create account"}</button>
            </div>
          )}

          {error && <div style={{ color: T.red, fontSize: 13, padding: 14 }}>{error}</div>}
          {loading ? <div style={{ color: T.inkFaint, padding: 14 }}>Loading users…</div> : (
            <div style={{ borderTop: `1px solid ${T.line}` }}>
              <div style={{
                display: "grid", gridTemplateColumns: "1.2fr 1.5fr 1fr 1.2fr 1fr 1fr",
                padding: "14px 4px", fontSize: 11, color: T.inkFaint, fontWeight: 600,
                letterSpacing: "0.5px", borderBottom: `1px solid ${T.line}`,
              }}>
                <span>NAME</span><span>EMAIL</span><span>BUILDING</span><span>ROLE</span><span>STATUS</span><span style={{ textAlign: "right" }}>ACTIONS</span>
              </div>
              {users.map((u, i) => {
                const isMe = me?.id === u.id;
                return (
                  <div key={u.id} className="us-row" style={{
                    display: "grid", gridTemplateColumns: "1.2fr 1.5fr 1fr 1.2fr 1fr 1fr",
                    padding: "13px 4px", fontSize: 14, alignItems: "center",
                    borderBottom: i < users.length - 1 ? `1px solid ${T.line}` : "none",
                    opacity: u.is_active ? 1 : 0.55,
                  }}>
                    <span style={{ fontWeight: 600 }}>
                      {u.full_name}
                      {isMe && <span style={{ marginLeft: 8, fontSize: 11, color: T.yellow, fontWeight: 700 }}>(you)</span>}
                    </span>
                    <span style={{ color: T.inkSoft, fontSize: 13 }}>{u.email}</span>
                    {/* Editable, like the role beside it. A staff account's
                        building decides what they can see, and getting it wrong
                        used to mean deleting the account and starting again. */}
                    <select
                      value={u.building_id || ""}
                      onChange={(e) => handleBuildingChange(u.id, e.target.value)}
                      className="us-input"
                      style={{ ...inp, padding: "7px 10px", fontSize: 13, margin: 0 }}
                    >
                      {!u.building_id && <option value="">—</option>}
                      {buildings.map((b) => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                    </select>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-start" }}>
                    <select
                      value={u.role}
                      disabled={isMe}
                      onChange={(e) => handleRoleChange(u.id, e.target.value)}
                      style={{
                        padding: "6px 10px", borderRadius: 8, fontSize: 12, fontWeight: 600,
                        background: u.role === "Library Admin" ? `${T.yellow}22` : T.bg2,
                        color: u.role === "Library Admin" ? T.yellow : T.inkSoft,
                        border: `1px solid ${u.role === "Library Admin" ? T.yellow : T.line2}`,
                        cursor: isMe ? "not-allowed" : "pointer",
                        width: "fit-content",
                      }}>
                      <option value="Staff">Staff</option>
                      <option value="Library Admin">Library Admin</option>
                    </select>
                    {u.admin_requested && u.role !== "Library Admin" && (
                      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                        <span style={{ color: T.amber, fontWeight: 600 }}>Wants admin</span>
                        <button type="button" className="us-btn" onClick={() => handleRoleChange(u.id, "Library Admin")}
                          style={{ padding: "3px 9px", borderRadius: 7, fontSize: 12, fontWeight: 600, cursor: "pointer",
                            background: "transparent", color: T.green, border: `1px solid ${T.green}` }}>Approve</button>
                        <button type="button" className="us-btn" onClick={() => handleDeclineAdmin(u.id)}
                          style={{ padding: "3px 9px", borderRadius: 7, fontSize: 12, fontWeight: 600, cursor: "pointer",
                            background: "transparent", color: T.inkSoft, border: `1px solid ${T.line2}` }}>Decline</button>
                      </div>
                    )}
                    </div>
                    <span style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 13, fontWeight: 600,
                      color: u.is_active ? T.green : T.inkFaint }}>
                      <span className={u.is_active ? "us-dot" : ""}
                        style={{ width: 8, height: 8, borderRadius: "50%", background: u.is_active ? T.green : T.off, display: "inline-block" }} />
                      {u.is_active ? "Active" : "Disabled"}
                    </span>
                    <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                      <button onClick={() => handleToggleActive(u.id, u.is_active)} disabled={isMe}
                        className="us-btn"
                        style={{
                          padding: "6px 12px", borderRadius: 9, fontSize: 12, fontWeight: 600,
                          background: "transparent",
                          color: isMe ? T.inkFaint : (u.is_active ? T.red : T.green),
                          border: `1px solid ${isMe ? T.line : (u.is_active ? T.red : T.green)}`,
                          cursor: isMe ? "not-allowed" : "pointer",
                        }}>{u.is_active ? "Disable" : "Enable"}</button>
                      <button onClick={() => handleDeleteUser(u.id, u.full_name)} disabled={isMe}
                        className="us-btn"
                        style={{
                          padding: "6px 12px", borderRadius: 9, fontSize: 12, fontWeight: 600,
                          background: isMe ? "transparent" : "rgba(255,77,79,0.08)",
                          color: isMe ? T.inkFaint : T.red,
                          border: `1px solid ${isMe ? T.line : T.red}`,
                          cursor: isMe ? "not-allowed" : "pointer",
                        }}>Delete</button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </DashboardLayout>
  );
}

function CustomTopBar({ count }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 26 }}>
      <div>
        <h1 style={{ fontSize: 27, fontWeight: 700, letterSpacing: "-.5px", color: T.ink, fontFamily: "Space Grotesk, sans-serif" }}>User management</h1>
        <p style={{ color: T.inkSoft, fontSize: 14, marginTop: 4 }}>
          Manage librarian accounts · <span style={{ color: T.yellow, fontWeight: 600 }}>{count}</span> total
        </p>
      </div>
      <LiveStatus />
    </div>
  );
}

const lbl = {
  display: "block", fontSize: 11, color: "#A1A1AA", fontWeight: 600,
  letterSpacing: "0.4px", marginBottom: 7, fontFamily: "Space Grotesk, sans-serif",
};
const inp = {
  width: "100%", padding: "10px 14px", borderRadius: 11, background: "#141417",
  border: `1.3px solid #323239`, color: "#F4F4F5", fontSize: 14, outline: "none",
  fontFamily: "inherit",
};