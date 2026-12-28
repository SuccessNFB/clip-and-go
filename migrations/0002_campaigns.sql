-- CLIP & GO by SuccessNFB — campagnes (dossier campaigns/<slug>/ dans le dépôt)
CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  brief TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'draft',
  generation_id TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_campaigns_created ON campaigns(created_at DESC);

CREATE TABLE IF NOT EXISTS campaign_files (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL,
  folder TEXT NOT NULL,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'file',
  size INTEGER NOT NULL DEFAULT 0,
  storage TEXT NOT NULL DEFAULT 'repo',
  chunk_count INTEGER NOT NULL DEFAULT 0,
  uploaded_chunks TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'uploading',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(campaign_id, folder, name)
);

CREATE INDEX IF NOT EXISTS idx_campaign_files_campaign ON campaign_files(campaign_id, folder, name);

ALTER TABLE projects ADD COLUMN campaign_id TEXT;
