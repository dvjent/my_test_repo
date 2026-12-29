# Hello Video

Two people can share camera and microphone tracks using one Node server, WebSocket signaling and a mediasoup worker. Selecting Start video chat enters an in-memory queue. The server picks a random eligible waiting peer. Next closes both media transports on each side, then requeues both users. The last partner is excluded while either still remembers that pairing. With only two people, both wait for someone else. This exclusion lasts within the connection and does not block someone who reconnects. Calls are forwarded through the server. There is no recording or account system. An external TURN relay is optional.

## Text chat

During a match, use Enter or the send button. The server relays plain text over the signaling socket only to the active pair. Messages are visible to the server in transit and are not saved to a database or browser storage. Each browser keeps up to 100 messages in the current view. Next, hang-up and partner changes clear the view and draft. Messages are limited to 500 UTF-16 code units and ten sends per five seconds per socket.

## Try it locally

Use Node 24 on Linux x64 with ports 3000 and 40000 free. Run the following in this checkout.

    npm ci
    npm run build
    npm start

Alternatively use Docker Compose 2.24+ with `docker compose up --build`. Visit http://localhost:3000, select Start video chat and grant permissions. Repeat in a second browser profile. Use headphones. Add a third profile to test Next. Stop, to the left of Next below the video, stops matching and releases local devices. Use Start in the same spot to resume without reloading. Microphone and camera mute settings carry over. The other participant automatically rejoins the queue.

For the automated test, install Python Playwright and Chromium. With the app running, run `APP_URL=http://localhost:3000 python3 tests/call.py`. Set CHROME to the browser binary if needed. The test uses synthetic devices and checks incoming video, audio samples, partner switching, controls and teardown.

## Upgrade an existing Hello World host

Keep main on the previous release until the server is ready. A manual workflow on a feature branch tests the image without deploying. The main branch deploys after CI succeeds. Deploying interrupts calls.

On the existing Ubuntu server, `bash deploy/enable-video DOMAIN PUBLIC_IPV4` automates steps 1, 3 and 4 below once DNS points directly at the host. It adds a dedicated Nginx site, obtains a certificate interactively with Certbot, reloads Nginx, updates the env file and backs up the old receiver as hello-receive.before-video. You must still permit TCP and UDP 40000 and verify deployment.

1. Prepare a dedicated DNS hostname pointing to the server and a valid HTTPS certificate. Keep other virtual hosts intact. Use deploy/video-nginx.conf.example in the new TLS server block. Test with sudo nginx -t before reloading. Browsers cannot use the camera on a plain HTTP public IP.
2. Check that port 40000 is free on the server. Permit inbound UDP and TCP 40000 at the provider and host firewalls. Map the same ports through NAT if present. Media goes directly to the server, outside the HTTP proxy. Some restrictive networks may require TURN.
3. With sudoedit add ANNOUNCED_ADDRESS set to the public IPv4 address in /etc/hello-world/.env. Keep the existing demo variables if desired. The default 127.0.0.1 only works locally.
4. Save the old /usr/local/sbin/hello-receive for rollback. From a reviewed checkout of this revision install the updated receiver with `sudo install -o root -g root -m 755 deploy/receive /usr/local/sbin/hello-receive`. Preserve the existing SSH account and GitHub secrets. Do not repeat the initial setup.
5. Promote the tested revision to main, verify HTTPS and test a call from two different networks. The web port now binds only to 127.0.0.1:3000. Docker publishes port 40000 for media. The receiver rolls back failed HTTP checks. For a manual rollback to the original static app restore the old receiver before redeploying the prior Git revision.

This demo permits anonymous random video chat. Before sharing widely review access controls and rate limits, monitor host capacity and plan for TURN. A single worker and the small server budget are intended for light testing.

## Fresh Ubuntu server only

The server must accept SSH on port 22 from GitHub Actions. Review deploy/setup and deploy/receive first. The setup installs Docker if missing, enables it, creates a dedicated account with a forced SSH command, and prints a one-time key. Use a private terminal with session logging off. Complete the HTTPS and media configuration above before deploying.

Run from the repository root in your server terminal with your server's public IPv4 address as the argument.

    bash deploy/setup YOUR_SERVER_IP

In Settings → Secrets and variables → Actions, create two repository secrets.

