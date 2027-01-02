-- The filter for staff in Chrome away from school (services/staffFilter.js).
-- Whether it is on and which categories it blocks are in settings, staff_filter.
CREATE TABLE IF NOT EXISTS staff_filter_sites (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  host       VARCHAR(253) NOT NULL UNIQUE,
  action     VARCHAR(5) NOT NULL CHECK (action IN ('block', 'allow')),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- How many pages it blocked. Never who or which site: staff were promised that.
CREATE TABLE IF NOT EXISTS staff_filter_days (
  day     DATE PRIMARY KEY,
  blocked INT NOT NULL DEFAULT 0
);

-- A staff member asks for a site, and someone opens it for them for a while. Apart
-- from unblock_requests, because only people with their own permission may see it.
CREATE TABLE IF NOT EXISTS staff_site_requests (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  host           VARCHAR(253) NOT NULL,
  reason         TEXT,
  status         VARCHAR(8) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied')),
  requested_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at    TIMESTAMPTZ,
  open_until     TIMESTAMPTZ,
  answer_message TEXT,         -- shown to whoever asked
  answer_seen_at TIMESTAMPTZ,  -- when Chrome showed the answer
  emailed_at     TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS staff_site_requests_waiting ON staff_site_requests (user_id, host) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS staff_site_requests_person ON staff_site_requests (user_id);
