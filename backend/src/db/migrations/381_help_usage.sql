-- The help article of ClassGuard Usage, which replaces Staff Analytics. The text is
-- only replaced where a school didn't edit it.
UPDATE kb_articles SET title = 'ClassGuard Usage', page_paths = ARRAY['/admin/usage', '/admin/staff-analytics']
WHERE slug = 'staff-analytics' AND title = 'Staff Analytics';
UPDATE kb_articles SET page_paths = ARRAY['/admin/usage', '/admin/staff-analytics'] WHERE slug = 'staff-analytics';

UPDATE kb_articles SET content_version = '0.82.0', updated_at = NOW(), content = $kb$How staff use ClassGuard, and who changed what. Students are never counted here.

Choose **7 Days**, **30 Days** or **School Year**, which starts on August 1. With more than one school, you can also choose a building. **Export** downloads what you see.

## Overview

- **Staff Who Used It** counts everyone who used a feature or opened a page, out of all staff accounts that are turned on.
- **Classes Started** leaves out classes that the bell schedule started by itself.
- **Features** shows how many staff used each feature, how much, and the change from the same number of days before. Click a feature to see who used it.
- **Pages** shows which pages staff open. ClassGuard counts these since the update that added this page, so older use isn't there. It keeps one count per person, page and day for about two years, not a list of clicks.

## Teachers

Everyone with a staff account. **Haven't Used It** lists people who may need help getting started.

**Last Used** looks back about two years. It only knows pages opened since the update that added this page, and before that the features people used.

**Device Activity** is how much of a teacher's scheduled periods their students spent active on a device, whether or not a class was started. It needs period times in **Bell Schedule**.

## Changes

Settings, policies, people, devices and everything else staff changed outside their classroom: when, who, which area and what. Choose an area to shorten the list.

- Under a change you see which fields were sent, never what was typed in them, so no passwords or keys are kept.
- Before the update that added this page, only some changes were recorded.
- Lines by **ClassGuard** are things it did by itself, such as a nightly sync.
- What someone did while viewing ClassGuard as a teacher is under **Impersonation Audit**.
- A building here is the building of the person who made the change.

## Who can open it

**ClassGuard Usage** under **Roles & Permissions** opens **Overview** and **Teachers**. It also works for a role limited to some schools, which then only sees the staff of those schools. **Changes** is a separate permission, because it shows the whole district's changes with names.

## Zabbix

The ClassGuard System template has a **Use by Staff** page with these totals: staff active, classes, ClassPulse, locks, requests and changes. They are counts only, without names. Import the template again after an update to get it.$kb$
WHERE slug = 'staff-analytics' AND md5(content) = '1913f2aa8f4b601e214f230b70be9941';

UPDATE kb_articles SET content = replace(content, '**Device activity** under **Staff Analytics**', '**Device Activity** under **ClassGuard Usage**'), updated_at = NOW()
WHERE slug = 'bell-schedule' AND position('**Device activity** under **Staff Analytics**' in content) > 0;
UPDATE kb_articles SET content = replace(content, '**Staff Analytics**', '**ClassGuard Usage**'), updated_at = NOW()
WHERE position('**Staff Analytics**' in content) > 0;
