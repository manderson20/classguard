-- Website list imports: which sites a person categorized from an uploaded
-- list, so the import can be shown in a history and undone.
-- The file itself is never stored.

CREATE TABLE IF NOT EXISTS category_imports (
  id          UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  name        VARCHAR(200) NOT NULL,
  site_count  INT          NOT NULL DEFAULT 0,
  created_by  UUID         REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS category_import_items (
  import_id   UUID         NOT NULL REFERENCES category_imports(id) ON DELETE CASCADE,
  domain      VARCHAR(253) NOT NULL,
  category_id UUID         NOT NULL REFERENCES website_categories(id) ON DELETE CASCADE,
  -- The domain_categories rows this import changed, to put back on undo.
  previous    JSONB        NOT NULL DEFAULT '[]',
  PRIMARY KEY (import_id, domain)
);
