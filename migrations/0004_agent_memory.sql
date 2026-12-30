-- CLIP & GO — mémoire persistante de Clipio (préférences + faits appris d'une conversation à l'autre).
CREATE TABLE IF NOT EXISTS agent_memory (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'fact',
  confidence DOUBLE PRECISION NOT NULL DEFAULT 0.8,
  source TEXT,
  updated_at DOUBLE PRECISION NOT NULL
);