* HELLO_SERVER holds the single line containing the server address and public SSH host key.
* HELLO_KEY holds the complete new private key including both marker lines. Copy it directly from the private terminal into GitHub. Close the terminal afterwards.

Run Actions → Hello Video → Run workflow on main. Check the deployment log for the verified HTTP response. Later pushes to main deploy automatically. Revert a commit to redeploy earlier content. A failed page check restores the previous container when available. Updates briefly interrupt port 3000.

Treat repository write access as privileged. The deployment key cannot run a general shell, but it can submit Docker archives to the host Docker daemon and replace the web application. Protect main and workflow changes. The receiver is installed once. Review and reinstall it manually if changed. Revoke access with the following server command and remove the two GitHub secrets.

    sudo mv /var/lib/hello-deploy/.ssh/authorized_keys /var/lib/hello-deploy/.ssh/disabled

## Local secret demo

On the existing Ubuntu server run `bash deploy/enable-demo` from this revision, then rerun the workflow on main. The script updates the restricted receiver and creates a root-only /etc/hello-world/.env if absent. It generates a random demo value and its expected digest without printing them. For local Compose (2.24+), put .env beside compose.yaml instead.

Use two unquoted lines, HELLO_SECRET and HELLO_SHA256, each followed by an equals sign and its value. The latter is the expected lowercase SHA-256 of the former without a trailing newline. A matching nonempty value at startup makes /secret-status return {"valid":true}. The page then shows “secret retrieved”. Recreate the container after changes. Docker administrators and the deployed image can access these variables. Use a dedicated test value. Keeping the digest beside the secret tests configuration consistency only and does not authenticate against an external service.

## Age declaration and partner visibility

The homepage waits for an 18+ declaration before loading the chat client, starting a preview or joining presence. A same-origin POST records the declaration in an HttpOnly session cookie bound to the existing browser cookie. The server checks it on the WebSocket handshake. A new browser session or server restart requires a fresh declaration. This is self-declaration only. It does not establish actual age or meet independent age verification requirements. No date of birth or identity document is collected.

Each new match starts with incoming video blurred. The blur clears automatically over the first three seconds of playback. It affects only the viewer’s screen and does not stop media transmission, audio or the viewer’s outgoing camera. Block and skip applies the existing 24-hour block without filing a report. In Needs review, unreviewed suspected minor and harassment or threat reports are prioritized before other reports. All reports and Banned browsers remain chronological.

## Reports and blocks

Use Report / Block during a match or after Next. The previous match stays available until another match ends or the socket closes. A report alone leaves the call running. Blocking the current partner requeues both users. The server validates match ownership and logs at most one report per side per match. There is no automated ban.

## Persistent moderation and dashboard

Before the first production deployment, run `bash deploy/enable-moderation` in the checkout on the Ubuntu host after video setup. Save the generated password privately. This updates the restricted receiver and stores a salted scrypt hash in /etc/hello-world/.env. Rerun and redeploy to rotate the password. Production requires both a configured hash and writable database. Local development without ADMIN_HASH disables admin APIs.

Sign in at https://omegle18.me/admin with `admin@omegle18.me` and the existing password. Change password requires the current password. A reset or change signs out every session and saves a salted scrypt hash in the moderation database. Keep ADMIN_HASH as the bootstrap value. Rotating it from the server overrides the stored login. Losing or rolling back the database can restore an earlier credential, so rotate ADMIN_HASH after disaster recovery.

For Forgot password, merge the six SMTP entries from [.env.example](.env.example) into the video host's root-only `/etc/hello-world/.env`. Keep all existing entries. Use unquoted values and a provider-approved sender. Use port 587 with SMTP_SECURE=false for mandatory STARTTLS or 465 with SMTP_SECURE=true for implicit TLS. Recreate the container via deployment after editing the file. The dashboard indicates whether SMTP is configured. Test actual delivery separately. The mailbox needs working inbound routing.

Reset links go only to the fixed admin mailbox. The token is placed in a URL fragment, cleared on page load and validated against an in-memory digest. Links expire after 15 minutes, on server restart, or after any password update. Delivery is limited to once per minute and five times per hour. Run `python3 tests/recovery.py` after building to exercise recovery using a simulated mailbox.

