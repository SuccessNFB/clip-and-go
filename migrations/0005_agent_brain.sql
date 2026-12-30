-- Clipio — cerveau clipping : veille tendances en cache, lancements et retours de performance.
-- Ces tables sont aussi créées automatiquement à la demande par le Worker.

CREATE TABLE IF NOT EXISTS agent_trends (
  cache_key TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  updated_at DOUBLE PRECISION NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_launches (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  campaign_id TEXT,
  title TEXT NOT NULL,
  request TEXT,
  style TEXT NOT NULL,
  platform TEXT NOT NULL,
  min_dur DOUBLE PRECISION,
  max_dur DOUBLE PRECISION,
  brand_name TEXT,
  brand_category TEXT,
  sound TEXT,
  created_at DOUBLE PRECISION NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_launches_created ON agent_launches(created_at DESC);

CREATE TABLE IF NOT EXISTS agent_feedback (
  id TEXT PRIMARY KEY,
  launch_id TEXT,
  project_id TEXT,
  rating TEXT NOT NULL,
  note TEXT,
  views DOUBLE PRECISION,
  sound TEXT,
  created_at DOUBLE PRECISION NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_feedback_launch ON agent_feedback(launch_id, created_at DESC);
