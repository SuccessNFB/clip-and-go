-- CLIP & GO by SuccessNFB — schéma D1
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_url TEXT,
  file_name TEXT,
  file_size INTEGER NOT NULL DEFAULT 0,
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
  duration_sec REAL,
  attempts INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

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
  start_sec REAL NOT NULL,
  end_sec REAL NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,
  scores TEXT NOT NULL DEFAULT '{}',
  video_url TEXT,
  cover_url TEXT,
  render_engine TEXT,
  width INTEGER,
  height INTEGER,
  duration_sec REAL,
  size_bytes INTEGER,
  created_at INTEGER NOT NULL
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
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_posts_created ON posts(created_at DESC);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
