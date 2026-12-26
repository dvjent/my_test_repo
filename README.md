# my_test_repo
my_test_repo

## Hello, World!

Nginx serves index.html. Each push to main builds a Docker image tagged with the commit SHA and checks the HTTP response against the original file. Deployment starts when both GitHub Actions secrets below are set.

## Run locally

From the repository root, with Docker and Compose v2 installed, run

    docker build -t hello-world-web:local .
    docker compose up -d --wait
    curl -fsS http://localhost:3000/

Open http://localhost:3000/ in your browser. Run `docker compose down` to stop it.

## Deploy to Ubuntu 24.04 x86-64

The server must accept SSH on port 22 from GitHub Actions. Review deploy/setup and deploy/receive first. The setup installs Docker if missing, enables it, creates a dedicated account with a forced SSH command, and prints a one-time key. Use a private terminal with session logging off. The deployment publishes plain HTTP on all IPv4 interfaces on port 3000. Restrict that port at the provider firewall if needed.

Run from the repository root in your server terminal with your server's public IPv4 address as the argument.

    bash deploy/setup YOUR_SERVER_IP

In Settings → Secrets and variables → Actions, create two repository secrets.

* HELLO_SERVER holds the single line containing the server address and public SSH host key.
* HELLO_KEY holds the complete new private key including both marker lines. Copy it directly from the private terminal into GitHub. Close the terminal afterwards.

Run Actions → Hello World → Run workflow on main. Check the deployment log for the verified HTTP response. Later pushes to main deploy automatically. Revert a commit to redeploy earlier content. A failed page check restores the previous container when available. Updates briefly interrupt port 3000.

Treat repository write access as privileged. The deployment key cannot run a general shell, but it can submit Docker archives to the host Docker daemon and replace the web application. Protect main and workflow changes. The receiver is installed once. Review and reinstall it manually if changed. Revoke access with the following server command and remove the two GitHub secrets.

    sudo mv /var/lib/hello-deploy/.ssh/authorized_keys /var/lib/hello-deploy/.ssh/disabled

## Local secret demo

On the existing Ubuntu server run `bash deploy/enable-demo` from this revision, then rerun the workflow on main. The script updates the restricted receiver and creates a root-only /etc/hello-world/.env if absent. It generates a random demo value and its expected digest without printing them. For local Compose (2.24+), put .env beside compose.yaml instead.

Use two unquoted lines, HELLO_SECRET and HELLO_SHA256, each followed by an equals sign and its value. The latter is the expected lowercase SHA-256 of the former without a trailing newline. A matching nonempty value at startup makes /secret-status return {"valid":true}. The page then shows “secret retrieved”. Recreate the container after changes. Docker administrators and the deployed image can access these variables. Use a dedicated test value. Keeping the digest beside the secret tests configuration consistency only and does not authenticate against an external service.
