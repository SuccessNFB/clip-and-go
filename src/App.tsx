import React, { useCallback, useEffect, useState } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { api } from "./lib/api";
import { Spinner, ToastProvider } from "./lib/ui";
import Landing from "./pages/Landing";
import Login from "./pages/Login";
import StudioLayout from "./pages/StudioLayout";
import CreatePage from "./pages/CreatePage";
import ProjectsPage from "./pages/ProjectsPage";
import ProjectPage from "./pages/ProjectPage";
import LibraryPage from "./pages/LibraryPage";
import PublishPage from "./pages/PublishPage";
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

  return (
    <ToastProvider>
      <ScrollToTop />
      <Routes>
        <Route path="/" element={<Landing authed={authed} />} />
        <Route path="/login" element={authed ? <Navigate to="/studio" replace /> : <Login onAuthed={() => setAuthed(true)} />} />
        <Route
          path="/studio"
          element={
            authed === null ? (
              <div className="full-loader">
                <Spinner size={26} />
              </div>
            ) : authed ? (
              <StudioLayout onLogout={logout} />
            ) : (
              <Navigate to="/login" replace />
            )
          }
        >
          <Route index element={<CreatePage />} />
          <Route path="campaigns" element={<CampaignsPage />} />
          <Route path="campaigns/new" element={<NewCampaignPage />} />
          <Route path="campaigns/:id" element={<CampaignPage />} />
          <Route path="projects" element={<ProjectsPage />} />
          <Route path="projects/:id" element={<ProjectPage />} />
          <Route path="library" element={<LibraryPage />} />
          <Route path="publish" element={<PublishPage />} />
          <Route path="connect" element={<ConnectPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </ToastProvider>
  );
}
