import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import Login from "./pages/Login";
import CreateAccount from "./pages/CreateAccount";
import ForgotPassword from "./pages/ForgotPassword";
import ResetPassword from "./pages/ResetPassword";
import Overview from "./pages/Overview";
import StaffHome from "./pages/StaffHome";
import FloorMap from "./pages/FloorMap";
import Alerts from "./pages/Alerts";
import Analytics from "./pages/Analytics";
import Devices from "./pages/Devices";
import Locations from "./pages/Locations";
import Reports from "./pages/Reports";
import Settings from "./pages/Settings";
import Profile from "./pages/Profile";
import NotificationHub from "./components/Notification";
import { session } from "./lib/api";
import Users from "./pages/Users";
import { BuildingProvider } from "./context/BuildingContext.jsx";
import { DashboardDataProvider } from "./context/DashboardDataContext.jsx";

// Bounces visitors who aren't logged in back to the login page.
function RequireAuth({ children }) {
  const user = session.user();
  if (!user) return <Navigate to="/" replace />;
  return children;
}

// Bounces Staff users away from Admin-only pages.
function RequireAdmin({ children }) {
  const user = session.user();
  if (!user) return <Navigate to="/" replace />;
  if (user.role !== "Library Admin") return <Navigate to="/monitor" replace />;
  return children;
}

export default function App() {
  return (
    <BuildingProvider>
      <DashboardDataProvider>
        <BrowserRouter>
          <NotificationHub />
          <Routes>
            {/* Public auth pages */}
            <Route path="/" element={<Login />} />
            <Route path="/create-account" element={<CreateAccount />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password" element={<ResetPassword />} />

            {/* Staff operations console */}
            <Route path="/monitor"   element={<RequireAuth><StaffHome /></RequireAuth>} />

            {/* Pages both roles can see */}
            <Route path="/floor-map"  element={<RequireAuth><FloorMap /></RequireAuth>} />
            <Route path="/alerts"     element={<RequireAuth><Alerts /></RequireAuth>} />
            <Route path="/profile"    element={<RequireAuth><Profile /></RequireAuth>} />

            {/* Pages only Library Admin can see */}
            <Route path="/overview"   element={<RequireAdmin><Overview /></RequireAdmin>} />
            <Route path="/analytics"  element={<RequireAdmin><Analytics /></RequireAdmin>} />
            <Route path="/reports"    element={<RequireAdmin><Reports /></RequireAdmin>} />
            <Route path="/devices"    element={<RequireAdmin><Devices /></RequireAdmin>} />
            <Route path="/locations"  element={<RequireAdmin><Locations /></RequireAdmin>} />
            <Route path="/settings"   element={<RequireAdmin><Settings /></RequireAdmin>} />
            <Route path="/users"      element={<RequireAdmin><Users /></RequireAdmin>} />
          </Routes>
        </BrowserRouter>
      </DashboardDataProvider>
    </BuildingProvider>
  );
}