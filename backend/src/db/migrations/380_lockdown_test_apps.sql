-- Apps that may stay open on students' Macs, Windows and Linux computers during a
-- lockdown test, besides Chrome. One ID per app, for every system
-- (services/appFamilies.js).
CREATE TABLE IF NOT EXISTS lockdown_test_apps (
  app_id   TEXT PRIMARY KEY,
  app_name TEXT NOT NULL,
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
