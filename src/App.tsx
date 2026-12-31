import React, { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { api } from "./lib/api";
import { Spinner, ToastProvider } from "./lib/ui";
import Landing from "./pages/Landing";

// Studio chargé à la demande : l'accueil s'affiche vite et chaque page n'est
// téléchargée que lorsqu'on l'ouvre (build plus léger, premier chargement réduit).
const Login = lazy(() => import("./pages/Login"));
const StudioLayout = lazy(() => import("./pages/StudioLayout"));
const ChatPage = lazy(() => import("./pages/ChatPage"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const SessionPage = lazy(() => import("./pages/SessionPage"));
const LibraryPage = lazy(() => import("./pages/LibraryPage"));
const CampaignsPage = lazy(() => import("./pages/CampaignsPage"));
const NewCampaignPage = lazy(() => import("./pages/NewCampaignPage"));
const CampaignPage = lazy(() => import("./pages/CampaignPage"));
const CampaignMediaPage = lazy(() => import("./pages/CampaignMediaPage"));

const pageLoader = (
  <div className="full-loader">
    <Spinner size={26} />
  </div>
);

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
    authed === null ? pageLoader : authed ? el : <Navigate to="/login" replace />;

  return (
    <ToastProvider>
      <ScrollToTop />
      <Suspense fallback={pageLoader}>
        <Routes>
        <Route path="/" element={<Landing authed={authed} />} />
        <Route path="/login" element={authed ? <Navigate to="/studio" replace /> : <Login onAuthed={() => setAuthed(true)} />} />
        <Route element={gate(<StudioLayout onLogout={logout} />)}>
          <Route path="/studio" element={<DashboardPage />} />
          <Route path="/studio/chat" element={<ChatPage />} />
          <Route path="/studio/library" element={<LibraryPage />} />
          <Route path="/studio/campaigns" element={<CampaignsPage />} />
          <Route path="/studio/campaigns/new" element={<NewCampaignPage />} />
          <Route path="/studio/campaigns/:id" element={<CampaignPage />} />
          <Route path="/studio/campaigns/:id/media" element={<CampaignMediaPage />} />
          <Route path="/studio/session/:id" element={<SessionPage />} />
          <Route path="/studio/projects/:id" element={<SessionPage />} />
          <Route path="/studio/create" element={<Navigate to="/studio" replace />} />
          <Route path="/studio/projects" element={<Navigate to="/studio/library" replace />} />
          <Route path="/studio/publish" element={<Navigate to="/studio/library" replace />} />
          <Route path="/studio/connect" element={<Navigate to="/studio" replace />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </ToastProvider>
  );
}
