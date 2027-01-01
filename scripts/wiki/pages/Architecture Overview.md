# Architecture Overview

A high-level map of how ClassGuard fits together. For per-feature usage, see the pages under each category in the sidebar.

## Components

ClassGuard runs as a set of Docker containers on each node, orchestrated by Compose:

- **API** — Node/Express backend (`/api/v1/*`). All policy decisions, integrations, and data access. Bound to the host loopback for internal callers; reached externally through the frontend proxy.
- **Frontend** — the React admin UI (Vite build) served by nginx, which also terminates TLS and reverse-proxies the API and websocket.
- **PostgreSQL** — primary datastore. In an HA pair, one node is the writable primary and the other a streaming replica.
- **Redis** — cache and the real-time event/log stream backbone.
- **DNS engine** — the network-level filtering resolver (bulk blocklists, category filtering, per-policy resolution).
- **FreeRADIUS** *(optional)* — network access control front-end; see [[RADIUS / NAC|RADIUS NAC]]. Runs on the host, driven by the API.
- **ClassGuard for Mac** *(first version, test Macs only)* — a native Mac app that the server hosts and manages. It currently handles the Screen Recording permission and reports each Mac's status; it doesn't filter, or send screens or app use, yet. See [[Mac App]].

## Two filtering layers

ClassGuard filters at two complementary layers, split by what each does best:

1. **Network (DNS)** — bulk domain blocklists and category filtering for **every** device on the network, including ones that can't run an extension (tablets, TVs, personal phones).
2. **Browser (Chrome extension)** — in-browser enforcement for things DNS can't express: URL-path rules, per-video/category YouTube filtering, safe search, blocking the AI features inside Google Search, lesson whitelists, lockdown testing, and direct-IP bypass protection.

Neither is redundant; each closes the other's blind spots.

## High availability

Nodes form an active/standby cluster with a floating virtual IP. Keepalived (VRRP) holds the VIP on the healthy primary and fails it over if a tracked service (the API, FreeRADIUS) goes unhealthy. The primary takes it back once it works again: VRRP priorities are worked out from the roles, primary first, then by failover priority (`withVrrpPriority` in `services/keepalived.js`). Postgres replicates primary→standby; the standby's database is read-only, so write-path jobs (schedulers, samplers) run only where the DB is writable. [[High Availability]] shows which node holds the VIP and whether every node runs the same VRRP settings.

Calls between nodes that carry data use HTTPS with a certificate that each node makes for itself, separate from the website's. A node sends nothing until the other side shows exactly the certificate it knows. A standby learns it through the database copy, and a new node from the invite. Health checks carry no data and stay separate, so a certificate problem can't cause a failover.

A promoted standby has its own copy of the database from then on, and an old primary that comes back can't know that. So every primary asks the others every 10 seconds (`/ha/role-check`). Copies of one database share the Postgres system identifier, and each promotion raises the timeline, so the primary with the lower timeline was replaced: it empties its DHCP server, turns keepalived off, and waits to be added to the cluster again (`services/replaced.js`).

Each node's DNS engine answers from that node's own Redis cache, so **every node, standby included, keeps its own DNS caches filled**, starting shortly after boot and then every 10 minutes:
- the **website-category map** and **local DNS records** are rebuilt from the node's replicated database, so they match the primary;
- **blocklists** are not stored in the database. Each node downloads them from their source URLs itself: any missing list is fetched at boot, and all lists refresh on the regular blocklist schedule. A standby's copy can therefore briefly lag the primary's after a list changes upstream, and refilling it needs internet access to the list sources. See [[High Availability]].

## Deployment & updates

Each node self-updates from the repository on a schedule; a host-level watcher applies the update and reconciles generated config (firewall, FreeRADIUS, keepalived). See [[Deployment & Updates]].

## Data & privacy

Student browsing data (URLs, titles, optional screenshots) is reported by the extension to **your** ClassGuard server only. One feature passes some of it on, and only if you set it up: with Claude or OpenAI as the provider under [[AI Classifier]], screenshots taken because of a flagged keyword or a blocked page are also sent to that provider. When a school turns on [[AI Chats]], the extension also reports what people type into AI websites; that is encrypted in the database and checked on your own server. The Mac app checks in with that same server about once a minute with the Mac's serial number, name, signed-in user, versions and permission status; the server also records the address it connects from. Screenshots are captured on trigger (policy flag, keyword match, or explicit staff request), not continuously. See [[PRIVACY|https://github.com/manderson20/classguard/blob/main/PRIVACY.md]] in the repository and the [[Screenshots]] and [[Browser History]] pages.

---
_[[Home]] · ClassGuard Help Center_
