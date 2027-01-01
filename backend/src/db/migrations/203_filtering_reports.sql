-- The filtering report ClassGuard makes by itself every month (v0.57.4).
-- Schools have to be able to show for at least 10 years that their filter was
-- working (E-Rate), so nothing deletes these. The PDF is kept as text because
-- a backup file is JSON.
CREATE TABLE filtering_reports (
  month          CHAR(7) PRIMARY KEY,            -- '2027-01', on the school's calendar
  summary        JSONB,
  pdf_base64     TEXT NOT NULL,
  generated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  emailed_at     TIMESTAMPTZ,
  emailed_to     TEXT,
  email_error    TEXT,                           -- why the last try failed
  email_tried_at TIMESTAMPTZ
);

-- Only replaces shipped text.
UPDATE kb_articles SET content_version = '0.57.4', updated_at = NOW(), content = replace(content,
  'A parent''s report about one student is on that student''s page under **Users**.',
  '**Monthly Filtering Report**

Enter one or more email addresses and ClassGuard sends last month''s filtering report early on the 1st. It shows how many days the filter was working, what it blocked and which lists it used, without student names. The first one comes the morning after you turn it on. **Send Last Month''s Now** sends it right away.

- Every monthly report stays here. ClassGuard never deletes one, and they are included in backups.
- If an email can''t be sent, the reason is shown next to the report, and ClassGuard tries again every morning. Zabbix warns about it too.
- While **Passive Mode** is on, ClassGuard doesn''t block, and the report says so. Keep the reports of the filter that does.

**For E-Rate audits:** USAC asks schools to keep proof for at least 10 years after the funding year that the filter was installed and working. Also keep the bills for the filter, your internet safety policy, and the notice and minutes of the public meeting about it.

A parent''s report about one student is on that student''s page under **Users**.')
WHERE slug = 'reports' AND strpos(content, '**Monthly Filtering Report**') = 0;
