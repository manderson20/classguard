# Deployment & Updates

How ClassHawk nodes are updated and kept in sync. Check for and schedule updates in the app under [[System Updates]]. For node health, see [[High Availability]] and [[System Health]].

## Update model

Each node runs a host-level **update watcher** on a timer. When an update is scheduled, the watcher pulls the newest version of the server's channel from the repository, rebuilds the containers, runs database migrations, and reconciles generated host config (firewall rules, FreeRADIUS, keepalived, monitoring agent).

- Updates are **scheduled per version**, cluster-wide — every active node is offered the same target version.
- A lower version is never installed, because database changes don't run backwards.
- A version bump is required for the update flow to offer an update; deploying without bumping the version does nothing.
- While it runs, the watcher reports its current step every few seconds. The admin UI shows the progress of every node and picks up again after the restart.
- The watcher retries the completion handshake while the API is still booting, so a slow start doesn't wedge the update.
- The flow is **self-healing**: a deploy that crashes mid–container-recreate is detected and finished on the watcher's next tick, and a stale in-progress marker can't block future updates.
- Each update also **backfills missing HA settings** (the virtual IP and the public domain) in a node's environment file from the replicated database, so a node restored from an older backup heals itself. Values that are already set are never overwritten.
- After an update, open pages that show the progress bar **load the new admin UI by themselves** once every server is done and the site serves the new version. A page someone has used waits until they open another one. Other open pages need a normal reload, which is enough: the app shell is served with `Cache-Control: no-cache`, while the hashed JS/CSS bundles stay cached long-term.

## Stable and development versions

| Channel | Branch | For |
|---------|--------|-----|
| **Stable** | `main` | Servers a school depends on. The default. |
| **Development** | `dev` | A separate test server. Gets every new version right away. |

For now all work goes straight to `main`, so Development has nothing newer than Stable. `CONTRIBUTING.md` in the repository has the steps to start using `dev`.

A super admin chooses the channel under [[System Updates]]. It counts for the whole cluster, because its servers share one database. Switching installs nothing by itself. A server whose version is newer than the newest stable one keeps it until stable catches up; a restore point is the way back sooner.

A test server should be its own installation, not a member of the school's cluster, and work with made-up students.

## Versioning

ClassHawk uses `MAJOR.MINOR.PATCH`:

- **MAJOR** — breaking changes or milestone releases
- **MINOR** — new features or significant additions
- **PATCH** — bug fixes and minor improvements

The version lives in `VERSION`, the backend and frontend `package.json`, the UI footer, and `CHANGELOG.md` — all bumped together per release.

Once `dev` is in use, work towards 0.60.0 is numbered `0.60.0-dev.1`, `0.60.0-dev.2` and so on. That leaves `0.59.1` free for an urgent fix to a stable 0.59.0.

The **Chrome extension** has its own version (`chrome-extension/package.json`), bumped only when extension code changes. On update, an extension-builder container on every server packs and signs the new `.crx` and publishes it with an `update.xml` manifest under `/downloads/`; managed Chrome devices pick it up through Chrome's normal extension auto-update, usually within a few hours. The key that signs it is made on a new install and given to every server of a cluster; the **High Availability** page shows which servers have it.

**ClassHawk for Mac** has its own version too (`mac-app/packaging/Info.plist`). The signed installer is built once per Mac app release and ships inside the server, so there's nothing for a school to build or upload. After an update, Macs install the matching version by themselves, and the [[Mac App]] page marks any that haven't yet.

## Order of a release

1. In the pull request to `main`, bump the version and add its section to `CHANGELOG.md`.
2. Merge it (CI has to be green). This publishes the [GitHub release](https://github.com/manderson20/classguard/releases) and this wiki.
3. Schedule the update for all nodes under **System Updates**.
4. Watch the rollout in the progress bar; the virtual IP should stay put (a graceful reload keeps VRRP state).
5. Verify the change live: each node's `/health` reports the new version, and for an extension release `/downloads/update.xml` lists the new extension version.

**Once `dev` is in use,** these steps replace the first two:

1. In the pull request to `dev`, bump the version and add its section to `CHANGELOG.md`.
2. Merge it (CI has to be green). This publishes a [GitHub release](https://github.com/manderson20/classguard/releases) marked as a pre-release, and test servers can install it.
3. When `dev` is ready for daily use, merge one more pull request to `dev` that only sets the final number, such as 0.60.0, and turns the changelog sections of its development versions into one. Install it on the test server and try it.
4. Run `scripts/make-stable.sh 0.60.0`, push the branch it makes, and open a pull request from it to `main`. It holds exactly the files that were tested. Merge it with a merge commit. The release becomes the latest one and this wiki is published.

**An urgent fix to the stable version** goes in a pull request straight to `main` with the next patch number, such as 0.59.1. Merge `main` into `dev` afterwards. `make-stable.sh` refuses a version that lacks such a fix.

## High availability during updates

Nodes update one at a time in practice; the floating VIP stays on whichever node is healthy. If a standby is mid-update, the primary keeps serving. See [[High Availability]] for failover behavior and the difference between a VIP move and a database promotion.

## Rollback

Every update first saves a **restore point** on the primary: the installed version and a full copy of the database. If it can't be made, the update stops before changing anything. To roll back, a super admin picks it under [[Backup & Restore|Backup and Restore]]; when the site doesn't load, run `infrastructure/restore-points/restore-points.sh` on the primary.

The older version is built and its database loaded next to the current one before anything is switched, and a failed or interrupted restore puts back what was there. A standby gets the database through replication and switches to the same version by itself. Data recorded after the restore point is left out, but it stays in the restore point made just before going back.

Every standby fetches its own copy of each restore point through the primary's database connection, encrypted, and checks it against the original. The copy runs apart from updates at low priority, and continues where it stopped after an interruption. Deleting a restore point deletes the copies, but losing the primary's files doesn't. After a standby is promoted, its copies can be restored like any other restore point.

## Backups

Configuration and identity material are exported via the encrypted backup workflow before a major change — see [[Backup & Restore|Backup and Restore]]. Scheduled backups can also run automatically (daily or weekly, with retention) on the primary node, and be sent to an SFTP server such as a NAS. Restoring such a file targets a fresh node; over a populated database it is intentionally refused. The steps for a new server, and for restoring a full database dump, are in section 8 of [DEPLOYMENT.md](https://github.com/manderson20/classguard/blob/main/DEPLOYMENT.md).

---
_[[Home]] · ClassHawk Help Center_

## Changing the web address

**High Availability > Site Address** moves ClassHawk to another domain name. Both names work, with one certificate, until the old one is removed. Every server follows from the shared database, so there is nothing to change in an environment file. See [[Change the Site Address]].
