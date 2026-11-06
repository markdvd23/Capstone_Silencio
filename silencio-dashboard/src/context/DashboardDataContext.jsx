import { createContext, useContext, useEffect, useRef, useState, useCallback, useMemo } from "react";
import { useBuilding } from "./BuildingContext.jsx";
import { api } from "../lib/api";

const DashboardDataContext = createContext(null);
// Two seconds, down from five. The table LED hears each verdict in the reply to
// the node's own reading, so it changed within ~2-4 s while this screen only
// caught up at the next poll - up to five seconds later. Side by side in a demo
// the light came on and the dashboard sat still, which reads as the two being
// out of step even though both were right. A full rebuild of the payload costs
// ~50-70 ms, so this is comfortably cheap on a single server. Pushing updates
// (server-sent events) would close the gap entirely and is the proper fix at
// deployment scale.
const POLL_INTERVAL_MS = 2000;

export function DashboardDataProvider({ children }) {
  const { building, authed, loading: buildingLoading, error: buildingError } = useBuilding();
  const [loadedData, setLoadedData] = useState(null);
  // Acknowledgements the user just made, held only until the next successful
  // poll confirms them. The server owns ack state — persisting our guess to
  // localStorage used to leave alerts looking handled forever, on this browser
  // only, even when the request failed.
  const [pendingAcks, setPendingAcks] = useState(() => new Set());
  const [fetchState, setFetchState] = useState({ loading: true, error: "" });
  // When the last poll actually succeeded. Drives the "stale" indicator, so a
  // console showing old numbers says so instead of looking current.
  const [lastSuccessAt, setLastSuccessAt] = useState(null);
  const dataRef = useRef(null);
  const loadedBuildingRef = useRef(null);

  const loadDashboard = useCallback(async () => {
    if (!building?.id) return;
    if (loadedBuildingRef.current !== building.id) {
      loadedBuildingRef.current = building.id;
      dataRef.current = null;
      setLoadedData(null);
      setFetchState({ loading: true, error: "" });
    }
    const showLoader = !dataRef.current;

    try {
      const next = await api.getDashboard(building.id);
      dataRef.current = next;
      setLoadedData(next);
      setFetchState({ loading: false, error: "" });
      setLastSuccessAt(Date.now());
      // The payload we just received already reflects anything the server
      // accepted, so optimistic ack state has done its job.
      setPendingAcks((current) => (current.size ? new Set() : current));
    } catch (e) {
      // Keep the last good payload on screen. This polls every few seconds, and
      // discarding data on any failure meant a single dropped request blanked
      // the whole console to an error page — which staff read as "the system is
      // broken" rather than "the last update was a moment ago". The figures
      // stay up and LiveStatus marks them as not updating.
      //
      // Nothing is cleared here even on an auth failure: request() in lib/api.js
      // already clears the session and redirects to login on a 401, so there is
      // no screen left to leak stale data onto. Inspecting the error text to
      // decide would be guesswork against a message we do not control.
      setFetchState({ loading: false, error: e.message });
    }
    return showLoader;
  }, [building]);

  useEffect(() => {
    if (!authed || !building?.id) return undefined;

    let alive = true;
    // One request at a time. setInterval fires whether or not the last request
    // has come back, so on a slow network requests would stack up - and could
    // land out of order, letting an older payload overwrite a newer one. At a
    // two-second interval that stops being hypothetical. A skipped tick costs
    // nothing: the next one is two seconds away.
    let inFlight = false;
    const refresh = async () => {
      if (!alive || inFlight) return undefined;
      inFlight = true;
      try {
        return await loadDashboard();
      } finally {
        inFlight = false;
      }
    };

    refresh();
    const intervalId = window.setInterval(refresh, POLL_INTERVAL_MS);
    window.addEventListener("silencio:dashboard-refresh", refresh);

    return () => {
      alive = false;
      window.clearInterval(intervalId);
      window.removeEventListener("silencio:dashboard-refresh", refresh);
    };
  }, [authed, building?.id, loadDashboard]);

  // Derived, so signing out or losing the building selection does not require
  // an effect that writes state.
  const data = authed ? loadedData : null;
  const loading = authed
    ? (building?.id ? fetchState.loading : buildingLoading)
    : false;
  const error = authed
    ? (building?.id ? fetchState.error : (buildingLoading ? "" : buildingError || "No building selected."))
    : "";

  // Showing numbers, but the newest fetch failed — the figures on screen are
  // older than they look. Pages surface this rather than implying live data.
  const stale = Boolean(data && fetchState.error);

  const dataWithAck = useMemo(() => {
    if (!data?.violations || pendingAcks.size === 0) return data;
    return {
      ...data,
      violations: data.violations.map((v) => (pendingAcks.has(v.id) ? { ...v, ack: true } : v)),
    };
  }, [data, pendingAcks]);

  const ackViolation = useCallback((violationId) => {
    if (violationId === undefined || violationId === null) return;
    setPendingAcks((current) => new Set(current).add(violationId));
  }, []);

  const value = useMemo(
    () => ({ data, dataWithAck, loading, error, stale, lastSuccessAt, ackViolation, refresh: loadDashboard }),
    [data, dataWithAck, loading, error, stale, lastSuccessAt, ackViolation, loadDashboard]
  );

  return <DashboardDataContext.Provider value={value}>{children}</DashboardDataContext.Provider>;
}

export function useDashboardData() {
  const ctx = useContext(DashboardDataContext);
  if (!ctx) throw new Error("useDashboardData must be used inside <DashboardDataProvider>");
  return ctx;
}

// For shared chrome that may render outside the provider (login, error pages).
// Returns null instead of throwing, so a status badge cannot take down a page
// that simply has no dashboard data to report on.
export function useDashboardDataOptional() {
  return useContext(DashboardDataContext);
}