Open /admin over HTTPS. Needs review lists pending reports. Mark reviewed archives a report under All reports. Ban browser disconnects that browser and rejects matching until Lift ban is selected in Banned browsers. Bans apply to the reported browser across its reports. Chat participants have no accounts. Clearing cookies or changing browsers can bypass restrictions. A browser cookie is refreshed for one year. Admin sessions expire after two hours of inactivity by default. Set Admin inactivity timeout on the dashboard to 1–1,440 whole minutes. Saving restarts your timer and recalculates other sessions from their last activity. Other browsers need activity before their existing cookie expires to receive a longer cookie. Dashboard input renews the timeout. Automatic refreshes do not. Session digests and expiry times persist in the moderation database across deployments and restarts. Logout revokes the current session. Changing or resetting the password revokes all sessions.

SQLite stores reports, review state, 24-hour mutual blocks and bans at /var/lib/hello-moderation/moderation.sqlite on the host. Compose uses the moderation volume. Back up the database using SQLite's online backup API. Reports and bans persist until removed. Reports include time, reason, pseudonymous browser hashes and the block selection, without chat or media. During migration, retained legacy report logs are imported, including still-active reported blocks. Old standalone in-memory blocks cannot be recovered.

Run `python3 tests/moderation.py` after npm run build with Chromium and Playwright installed. It uses a temporary database and random test credentials.

## Match preferences

Open Filters beside Topics before starting or after Stop. My country is detected by IP and cannot be set manually. When country matching is enabled, the detected country is used for matching and its flag is shown to the partner. Gender is optional and self-reported. Both callers must meet each other’s gender preferences. Selecting one or more partner countries limits matching to any of them for five seconds each time you enter the queue. Uncheck worldwide fallback to keep that limit until you stop. This browser saves both gender fields, partner countries, languages, fallback settings and topics in local storage. Anyone using the same browser profile can see them. Reset in Filters clears all of these preferences. A match can still imply a selected attribute.

Use Browse by region to search and select multiple flags. Select all and Clear apply to visible countries in that region. Clear all returns to Worldwide. Browse languages supports search by name or language code and the same selection controls by alphabetic group. Apply saves the selection in this browser. Closing the picker discards edits.

When language matching is enabled, changing Partner countries replaces the language selection with editable regional suggestions from Unicode likely subtags. Shared defaults appear once. Bangladesh suggests Bangla. Returning to Worldwide clears the selection. Choose any number of conversation languages or leave the selection empty for any language. The queue prioritizes a shared language among eligible partners. Only one shared language is shown alongside common topics. By default, each person allows other languages after five seconds in the queue. Uncheck “Allow any language after 5 seconds” to require a shared language. Next restarts the timer. Selections survive Stop and reload.

In /admin, use Match filters to switch language, country, gender and topics on or off independently. All four default to on. SQLite stores these switches. Disabling a filter clears its values for connected users and retries the queue without ending current calls.

### Country lookup

Nginx must overwrite X-Real-IP with $remote_addr as in deploy/video-nginx.conf.example. Keep the container HTTP port bound to host loopback. If Docker uses a different host gateway from 172.17.0.1, set PROXY_GATEWAY to that address. GET /country returns the caller’s own estimate, or an empty country if unavailable. VPNs and network routing affect accuracy.

