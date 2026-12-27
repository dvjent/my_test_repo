# Hello Video

Two people can share camera and microphone tracks using one Node server, WebSocket signaling and a mediasoup worker. Selecting Start video chat enters an in-memory queue. The server picks a random eligible waiting peer. Next closes both media transports on each side, then requeues both users. The last partner is excluded while either still remembers that pairing. With only two people, both wait for someone else. This exclusion lasts within the connection and does not block someone who reconnects. Calls are forwarded through the server. There is no recording, account system or TURN relay.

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

## Reports and blocks

Use Report / Block during a match or after Next. The previous match stays available until another match ends or the socket closes. A report alone leaves the call running. Blocking the current partner requeues both users. The server validates match ownership and logs at most one report per side per match. There is no automated ban.

## Persistent moderation and dashboard

Before the first production deployment, run `bash deploy/enable-moderation` in the checkout on the Ubuntu host after video setup. Save the generated password privately. This updates the restricted receiver and stores a salted scrypt hash in /etc/hello-world/.env. Rerun and redeploy to rotate the password. Production requires both a configured hash and writable database. Local development without ADMIN_HASH disables admin APIs.

Open /admin over HTTPS. Needs review lists pending reports. Mark reviewed archives a report under All reports. Ban browser disconnects that browser and rejects matching until Lift ban is selected in Banned browsers. Bans apply to the reported browser across its reports. There are no accounts. Clearing cookies or changing browsers can bypass restrictions. A browser cookie is refreshed for one year. Admin sessions expire after one hour or on restart.

SQLite stores reports, review state, 24-hour mutual blocks and bans at /var/lib/hello-moderation/moderation.sqlite on the host. Compose uses the moderation volume. Back up the database using SQLite's online backup API. Reports and bans persist until removed. Reports include time, reason, pseudonymous browser hashes and the block selection, without chat or media. During migration, retained legacy report logs are imported, including still-active reported blocks. Old standalone in-memory blocks cannot be recovered.

Run `python3 tests/moderation.py` after npm run build with Chromium and Playwright installed. It uses a temporary database and random test credentials.

## Optional topics

Enter up to five topics before starting. Press Enter or Add to create a chip and tap × to remove it. Stop makes them editable again. The page keeps topics across matches until you reload. The server holds them only for the current connection.

Matching compares normalized, case-insensitive topic names and chooses the eligible waiting partner with the most shared topics. Ties are random. A participant with topics opens up to random matches after five seconds. Two people with no topics can match immediately. Blocks, bans and previous-partner exclusions still apply. Only shared topics are sent to the other browser.

## Video connection modes

Open /admin and use **Video connection**. The initial value is Mediasoup. Apply changes only to future matches. Existing calls keep their current routing. SQLite stores the selection across deployments. The same signaling connection limit, matching rules, reporting and text chat apply to both modes.

- Mediasoup forwards tracks through the server. Partners do not exchange ICE addresses.
- P2P asks for consent before sharing connection details with a partner, once per Start session. Public IPs may be visible to strangers. The browser gathers direct and relay candidates and selects a usable route. TURN relays encrypted media when necessary. The server signs per-match credentials valid for one hour. Do not assume long relayed calls will continue past credential expiry.

### Relay installation on northlight-1

Run `bash deploy/enable-turn` from the current checkout as ubuntu. This host-specific installer expects 199.19.74.162 on a local interface and the existing moderation mount. It runs a separate, authenticated coturn container called hello-turn. Allow inbound TCP/UDP 3478 and UDP 49160–49259 on the provider firewall. No changes to ports 80, 443 or 40000 are needed. Never publish the contents of /etc/hello-world/turnserver.conf or /var/lib/hello-moderation/turn.secret.

Refresh the dashboard to detect the key without redeploying. Choosing P2P and clicking Apply first requests a TURN allocation from your browser. If the allocation fails the dashboard keeps the existing mode. This checks credentials and listener reachability. Test with separate networks to confirm the relay port range. If the key disappears, new matches use mediasoup. If the relay goes offline with its key present, direct connections can still work but some users may fail to connect. Switch back to Mediasoup in the dashboard.

GitHub Actions tests both host-only and relay-only video calls against a disposable local relay. Loopback peers are enabled for that isolated test only.
