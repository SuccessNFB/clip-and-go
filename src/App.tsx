import React, { useCallback, useEffect, useState } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { api } from "./lib/api";
import { Spinner, ToastProvider } from "./lib/ui";
import Landing from "./pages/Landing";
import Login from "./pages/Login";
import StudioLayout from "./pages/StudioLayout";
import DashboardPage from "./pages/DashboardPage";
import CreatePage from "./pages/CreatePage";
import ProjectsPage from "./pages/ProjectsPage";
import ProjectPage from "./pages/ProjectPage";
import LibraryPage from "./pages/LibraryPage";
import ConnectPage from "./pages/ConnectPage";
import CampaignsPage from "./pages/CampaignsPage";
import NewCampaignPage from "./pages/NewCampaignPage";
import CampaignPage from "./pages/CampaignPage";

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, [pathname]);
  return null;
}

export default function App() {
  const [authed, setAuthed] = useState<boolean | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await api.me();
      setAuthed(res.authed);
    } catch {
      setAuthed(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setAuthed(false);
  }, []);

  const gate = (el: React.ReactNode) =>
    authed === null ? (
      <div className="full-loader">
        <Spinner size={26} />
      </div>
    ) : authed ? (
      el
    ) : (
      <Navigate to="/login" replace />
    );

  return (
    <ToastProvider>
      <ScrollToTop />
      <Routes>
        <Route path="/" element={<Landing authed={authed} />} />
        <Route path="/login" element={authed ? <Navigate to="/studio" replace /> : <Login onAuthed={() => setAuthed(true)} />} />
        <Route path="/studio" element={gate(<DashboardPage onLogout={logout} />)} />
        <Route element={gate(<StudioLayout onLogout={logout} />)}>
          <Route path="/studio/create" element={<CreatePage />} />
          <Route path="/studio/campaigns" element={<CampaignsPage />} />
          <Route path="/studio/campaigns/new" element={<NewCampaignPage />} />
          <Route path="/studio/campaigns/:id" element={<CampaignPage />} />
          <Route path="/studio/projects" element={<ProjectsPage />} />
          <Route path="/studio/projects/:id" element={<ProjectPage />} />
          <Route path="/studio/library" element={<LibraryPage />} />
          <Route path="/studio/publish" element={<Navigate to="/studio/library" replace />} />
          <Route path="/studio/connect" element={<ConnectPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </ToastProvider>
  );
}
