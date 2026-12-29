-- As in migration 107, only updated while they still have the text ClassGuard
-- shipped, so a school's edits are kept.
UPDATE kb_articles SET content_version = '0.32.0', updated_at = NOW(), content =
  $kb$Find lost or stolen Chromebooks and Macs. The two work differently, so each has its own tab.

## Chromebooks

Disable or re-enable a Chromebook remotely through Google Admin, and see its last known network info (access point/SSID) if it has one, via the same data Network Infra uses.

- **No GPS or geolocation data** is exposed for ChromeOS devices by any Google API. This can tell you the last AP it was seen on, not a location on a map.
- The **lock-screen message is a single static, domain-wide setting**, configured once in Google Admin Console. This page can't customize the message per incident.

## Macs

For Macs with the ClassGuard app (see **Mac App**), version 0.4.0 or newer.

1. Find the Mac and click **Mark lost**. You can add a note for other staff.
2. It reports where it is about every 5 minutes. Click the place to open it in Google Maps.
3. When you have it back, click **Mark found**. It stops reporting.

**What it needs.** The Mac has to be on, online and signed in, with Location turned on for ClassGuard. macOS doesn't let a school turn that on silently, so ask for it ahead of time with **Cover the screen until Location is on** under **Mac App**. Macs have no GPS. They work out where they are from nearby Wi-Fi, so expect a building, not a room.

**It doesn't lock the Mac.** Use your MDM for that.

**Treat it as a clue, not proof.** Someone with technical skill who has the Mac could send a false place.

**Privacy.**
- Places from while a Mac was lost are erased 30 days after you mark it found, or sooner with **Erase now**.
- Each Mac's page lists who looked at where it is.
- The ClassGuard menu on the Mac says when the school can see where it is.

**All the time.** By default, only Macs marked lost report. A school can choose **All the time** under **Mac App** instead. Every Mac then reports about every 15 minutes, on and off campus, and only its latest place is kept unless it is lost. Some states limit tracking where students are, so ask your school's attorney first. Someone has to confirm that it follows policy and the law and that families were told, and ClassGuard records who and when. Switching back erases the saved places of Macs that aren't lost.

**Permissions** (see **Roles & Permissions**). **Lost Mode** covers Chromebooks. **Lost Macs** has View to see where Macs are, Edit to mark them lost or found, and Delete to erase places. **Choose when Macs report location** is separate. Only super admins have the Mac ones until you tick them for a role.$kb$
WHERE slug = 'lost-mode' AND md5(content) = 'c4e1b1b89fc2a2438045fdde50f305c7';

UPDATE kb_articles SET content_version = '0.32.0', updated_at = NOW(), content =
  replace(replace(replace(replace(content,
    $kb$- Checks in with your server$kb$,
    $kb$- Can do the same for the Location permission, and reports where a Mac is once you mark it lost (see **Lost Mode**).
- Checks in with your server$kb$),
    $kb$- **Keep the app up to date** — see$kb$,
    $kb$- **Cover the screen until Location is on** — the same setup screen for Location, so a Mac can already be found when it goes missing. Off by default. Needs version 0.4.0 of the app.
- **Finding lost Macs** — whether Macs report where they are only when marked lost (the default) or all the time. See **Lost Mode**.
- **Keep the app up to date** — see$kb$),
    $kb$whether Screen Recording is on, whether it$kb$,
    $kb$whether Screen Recording and Location are on, whether it$kb$),
    $kb$**Install with an MDM.**$kb$,
    $kb$From version 0.4.0, the setup screen never covers a Mac while an administrator of that Mac is signed in, so nobody locks themselves out. Students need standard accounts to see it.

**Install with an MDM.**$kb$)
WHERE slug = 'mac-app' AND md5(content) = '9e5b225af1d080f38de187dc67864fd9';