The app bundles the [user-country database](https://github.com/sapics/ip-location-db/releases) under [PDDL](https://opendatacommons.org/licenses/pddl/1-0/), including NRO statistics from the [Number Resource Organization](https://www.nro.net/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The production app checks the upstream SHA-256 and MMDB each month starting at 04:00 UTC on the first day (hourly timer, immediate catch-up on boot). It verifies the checksum, format, age and IPv4/IPv6 lookups before atomically replacing user-country.snapshot in the persistent moderation directory. Failures retain the loaded database and retry the next day. No visitor IPs leave the server for these checks. The admin Country detection panel shows the active build, update status and connection source, and accepts a public IP for a local lookup. GET /country includes the active build time in X-Country-Database.

Filters and Start refresh the browser estimate. Matchmaking uses the address from the trusted WebSocket handshake on every match attempt. After switching VPN exits, Stop and Start establish a fresh socket. Next keeps the same socket. SVGs come from [flag-icons](https://github.com/lipis/flag-icons) under MIT.

## Optional topics

Enter up to five topics before starting. Press Enter or Add to create a chip and tap × to remove it. Stop makes them editable again. Added topics are saved across visits. Removing a topic updates the saved list immediately. The server holds them only for the current connection.

Matching compares normalized, case-insensitive topic names and prioritizes preferred countries, then the most shared topics among eligible partners. Ties are random. A participant with topics opens up to random matches after five seconds. Two people with no topics can match immediately. Blocks, bans and previous-partner exclusions still apply. Only shared topics are sent to the other browser.

## Video connection modes

Open /admin and use **Video connection**. The initial value is Mediasoup. Apply changes only to future matches. Existing calls keep their current routing. SQLite stores the selection across deployments. The same signaling connection limit, matching rules, reporting and text chat apply to both modes.

- Mediasoup forwards tracks through the server. Partners do not exchange ICE addresses. When TURN is configured, ICE can use the relay for either the send or receive connection to the same media server. Direct connections to mediasoup remain available.
- The footer links to /privacy before Start. P2P negotiation starts automatically on matching. Public IPs may be visible to strangers. The browser gathers direct and relay candidates and selects a usable route. TURN relays encrypted media when necessary.

### Chattooi TURN

On the Ubuntu host, edit `/etc/hello-world/.env` with sudo and set one unquoted `TURN_CREDENTIAL=` entry with the password for `chattoo1`. Preserve the other entries. Keep the file root-only. Redeploy after saving so Docker recreates the container with the new environment. For local npm or Compose use the ignored .env in the project root.

The app uses Google STUN on port 19302 and stun-turn.chattooi.com for STUN and TURN over UDP and TCP on port 3478. No local coturn installation or new ports on the web server are required. Without a credential, the dashboard disables P2P and new calls use mediasoup.

The browser needs the static credential for TURN. Matched participants in either mode and administrators testing TURN can inspect and reuse it. Use a dedicated account with quotas and rotate it at the provider if exposed. Never commit it or include it in the browser bundle.

Choosing P2P and clicking Apply tests a TURN allocation from the administrator’s browser. If the test fails, the existing mode stays in place. GitHub Actions uses a disposable local TURN account to test direct and relayed calls independently of production, including Firefox and Chrome together on mediasoup.

### TURN diagnostics and recovery

The app makes authenticated IPv4 TURN allocations at startup and every five minutes over both UDP and TCP to port 3478. Each probe requests a short allocation and sends a zero-lifetime refresh to release it. The public, no-store GET /turn-health endpoint returns only transport results, the check time and the most recent failure since startup. No request to that endpoint triggers network traffic to the relay. Treat results older than seven minutes as stale. These tests cover allocation, not end-to-end media delivery.

In /admin, Test TURN makes separate browser allocations without changing the active mode. If only browser checks fail, compare another network. If both sources fail, check the relay, firewall, DNS and credential. The existing P2P mode check requires at least one working transport.

The separate TURN host runs coturn.service under systemd. Check with systemctl show coturn -p Restart -p ActiveState -p UnitFileState. Restart=on-failure recovers from crashes, subject to systemd start limits. A hung service or firewall failure can still require intervention.

### Camera and microphone

Open the gear beside Preview to choose a camera and microphone. If the browser hides device names, use the access option in the menu. Microphone access briefly opens and releases the mic to list inputs. Preview shows only local video and does not enter the queue. Stop preview, leaving the tab or starting a chat releases the preview stream.

Use Test mic to check the selected microphone. The meter measures the signal in the browser without recording, playback or transmission. Switching microphones restarts the test. Stop test, closing settings, starting a chat, hiding the tab or reaching 30 seconds releases the input.

After Start, use the gear beside the mute buttons to change camera or microphone during matching or a call. On mobile the flip button appears when multiple cameras are available. It requests the opposite facing direction, or cycles cameras when direction is unavailable. Mirroring affects only your preview. The browser saves selected device IDs, camera direction and mirror choice locally when storage is available. Device IDs can change if permissions are reset. Preview and Start require explicitly selected devices. If one becomes unavailable, select another device or choose the default in the affected menu.

The tests in tests/p2p.py use synthetic inputs to verify live sender replacement, muted switches, failed capture, reloading and Stop during a switch.

## Optional LibreTranslate text chat

Fresh installations start with translation off. The existing Omegle18 deployment uses https://mmtranslate.chattooi.com and activates English, Spanish, Portuguese, French, Hindi and German once after a successful provider check. The initial limits are 60 requests per minute and two concurrent requests. Subsequent admin saves take precedence across restarts. Each reader still defaults to Off. The 120 matchmaking languages remain independent of the ten reading languages. No translation server or model files are needed on the chat host.

1. Check the translator's GET /languages response. The ten codes are en, es, pt, fr, ar, ru, hi, zh, de and tr. For a new dedicated instance, LT_LOAD_ONLY=en,es,pt,fr,ar,ru,hi,zh,de,tr limits the model set. Keep any other languages needed by existing clients on a shared instance.
2. Add LIBRETRANSLATE_URL to /etc/hello-world/.env on the video host. Use the HTTPS base URL without /translate, credentials, query string or redirects. Plain HTTP is accepted only on loopback inside the container. Set LIBRETRANSLATE_API_KEY if required. Recreate the app container through the deployment workflow to load the environment.
3. In /admin run Test LibreTranslate. This checks advertised English routes and sends one synthetic sentence. It leaves translation off. Select available target languages and a limit, enable and save when ready. Enabling repeats the test. Disabling works even during a provider outage.
4. Choose a target language in Settings under Translation. Toggle Auto-translate in Messages. It defaults to off. This browser remembers the language and toggle separately. A partner who opts in can have incoming messages sent to the configured translator. Review that server's logging and retention before activation.

Original messages arrive immediately. When both country codes are known and equal, the server skips translation and the button is hidden for that match. Otherwise, incoming messages use automatic language detection or a recognized phrase. Translation settings are independent of matching languages.

Only exact variants of predefined phrases in translation.js can enter the in-memory cache. The key includes source and target. A settings save or process restart clears the cache. Identical pending requests share work until all interested matches leave. No free-form chat history is saved. A match ending removes its interest immediately.

Each process defaults to two concurrent requests (adjustable from one to six) and 60 chat requests per rolling minute. Up to 12 jobs wait in arrival order for at most two seconds. Each provider call has a five-second timeout. Overload and errors preserve the original. Stats reset at restart. The dashboard refreshes every 15 seconds and shows provider latency, recent failures, slow requests and queue usage. The P95 covers up to 100 recent provider calls, excluding queue wait. Health probes reserve a slot and are separate from chat RPM. Automatic checks run on enabled startup and every five minutes while enabled. Off suppresses automatic traffic. Manual tests and enabling use synthetic text.

Run node tests/translation-queue.mjs for isolated scheduling tests. Run npm run build followed by python3 tests/translation.py with Playwright and Chromium for browser tests against a loopback fixture.

With an authorized test target, set LIBRETRANSLATE_URL and run node tests/translation-benchmark.mjs --run. This sends real requests through the translation module with an in-memory database. Each two-minute stage starts 15 seconds after the last. The 60/min stage uses unique numbered messages. At 90 and 120/min, half are unique, one quarter repeated greetings and one quarter explicitly same-language. Those proportions are synthetic. These stages measure effective app throughput, not raw provider capacity. Errors, two responses above two seconds or a growing queue stop the trial.

## Connection quality and recovery

The Connected badge shows one to four signal bars based on available WebRTC statistics. Gray bars mean the browser has not provided a usable sample yet. Measurements run locally every five seconds. Packet loss, jitter, round-trip time and estimated send capacity are never added to the analytics payload.

WebRTC maintains its own congestion control. Where supported, the app also caps outgoing video at 180, 400, 800 or 1,500 kbps depending on send conditions. A lower cap applies on the next sample. Raising it one step requires two consecutive better samples. Incoming packet loss affects the bars independently. Audio settings are unchanged.

A disconnected media link gets two seconds to recover naturally. A failed link triggers an immediate ICE restart. The original P2P offerer negotiates for both sides. In mediasoup mode only the affected transport restarts. Each link gets up to two attempts in 16 seconds while signaling remains connected. Stop, Next and partner changes cancel retries. If recovery fails, normal failure handling resumes. Closing the signaling socket still ends the session.

Run node --test tests/quality.mjs for isolated tests and python3 tests/quality.py after npm run build for Chromium tests with simulated state changes and real ICE renegotiation.

## Connection analytics

The admin dashboard shows cumulative per-match results and refreshes every 15 seconds. The server saves totals in SQLite when a match ends. Active matches are included in live counts and can be lost on restart. Both peers must report playback. A reported relay on either side takes precedence over direct samples. Missing route data stays unclassified. Setup failures and later drops require a browser failure report, so lost signaling can leave failures uncounted. Early exits are excluded from the direct success denominator.

Browsers sample outbound RTP payload bytes at five-second intervals. The estimate counts direct P2P intervals as avoided single-relay egress. It excludes intervals spanning a route change from savings. It cannot measure packet overhead, multiple relay hops, unreported traffic or billing. Browser telemetry is approximate and untrusted. Run node tests/connections.mjs for local metrics tests.

## Affiliate buttons and greetings

Open **Admin → Affiliate buttons → Add button**. Enter a label and HTTPS destination. Optionally upload a PNG, JPEG or WebP up to 5 MB. The admin browser fits the image inside a 128 × 128 PNG before saving it in SQLite. Clear **Published** to keep a draft. Edit a button to replace or remove its image, change its destination or hide it. Deleting a button removes it from the database.

Published buttons appear in creation order only on the Chat ended screen. The initial lobby, searches and active chats have no sponsored area. Changes reach open pages through the presence stream. Images come from this server. Links open in a separate tab with sponsored, noopener and noreferrer attributes.

Click the greeting next to the camera logo to pause or resume the language rotation. Reduced-motion users start with a static greeting.

### Affiliate analytics

The dashboard defaults to All time. Today, Yesterday, Last 7 days and Last 30 days use calendar days in the admin browser’s time zone. Both multi-day ranges include today. Counts from before the dated tracking upgrade are available only in All time. Totals survive edits, hiding and restarts and are deleted with the button. They refresh every 15 seconds while the dashboard is visible. Searches do not generate impressions. A button earns an impression when at least half enters the visible viewport or a click happens first. Scrolling back to the same button on that screen does not add an impression. Editing that button creates a fresh display. Every primary or middle click counts, so repeat clicks can raise CTR above 100%. CTR is blank (—) until the first impression.

The server accepts events for published revisions only. The existing browser cookie limits requests and random display IDs help suppress duplicate views in memory. SQLite stores lifetime totals and per-button minute counts for 32 days, then 15-minute aggregates until deletion. The daily chart and CSV use the same local date range. Selecting All buttons exports one row per button per day from its first recorded activity in All time, or for every day in a fixed range. Undated lifetime counts are shown separately. These browser-reported counts are approximate and cannot verify conversions or page loads on partner sites.

Choose **Group by → Country** or **Device type** to rank the selected buttons by impressions, clicks or weighted CTR. The CSV follows the grouping and lists each button separately. Unattributed represents older totals. Unknown includes unavailable countries and unrecognized devices. IP estimates can reflect VPN exits and desktop-mode tablets may appear as desktops. Separate 15-minute aggregates for each dimension are removed with the button.

### Camera settings preview

After the age declaration, the lobby starts a local video-only preview when visible and permitted. The gear dialog shares that feed and mirror setting. Stop ends a chat without restarting the camera. Opening settings after a chat starts a temporary preview. Manually stopped previews stay off until restarted or the page reloads. Closing settings releases a preview started in the dialog and leaves an existing lobby preview running.

### Live engagement

The authenticated admin dashboard refreshes every 15 seconds using the existing connection summary. Online includes browsers with a lobby presence stream or a joined chat socket. Tabs with the same cookie count once. Searching counts individual queue entries, including automatic requeues. Connecting and live counts are pairs. Both participants must report playback before a chat is live.

The daily funnel counts distinct browsers by highest stage reached during each UTC day. Ongoing visits, searches and chats carry into the next day. Next-day return divides returning browsers by the preceding day's visitors. Cookie changes, blocked cookies and open background tabs affect these estimates. Peak online is recorded by UTC hour. Wait time ends at pairing. Abandonment is the share of resolved queue entries that left before pairing. Ended pairs include those skipped during setup. Quick skips count Next within 10 seconds of two-way playback. Automated retries following failure and safety blocks do not count as skips. Chat time is attributed to the end day. Country and device breakdowns count each participant separately.

Daily visit tags and stage numbers are kept for today and yesterday. Aggregate days are retained for 30 days. The server batches writes every five seconds and flushes on dashboard reads. An abrupt restart can lose the last batch and unfinished searches or chats. Only the current deployment and later activity are measured.
