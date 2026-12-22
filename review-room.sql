-- Separate review-only migration. Existing leaderboard tables stay unchanged.
CREATE TABLE IF NOT EXISTS review_rooms (
  code TEXT PRIMARY KEY, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, creation_nonce TEXT NOT NULL,
  closed INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 0,
  phase TEXT, state_json TEXT, state_received_at INTEGER, deadline_at INTEGER
);
CREATE INDEX IF NOT EXISTS review_rooms_expiry ON review_rooms(expires_at);
CREATE TABLE IF NOT EXISTS review_room_members (
  room_code TEXT NOT NULL REFERENCES review_rooms(code) ON DELETE CASCADE,
  id TEXT NOT NULL, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
  is_host INTEGER NOT NULL DEFAULT 0, joined_at INTEGER NOT NULL,
  PRIMARY KEY (room_code,id)
);
CREATE INDEX IF NOT EXISTS review_room_member_order ON review_room_members(room_code,joined_at,id);
CREATE TABLE IF NOT EXISTS review_room_actions (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  room_code TEXT NOT NULL REFERENCES review_rooms(code) ON DELETE CASCADE,
  player_id TEXT NOT NULL, request_id TEXT NOT NULL, request_json TEXT NOT NULL,
  action_json TEXT NOT NULL, answer_key TEXT, created_at INTEGER NOT NULL,
  UNIQUE (room_code,player_id,request_id), UNIQUE (room_code,player_id,answer_key)
);
CREATE INDEX IF NOT EXISTS review_room_action_cursor ON review_room_actions(room_code,seq);
CREATE TABLE IF NOT EXISTS review_room_rate (
  bucket TEXT NOT NULL, minute INTEGER NOT NULL, n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket,minute)
);
CREATE INDEX IF NOT EXISTS review_room_rate_minute ON review_room_rate(minute);
