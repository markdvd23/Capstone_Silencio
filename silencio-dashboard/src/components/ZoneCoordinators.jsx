import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { T } from "../theme/tokens";
import { SectionTitle } from "./DashboardLayout";
import { fmtLastSeen } from "../lib/format";

const POLL_MS = 10000;

// Each zone has one ESP32 coordinator collecting from up to four table units
// over ESP-NOW and forwarding them to the server in a batch. It is worth
// showing on its own because a coordinator failing takes every table in its
// zone with it — one fault, not four.
export default function ZoneCoordinators({ buildingId }) {
  const [coordinators, setCoordinators] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const { coordinators: rows } = await api.listCoordinators(buildingId);
        if (alive) { setCoordinators(rows); setError(""); }
      } catch (e) {
        if (alive) setError(e.message);
      }
    };
    load();
    const timer = window.setInterval(load, POLL_MS);
    return () => { alive = false; window.clearInterval(timer); };
  }, [buildingId]);

  if (error) {
    return (
      <div style={card}>
        <SectionTitle>Zone coordinators</SectionTitle>
        <div style={{ color: T.red, fontSize: 13 }}>{error}</div>
      </div>
    );
  }
  if (!coordinators) return null;

  const down = coordinators.filter((c) => !c.online).length;

  return (
    <div style={card}>
      <SectionTitle right={
        <span style={{ fontSize: 12, color: down ? T.red : T.inkFaint }}>
          {coordinators.length === 0 ? "none registered"
            : down ? `${down} offline`
            : "all online"}
        </span>
      }>Zone coordinators</SectionTitle>

      <p style={{ fontSize: 13, color: T.inkSoft, marginTop: -8, marginBottom: 16, lineHeight: 1.55, maxWidth: 680 }}>
        Each zone has one coordinator collecting from up to four tables over ESP-NOW
        and forwarding them together. Only the coordinator needs Wi-Fi — adding tables
        does not add devices to the network.
      </p>

      {coordinators.length === 0 ? (
        <div style={{ fontSize: 13, color: T.inkFaint }}>
          No coordinator has reported yet. One registers itself the first time it
          forwards a batch.
        </div>
      ) : (
        <div style={{ display: "grid", gap: 10 }}>
          {coordinators.map((c) => (
            <div key={c.coordinatorId} style={{
              background: T.bg2, borderRadius: 14, padding: "14px 16px",
              border: `1px solid ${c.online ? T.line : "rgba(255,77,79,.45)"}`,
              borderLeft: `3px solid ${c.online ? T.green : T.red}`,
            }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                  <span style={{
                    width: 9, height: 9, borderRadius: "50%",
                    background: c.online ? T.green : T.red, flexShrink: 0,
                  }} />
                  <span style={{ fontWeight: 700, fontSize: 15, fontFamily: "Space Grotesk", color: T.ink }}>
                    {c.zone || "Unnamed zone"}
                  </span>
                  <span style={{ fontSize: 12, color: T.inkFaint, fontFamily: "monospace" }}>
                    {c.coordinatorId}
                  </span>
                </div>
                <span style={{
                  fontSize: 11, fontWeight: 700, letterSpacing: ".04em",
                  color: c.online ? T.green : T.red,
                }}>
                  {c.online ? "ONLINE" : "OFFLINE"}
                </span>
              </div>

              <div style={{ fontSize: 12, color: T.inkSoft, marginTop: 8 }}>
                {c.tables} table{c.tables === 1 ? "" : "s"}
                {c.online && <> · {c.tablesOnline} reporting</>}
                {" · "}last seen {fmtLastSeen(c.lastSeen)}
                {/* Reported with each batch; the only view of a cased unit's link. */}
                {c.online && c.wifiRssi != null && (
                  <> · Wi-Fi <span style={{ fontWeight: 600, color: c.wifiRssi >= -67 ? T.green : c.wifiRssi >= -78 ? T.yellow : T.red }}>
                    {c.wifiRssi >= -67 ? "good" : c.wifiRssi >= -78 ? "fair" : "weak"}
                  </span> ({c.wifiRssi} dBm)</>
                )}
                {c.firmware && <> · firmware {c.firmware}</>}
              </div>

              {/* The reason this component exists: name the real fault. */}
              {!c.online && (
                <div style={{
                  marginTop: 10, padding: "10px 13px", borderRadius: 10,
                  background: "rgba(255,77,79,.08)", border: "1px solid rgba(255,77,79,.28)",
                  fontSize: 13, color: T.ink, lineHeight: 1.5,
                }}>
                  {c.tables === 0 ? (
                    <>Registered but not reporting, and no tables are assigned to it yet.
                    Check its power and Wi-Fi.</>
                  ) : (
                    <>
                      <strong style={{ color: T.red }}>{c.impact}</strong> — this is one
                      gateway down, not {c.tables} failed sensor{c.tables === 1 ? "" : "s"}.
                      Check the coordinator's power and Wi-Fi first.
                    </>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const card = {
  background: "#17171B",
  borderRadius: 20,
  padding: 22,
  border: "1px solid #26262C",
  marginBottom: 18,
};
