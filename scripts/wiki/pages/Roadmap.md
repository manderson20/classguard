# Roadmap

Where active work stands and what's next. The live, itemized backlog lives in the [issue tracker](https://github.com/manderson20/classguard/issues) and the project board; this page is the narrative overview. Work is grouped by area (matching the issue labels).

## 🌐 RADIUS / NAC

The network access control layer — BYOD Wi-Fi (Google-credential auth gated by OU), corporate MAC-auth device onboarding, and manual add/block. Core flows are in production.

- DHCP subnet design (greenfield) and rollout
- Migrate remaining building Wi-Fi networks onto the ClassGuard RADIUS profile
- Classroom pilot planning
- Disconnect/CoA on session termination (today a session delete flips a database flag; no live disconnect is sent)
- EAP-TLS device-certificate auth (corporate onboarding is MAC-auth today)

## 📈 Monitoring

- Zabbix server upgrade and dashboard import validation
- ~~Scheduled backups with a retention policy and UI~~ — shipped in v0.17.0 ([[Backup & Restore|Backup and Restore]])
- Restore-runbook rehearsal on a fresh node pair

See [[Monitoring & Wallboard]].

## 🛡️ Extension & Safety

- Extension rollout testing against a scoped test OU before wider deployment
- Lockdown Tests beyond Chromebooks: Safe Exam Browser for Mac and Windows laptops, with Chromebooks keeping the extension soft lock (research and device testing phase)
- Ongoing tuning of keyword and category filtering

## 💻 ClassGuard for Mac

A first version ships with the server for test Macs: it handles the Screen Recording permission and reports each Mac's status. See [[Mac App]].

- Testing on a real Mac, then notarization by Apple
- Finding lost Macs (planned)
- App-use reports, full-screen monitoring and teacher app blocking (planned)

## 🏫 Schools

- ~~Schools from Google OUs and OneRoster~~ — shipped in v0.19.0 ([[Roster Sync]])
- In-School Suspension roles and SCORM sharing, scoped by school (planned)

## ⚙️ Platform & HA

- New production node pair; current pair becomes the staging/dev environment
- Backup/restore workflow hardening (config, identity keys, host files, database)
- Routine cleanup of test-only artifacts

## How this maps to issues

Each area above is an issue **label**. Milestones group issues into phases. Open the [project board](https://github.com/manderson20/classguard/projects) to see status at a glance, or filter issues by label:

- `area:radius` · `area:monitoring` · `area:extension` · `area:platform` · `area:docs`

---
_[[Home]] · ClassGuard Help Center_
