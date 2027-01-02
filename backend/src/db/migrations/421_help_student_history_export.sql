-- Help for exporting a student's history (0.95.0). Adds sections and replaces single
-- sentences, so what a school edited itself stays.
DO $$
DECLARE c TEXT[];
BEGIN
  FOREACH c SLICE 1 IN ARRAY ARRAY[
    ARRAY['browser-history', '**Exporting One Student''s History.**', $kb$**Exporting One Student's History.** For an investigation or a records request, you can save everything ClassHawk recorded about one student's browsing as a file.

1. Open **Users** and click the student.
2. Click **More Actions**, then **Export History**.
3. Choose the start and end date. Both days are included. The window shows how many pages there are, and how many were blocked.
4. Click **Download PDF** for a file to print or hand over, or **Download Spreadsheet** to sort and search.

- The file lists each page with its date, time, title and full address, whether it was opened or blocked, and why it was blocked. Times are in your school's time zone.
- A PDF holds up to 10,000 pages of history. For more, choose fewer days or download the spreadsheet.
- Days that ClassHawk no longer keeps can't be exported. The window and the PDF say from when there is history. If you expect a request, export the history before it is deleted.
- **Opened or closed** is in lines from before version 0.95.0. ClassHawk didn't record then whether a page was opened or closed.
- The file holds private student data. Keep and share it as your district's rules for student records say.
- Every export is recorded in the **Device View Audit**: who made it, when, about which student, and for which days.
- It needs the permission **Export Student History**, and **Users (View)** to open the student's page. Only super admins have it at first. In a role limited to some schools, it works for the students of those schools only.$kb$],
    ARRAY['users', '**Export History**', $kb$**Export History** under **More Actions** on a student's page saves their browsing history as a PDF or a spreadsheet. See **Browser History**.$kb$]
  ] LOOP
    UPDATE kb_articles SET content = rtrim(content, E'\n') || E'\n\n' || c[3], content_version = '0.95.0', updated_at = NOW()
    WHERE slug = c[1] AND position(c[2] IN content) = 0;
  END LOOP;
END $$;

UPDATE kb_articles SET content_version = '0.95.0', updated_at = NOW(), content = replace(content,
  E'- opened, reviewed or deleted an AI chat of a student or staff member\n',
  E'- opened, reviewed or deleted an AI chat of a student or staff member\n- exported a student''s browsing history, with the days and the number of pages\n')
WHERE slug = 'device-view-audit' AND content NOT LIKE '%exported a student''s browsing history%';
