import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import Login from "./pages/Login";
import CreateAccount from "./pages/CreateAccount";
import ForgotPassword from "./pages/ForgotPassword";
import Overview from "./pages/Overview";
import FloorMap from "./pages/FloorMap";
import Alerts from "./pages/Alerts";
import Analytics from "./pages/Analytics";
import Devices from "./pages/Devices";
import Settings from "./pages/Settings";
import Profile from "./pages/Profile";
import { session } from "./lib/api";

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
  if (user.role !== "Library Admin") return <Navigate to="/overview" replace />;
  return children;
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* Public auth pages */}
        <Route path="/" element={<Login />} />
        <Route path="/create-account" element={<CreateAccount />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />

        {/* Pages both roles can see */}
        <Route path="/overview"   element={<RequireAuth><Overview /></RequireAuth>} />
        <Route path="/floor-map"  element={<RequireAuth><FloorMap /></RequireAuth>} />
        <Route path="/alerts"     element={<RequireAuth><Alerts /></RequireAuth>} />
        <Route path="/profile"    element={<RequireAuth><Profile /></RequireAuth>} />

        {/* Pages only Library Admin can see */}
        <Route path="/analytics"  element={<RequireAdmin><Analytics /></RequireAdmin>} />
        <Route path="/devices"    element={<RequireAdmin><Devices /></RequireAdmin>} />
        <Route path="/settings"   element={<RequireAdmin><Settings /></RequireAdmin>} />
      </Routes>
    </BrowserRouter>
  );
}