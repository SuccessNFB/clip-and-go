-- CLIP & GO by SuccessNFB — campagnes en stockage privé (D1 + KV), plus rien dans le dépôt public.
-- Les fichiers déjà stockés dans le dépôt doivent d'abord être recopiés dans KV par
-- `node scripts/migrate-campaigns-to-kv.mjs` (voir docs/CAMPAGNES.md) avant cette migration.
UPDATE campaign_files SET storage = 'kv' WHERE storage = 'repo';
