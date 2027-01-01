-- Help for Passive Mode (v0.42.0).
INSERT INTO kb_articles (slug, title, category, content, page_paths, content_version) VALUES (
  'passive-mode', 'Passive Mode', 'Policies & Safety',
  $kb$Runs ClassGuard beside another filter, for as long as you like. ClassGuard records what it would have blocked, without blocking it, so you can adjust your policies before you switch.

**Only use it while another filter protects your students.** With Passive Mode on, ClassGuard blocks no websites, except for test classes.

**Turning it on or off.** Only super admins can, and both ask you to type CONFIRM. It has no end date and stays on through restarts and updates, on every server of a cluster. A blue bar at the top reminds admins. Student devices follow within about two minutes. **Dry Run Mode**, under System, is the short version for troubleshooting: it ends by itself after at most 4 hours.

**Off while it's on**
- Blocking of websites, in Chrome and on the network.
- Safe search, YouTube limits, the switches for AI in Google Search, and the limit to school Google accounts. Make sure your other filter covers these.
- Blurred pictures, and automatic blocking of unknown websites. **Site Review** still lists the sites it would have blocked, for you to decide.

**Still on**
- Browsing history, screenshots, safety alerts and AI chats.
- Anything a person starts: lessons, Penalty Box and lockdown tests. On the network, lessons and Penalty Box don't block. A class that starts by itself from the bell schedule counts as a lesson too.
- The setup screen on Macs, if you use it.

**Test classes.** Add classes whose students get real blocking while everyone else stays passive, to test your policies or to move over a few classes at a time. It applies to each student all day, not only during that class.
- **In Chrome:** everything in the student's policy, wherever they're signed in to Chrome with the ClassGuard extension, at school and at home. Changes take about two minutes.
- **On the network:** only while the student is signed in to that Chrome and the device uses ClassGuard's DNS. The DNS filter recognizes a device by its network address, so a device it can't link to a student stays passive. With more than one server, a device that asks the other server for DNS can stay passive too.
- Your other filter keeps blocking for these students, unless you leave them out of it. To see ClassGuard's blocking by itself, turn the other filter off for the same students.
- Their blocks are real, so they aren't counted in the results below.

**What would be blocked**
- **Pages students opened** counts web pages in students' Chrome. **Tried** is how often a page started to load, and **Opened** is how often it finished. A site that was tried but never opened was usually blocked by the other filter as well.
- **School network only** means only the DNS Network Policy would block the site, so it would open at home.
- **Network lookups** covers every device that uses ClassGuard's DNS, staff included. Ads and trackers count too, so the numbers are much higher. It stays empty if your devices don't use ClassGuard for DNS.
- Not counted: YouTube videos and categories, pictures that would have been blurred, and searches.
- Results hold no student names and are kept for 400 days. **Download CSV** gives the same first three columns as GoGuardian's top blocked websites report.

**Comparing with another filter**
1. Export the blocked websites from the other filter as a CSV file.
2. Open **Compare with another filter**, choose the file, check the two columns and pick a student policy.
3. Look at the three lists:
   - **Only the other filter:** ClassGuard would let these open. To block them here too, use **Import Website List** with the same file.
   - **Only ClassGuard:** students opened these, and ClassGuard would have blocked them. Allow the ones that are fine.
   - **Both:** both filters block these.

The file is checked against your rules as they are now, and isn't saved. Other filters often block only part of a site, such as the AI features of a search engine, so not every difference needs a change.

**Permission:** "Passive Mode results" under Roles & Permissions. View shows the results and the comparison. Delete clears the results. "Passive Mode test classes" lets someone choose those classes; only super admins have it until you add it to a role.$kb$,
  ARRAY['/admin/passive-mode'], '0.42.0'
) ON CONFLICT (slug) DO NOTHING;
