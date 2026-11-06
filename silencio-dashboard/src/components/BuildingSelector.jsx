import { useBuilding } from "../context/BuildingContext.jsx";
import { T } from "../theme/tokens";

export default function BuildingSelector() {
  const { building, setBuilding, buildings } = useBuilding();

  if (!building) {
    return (
      <div style={{
        display: "flex", alignItems: "center", gap: 10,
        background: T.card, border: `1px solid ${T.line}`,
        borderRadius: 13, padding: "9px 14px",
        color: T.inkSoft, fontSize: 12,
      }}>
        Loading buildings…
      </div>
    );
  }

  // Staff are scoped to a single building, so there is nothing to choose —
  // show where they are instead of a one-option dropdown.
  if (buildings.length <= 1) {
    return (
      <div style={{
        display: "flex", alignItems: "center", gap: 10,
        background: T.card, border: `1px solid ${T.line}`,
        borderRadius: 13, padding: "9px 14px",
      }}>
        <span style={{ fontSize: 12, color: T.inkSoft, fontWeight: 600 }}>Building:</span>
        <span style={{
          fontSize: 13, color: T.ink, fontWeight: 600,
          fontFamily: "Space Grotesk, sans-serif",
        }}>{building.name}</span>
      </div>
    );
  }

  return (
    <div style={{
      display: "flex", alignItems: "center", gap: 10,
      background: T.card, border: `1px solid ${T.line}`,
      borderRadius: 13, padding: "9px 14px",
    }}>
      <span style={{ fontSize: 12, color: T.inkSoft, fontWeight: 600 }}>
        Building:
      </span>
      <select
        value={building.id}
        onChange={(e) => {
          const next = buildings.find((b) => b.id === e.target.value);
          if (next) setBuilding(next);
        }}
        style={{
          background: T.bg2,
          color: T.ink,
          border: `1px solid ${T.line2}`,
          borderRadius: 8,
          padding: "6px 12px",
          fontSize: 13,
          fontFamily: "Space Grotesk, sans-serif",
          cursor: "pointer",
          outline: "none",
        }}
      >
        {buildings.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </select>
    </div>
  );
}