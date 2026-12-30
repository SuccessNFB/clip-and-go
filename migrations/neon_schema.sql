-- CLIP & GO by SuccessNFB — schéma PostgreSQL (Neon)
-- Base : clip_and_go (projet Neon « CLIP & GO »)
-- Les horodatages (millisecondes) sont en DOUBLE PRECISION pour rester des nombres JSON côté Worker.

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_url TEXT,
  file_name TEXT,
  file_size DOUBLE PRECISION NOT NULL DEFAULT 0,
  chunk_count INTEGER NOT NULL DEFAULT 0,
  uploaded_chunks TEXT NOT NULL DEFAULT '[]',
  platform TEXT NOT NULL DEFAULT 'tiktok',
  style TEXT NOT NULL DEFAULT 'neon',
  language TEXT NOT NULL DEFAULT 'auto',
  clip_count INTEGER NOT NULL DEFAULT 5,
  min_dur INTEGER NOT NULL DEFAULT 15,
  max_dur INTEGER NOT NULL DEFAULT 60,
  engine TEXT NOT NULL DEFAULT 'hyperframes',
  options TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'uploading',
  progress INTEGER NOT NULL DEFAULT 0,
  stage TEXT NOT NULL DEFAULT '',
  error TEXT,
  transcript TEXT,
  duration_sec DOUBLE PRECISION,
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_until DOUBLE PRECISION,
  created_at DOUBLE PRECISION NOT NULL,
  updated_at DOUBLE PRECISION NOT NULL,
  campaign_id TEXT
);

ALTER TABLE projects ADD COLUMN IF NOT EXISTS campaign_id TEXT;

CREATE INDEX IF NOT EXISTS idx_projects_status ON projects(status, created_at);
CREATE INDEX IF NOT EXISTS idx_projects_created ON projects(created_at DESC);

CREATE TABLE IF NOT EXISTS clips (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  idx INTEGER NOT NULL,
  title TEXT NOT NULL,
  hook TEXT,
  description TEXT,
  caption TEXT,
  hashtags TEXT NOT NULL DEFAULT '[]',
  quote TEXT,
  reason TEXT,
  start_sec DOUBLE PRECISION NOT NULL,
  end_sec DOUBLE PRECISION NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,
  scores TEXT NOT NULL DEFAULT '{}',
  video_url TEXT,
  cover_url TEXT,
  render_engine TEXT,
  width INTEGER,
  height INTEGER,
  duration_sec DOUBLE PRECISION,
  size_bytes DOUBLE PRECISION,
  created_at DOUBLE PRECISION NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_clips_project ON clips(project_id, idx);
CREATE INDEX IF NOT EXISTS idx_clips_created ON clips(created_at DESC);

CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  clip_id TEXT,
  project_id TEXT,
  provider TEXT,
  integration_id TEXT,
  integration_name TEXT,
  content TEXT,
  scheduled_at TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled',
  postiz_post_id TEXT,
  error TEXT,
  created_at DOUBLE PRECISION NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_posts_created ON posts(created_at DESC);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at DOUBLE PRECISION NOT NULL
);

CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  brief TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'draft',
  generation_id TEXT,
  error TEXT,
  created_at DOUBLE PRECISION NOT NULL,
  updated_at DOUBLE PRECISION NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_campaigns_created ON campaigns(created_at DESC);

CREATE TABLE IF NOT EXISTS campaign_files (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL,
  folder TEXT NOT NULL,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'file',
  size DOUBLE PRECISION NOT NULL DEFAULT 0,
  storage TEXT NOT NULL DEFAULT 'repo',
  chunk_count INTEGER NOT NULL DEFAULT 0,
  uploaded_chunks TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'uploading',
  created_at DOUBLE PRECISION NOT NULL,
  updated_at DOUBLE PRECISION NOT NULL,
  UNIQUE(campaign_id, folder, name)
);

CREATE INDEX IF NOT EXISTS idx_campaign_files_campaign ON campaign_files(campaign_id, folder, name);

-- Stockage privé des médias (remplace Cloudflare KV) : morceaux binaires ou petits textes.
CREATE TABLE IF NOT EXISTS kv_store (
  key TEXT PRIMARY KEY,
  text_value TEXT,
  data BYTEA,
  expires_at DOUBLE PRECISION,
  created_at DOUBLE PRECISION NOT NULL,
  updated_at DOUBLE PRECISION NOT NULL
);

-- Mémoire persistante de Clipio (préférences + faits appris d'une conversation à l'autre).
CREATE TABLE IF NOT EXISTS agent_memory (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'fact',
  confidence DOUBLE PRECISION NOT NULL DEFAULT 0.8,
  source TEXT,
  updated_at DOUBLE PRECISION NOT NULL
);

-- Veille tendances Clipio (cache), lancements et retours de performance (apprentissage terrain).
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
