# Roadmap

Where active work stands and what's next. The live, itemized backlog lives in the [issue tracker](https://github.com/manderson20/classguard/issues) and the project board; this page is the narrative overview. Work is grouped by area (matching the issue labels).

## 🌐 Network Access (RADIUS)

The network access control layer — BYOD Wi-Fi (Google-credential auth gated by OU), corporate MAC-auth device onboarding, and manual add/block. Core flows are in production.

- DHCP subnet design (greenfield) and rollout
- Migrate remaining building Wi-Fi networks onto the ClassGuard RADIUS profile
- Classroom pilot planning
- ~~Disconnect a device from the Sessions list~~ — shipped in v0.21.0
- ~~EAP-TLS device-certificate auth~~ — shipped in v0.26.0 ([[Network Access (RADIUS)]])

## 📈 Monitoring

- Checking the Zabbix template's numbers on a real server (tested on Zabbix 8.0.1 and 7.0.33 with made-up data)
- ~~Scheduled backups with a retention policy and UI~~ — shipped in v0.17.0 ([[Backup & Restore|Backup and Restore]])
- Restore rehearsal on a real node pair (a single server was rehearsed in v0.26.1)
- ~~Going back after an update~~ — restore points shipped in v0.45.0, with copies on standby servers in v0.49.0

See [[Monitoring & Wallboard]].

## 🛡️ Extension & Safety

- Extension rollout testing against a scoped test OU before wider deployment
- Lockdown Tests beyond Chromebooks: Safe Exam Browser for Mac and Windows laptops, with Chromebooks keeping the extension soft lock (research and device testing phase)
- Ongoing tuning of keyword and category filtering

## 💻 ClassGuard for Mac

The app ships with the server and keeps itself up to date. It handles the Screen Recording and Location permissions, reports each Mac's status, and helps find lost Macs. See [[Mac App]] and [[Lost Mode]].

- Testing on a real Mac
- ~~App-use reports, full-screen monitoring and teacher app blocking~~ — shipped in v0.47.0

## 🏫 Schools

- ~~Schools from Google OUs and OneRoster~~ — shipped in v0.19.0 ([[Roster Sync]])
- In-School Suspension roles and SCORM sharing, scoped by school (planned)

## ⚙️ Platform & HA

- Moving the current servers into production, with a separate development server to try new versions on first
- ~~Stable and development versions~~ — shipped in v0.53.0
- Routine cleanup of test-only artifacts

## How this maps to issues

Each area above is an issue **label**. Milestones group issues into phases. Open the [project board](https://github.com/manderson20/classguard/projects) to see status at a glance, or filter issues by label:

- `area:radius` · `area:monitoring` · `area:extension` · `area:platform` · `area:docs`

---
_[[Home]] · ClassGuard Help Center_
