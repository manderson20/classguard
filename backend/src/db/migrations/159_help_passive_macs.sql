-- Passive Mode and Macs (v0.47.0). Only replaces the shipped sentences.
UPDATE kb_articles SET content_version = '0.47.0', updated_at = NOW(), content =
  replace(replace(replace(replace(content,
    '- Blocking of websites, in Chrome and on the network.
',
    '- Blocking of websites, in Chrome, on the network and in the Mac app''s website filter.
- Closing browsers other than Chrome on Macs.
'),
    '- Anything a person starts: lessons, Penalty Box and lockdown tests.',
    '- Anything a person starts: lessons, Penalty Box, lockdown tests, and locks and app blocks on Macs.'),
    '- Your other filter keeps blocking for these students,',
    '- **On Macs:** the Mac app''s website filter and the Chrome-only switch, on the Mac assigned to the student.
- Your other filter keeps blocking for these students,'),
    '- Not counted: YouTube videos',
    '- **Mac apps** covers connections from students'' Macs, if the Mac app''s website filter is on. Turn it on under **Device Fleet > Mac App** to see results; it blocks nothing in Passive Mode.
- Not counted: YouTube videos')
WHERE slug = 'passive-mode';
