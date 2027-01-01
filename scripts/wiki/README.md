# Wiki generation & maintenance

The GitHub wiki is **generated**, not hand-edited: anything changed directly on
the wiki is replaced at the next release. Its content comes from two sources:

1. **Help articles**: the ones ClassGuard ships in its database migrations
   (`kb_articles`). They're also the in-app Help Center. This covers every
   feature and admin page.
2. **Operations pages**: `scripts/wiki/pages/*.md` (Architecture Overview,
   Deployment & Updates, Monitoring & Wallboard, Roadmap).

A school can edit its own articles under **Help** in the app. Those edits stay on
that server and don't reach the wiki.

## Updating the wiki

Do this in the same pull request as the change it describes:

- **A help article:** add a migration. See `107_help_articles_0_19.sql` for the
  pattern: update an article only while it still has a text ClassGuard shipped
  (compared by md5), so a school's own edits are kept, and set `content_version`
  to the new release.
- **An operations page:** edit its file in `scripts/wiki/pages/`.

Merging a new `VERSION` to `main` (the stable version) then publishes the wiki
(`.github/workflows/release.yml`). On a pull request, the same job builds the wiki
without publishing it and lists the pages that would change.

The generated **Doc Status** page flags pages that haven't changed for two or more
minor releases. They may need a review.

## Privacy

The wiki is **public**. Never include district-identifying information —
real domains, SSIDs, private IPs, hostnames, or building names. Keep everything
generic. The generator does not add any of this, but hand-edited `pages/*.md`
and Help articles must stay clean too.

## Files

| File | Purpose |
|---|---|
| `generate.mjs` | Pure generator: KB JSON + `VERSION` + `pages/` → wiki markdown |
| `export-kb.js` | Dumps `kb_articles` to JSON (run in the API container) |
| `pages/*.md` | Source for the operations pages (hand-edited) |
