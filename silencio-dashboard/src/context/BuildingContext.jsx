import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, session, SESSION_EVENT } from "../lib/api";

const BuildingContext = createContext(null);

export function BuildingProvider({ children }) {
  const [loadedBuildings, setLoadedBuildings] = useState([]);
  const [buildingId, setBuildingId] = useState(() => localStorage.getItem("silencio_building") || "");
  const [authed, setAuthed] = useState(() => session.isAuthenticated());
  const [loading, setLoading] = useState(() => session.isAuthenticated());
  const [error, setError] = useState("");

  // This provider lives above the router and never remounts, so it watches the
  // session itself rather than relying on a navigation to re-run.
  // The ref debounces to real transitions — setState must never be called from
  // inside an updater, which StrictMode double-invokes.
  const authedRef = useRef(authed);
  useEffect(() => {
    const sync = () => {
      const next = session.isAuthenticated();
      if (authedRef.current === next) return;
      authedRef.current = next;
      setAuthed(next);
      setLoading(next);
      setError("");
    };
    window.addEventListener(SESSION_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(SESSION_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  // Exposed so a page that adds or removes a building can refresh the list
  // without a reload. The building list used to be fetched once per session,
  // which was fine while buildings were three fixed rows and wrong as soon as
  // they became editable.
  const loadBuildings = useCallback(async () => {
    try {
      const { buildings: nextBuildings } = await api.getBuildings();
      setLoadedBuildings(nextBuildings);
      setError("");
      setBuildingId((current) => {
        const matching = nextBuildings.find((b) => String(b.id) === String(current));
        return matching ? String(current) : String(nextBuildings[0]?.id || "");
      });
    } catch (e) {
      setError(e.message);
      throw e;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authed) return;
    // Fetch on login: state is only set once the request settles.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadBuildings().catch(() => {});
  }, [authed, loadBuildings]);

  useEffect(() => {
    if (buildingId) {
      localStorage.setItem("silencio_building", buildingId);
    }
  }, [buildingId]);

  // Derived rather than cleared on sign-out, so nothing leaks into the login
  // screen and no effect has to write state to hide it.
  const buildings = useMemo(
    () => (authed ? loadedBuildings : []),
    [authed, loadedBuildings]
  );

  const building = useMemo(
    () => buildings.find((b) => b.id === buildingId) || buildings[0] || null,
    [buildings, buildingId]
  );

  const setBuilding = useCallback((next) => {
    if (!next) return;
    setBuildingId(typeof next === "string" ? next : next.id);
  }, []);

  const value = useMemo(
    () => ({ building, setBuilding, buildings, loading, error, authed, refresh: loadBuildings }),
    [building, setBuilding, buildings, loading, error, authed, loadBuildings]
  );

  return <BuildingContext.Provider value={value}>{children}</BuildingContext.Provider>;
}

export function useBuilding() {
  const ctx = useContext(BuildingContext);
  if (!ctx) throw new Error("useBuilding must be used inside <BuildingProvider>");
  return ctx;
}
