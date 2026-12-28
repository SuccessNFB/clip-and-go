import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { Icon, Logo, Spinner } from "../lib/ui";

export default function Login({ onAuthed }: { onAuthed: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!password.trim() || loading) return;
    setLoading(true);
    setError("");
    try {
      await api.login(password.trim());
      onAuthed();
      navigate("/studio", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Connexion impossible.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      <div className="login-glow" />
      <header className="login-head">
        <Link to="/" className="nav-logo">
          <Logo />
        </Link>
      </header>
      <form className="login-card" onSubmit={submit}>
        <span className="kicker">Accès privé</span>
        <h1>Entrez dans le studio</h1>
        <p className="login-sub">
          Le studio est protégé par un code d'accès pour garder vos projets, votre quota IA et votre moteur de rendu
          rien que pour vous.
        </p>
        <label className="field">
          <span>Code d'accès</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Votre code d'accès studio"
            autoFocus
            autoComplete="current-password"
          />
        </label>
        {error && (
          <div className="alert alert-err">
            <Icon name="alert" size={16} /> {error}
          </div>
        )}
        <button className="btn btn-primary btn-lg btn-block" disabled={loading || !password.trim()}>
          {loading ? <Spinner size={18} /> : <Icon name="arrow" size={18} />} Ouvrir le studio
        </button>
        <Link to="/" className="login-back">
          ← Retour à l'accueil
        </Link>
      </form>
    </div>
  );
}
