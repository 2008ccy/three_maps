-- Cloudflare D1 schema for Three Living Maps (三张活地图) public feedback.
-- Run this once in Cloudflare Dashboard -> Storage & Databases -> D1 -> Console.

CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY,
  map_id TEXT NOT NULL CHECK (map_id IN ('domain', 'ecosystem', 'cognition')),
  node_id TEXT,
  type TEXT NOT NULL CHECK (type IN ('内容错误', '链接问题', '使用体验', '其他建议')),
  content TEXT NOT NULL,
  nickname TEXT,
  reference_url TEXT,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT '待核实' CHECK (status IN ('待核实', '已采纳待修改', '已完成', '暂不采纳')),
  reply TEXT,
  resolution TEXT,
  release_version TEXT,
  is_public INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  internal_notes TEXT,
  request_key TEXT UNIQUE,
  request_hash TEXT
);

CREATE INDEX IF NOT EXISTS idx_feedback_public_order
  ON feedback (is_public, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_feedback_public_map
  ON feedback (is_public, map_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_feedback_public_type
  ON feedback (is_public, type, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_feedback_public_status
  ON feedback (is_public, status, created_at DESC, id DESC);
