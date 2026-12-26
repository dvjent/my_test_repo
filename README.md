# my_test_repo
my_test_repo

## Hello, World!

Nginx serves index.html. Each push to main builds a Docker image tagged with the commit SHA and checks the HTTP response against the original file. Deployment is skipped until HELLO_WORLD_DEPLOY is set to true and DEPLOY_HOST is configured.

## Run locally

From the repository root, with Docker and Compose v2 installed, run

    docker build -t hello-world-web:local .
    docker compose up -d --wait
    curl -fsS http://localhost:3000/

Open http://localhost:3000/ in your browser. Run `docker compose down` to stop it.

## Enable deployment

Use an x86-64 Linux server reachable from GitHub Actions over SSH on port 22. Install Docker with Compose v2 supporting --wait. Ensure the deploy user can run Docker without sudo. Docker access is highly privileged. Restrict who can modify main and the workflow.

Create a dedicated SSH key pair on a trusted computer. Put the public key in the deploy user's ~/.ssh/authorized_keys. Verify the server host key through your provider's console.

In GitHub under Settings → Secrets and variables → Actions, add these repository settings.

| Kind | Name | Value |
| --- | --- | --- |
| Secret | DEPLOY_KEY | Complete dedicated private key without a passphrase |
| Secret | DEPLOY_KNOWN_HOSTS | Verified known_hosts line for the server, including hostname, key type and public key |
| Variable | DEPLOY_USER | SSH username |
| Variable | DEPLOY_HOST | Matching DNS name or IP address without a URL scheme |

Set the repository variable HELLO_WORLD_DEPLOY to true when ready. Run Actions → Hello World → Run workflow on main. The workflow sends the tested image directly over SSH and waits for Compose to report healthy. No registry login is needed.

Visit http://YOUR_SERVER:3000/ from an allowed client. Compose publishes unencrypted HTTP on all interfaces. Restrict inbound TCP 3000 to trusted clients using your provider firewall. Use HTTPS before serving sensitive traffic.
