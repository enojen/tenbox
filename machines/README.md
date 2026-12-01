# Machines

A box is a container that runs one tenbox command of a task in a pod on the cluster. The target
design is in [`docs/design.md`](../docs/design.md), section "Machines". This directory holds
what exists today: the box image (`k8s/`) and the login sync (`login/`). No tenbox command
starts a run on the cluster today, and `k8s/boot.sh` still calls `tenbox install`, which is
gone: the box image waits for a rewrite.

## The login: `login/`

Remote Control needs a claude.ai login; `claude setup-token` runs the model but Remote
Control refuses it, and a copy of `~/.claude/.credentials.json` works. The login belongs to
your agent in Tenport: `tenbox agent add personal` adds it once (your first agent is your
default), and `tenbox agent login` sends the file. Tenport writes it to the Secret
`agent-<agent id>` in namespace `tenbox`, which the Job of each run of that agent reads, and
never gives it back.

`machines/login/install.sh` installs a systemd user path unit on your computer that runs
`tenbox agent login` whenever the file changes, and once right away; `/login` on your computer
is all a new account needs. The service reads `TENPORT_URL` and `TENPORT_TOKEN` from
`~/.config/tenbox/tenport.env` (two `NAME=value` lines, mode 600). `install.sh` writes into the
unit the folders where your shell finds `tenbox` (`bun link`), `bun` and, when bun comes from
asdf, `asdf`; run it again after you move one of them. It exits 1 when the login could not be sent. The computer needs no
kubeconfig. The access token lives hours and the refresh token days.

## Box image: `k8s/` (TEN-460)

The same box as a container image, for a Kubernetes pod: Ubuntu 24.04, bun, Node 24, gh,
claude and this repo at `/opt/tenbox`. Corepack is on, so `pnpm` and `yarn` are the version of the
project's `packageManager` field, downloaded on first use into the home. The `box` workflow
(`.github/workflows/box.yml`) builds it on every push to main and pushes
`ghcr.io/enojen/tenbox-box:<sha>` and `:latest`; a manual run from another branch pushes
only `:<sha>` of that branch. It runs on `vars.BOX_RUNNER` (default `ubuntu-latest`) and logs
out of GHCR at the end, because the runner is shared. The package is private: log in to
pull, for example `gh auth token | docker login ghcr.io -u <user> --password-stdin`. The
image holds the repo's git history at `/opt/tenbox`, so the package must stay private. The
workflow is the only build script. `/etc/tenbox-image.json` in the image has `tenbox.ref`,
the sha.

To build by hand, from the repo root, with the committed work as a git bundle (so
untracked files stay out and `/opt/tenbox` is a clean git repo):

```
mkdir -p machines/k8s/.build && git bundle create machines/k8s/.build/tenbox.bundle main
docker build machines/k8s --build-arg TENBOX_BRANCH=main --build-arg TENBOX_REF=$(git rev-parse main) -t tenbox-box
```

The container runs `boot.sh`. It reads the task from the env (`TENBOX_TASK`, `TENBOX_PROJECT`,
`TENBOX_REPO`, `TENBOX_CMD`, and `TENBOX_BASE`, the `base` of the manifest) and the secrets (`GITHUB_TOKEN`, `CLAUDE_CREDENTIALS`,
`TRACKER_API_KEY`, `NTFY_URL`), prepares the home at `/home/tenbox`, clones the project with `--branch $TENBOX_BASE` (on a home
from the task archive it fetches the base and checks it out; an unset `TENBOX_BASE` keeps the clone of the default
branch), stops with exit 1 and a log line naming the base when `tenbox.yaml` is not tracked in the
main checkout, then runs `TENBOX_CMD`
in the foreground in the project's main checkout. Its claude trusts the main checkout, the task
worktree, `/opt/tenbox` and `~/.tenbox`, the folder of the task dirs, because `claude --bg`
refuses an added folder it does not trust. The whole container runs as `tenbox`, with no
root and no `sudo`; tenyard's Job gives the home to its group with `fsGroup`. With
`TENBOX_ARCHIVE_GET` set, the box first downloads the task archive and unpacks it into the home; an
answer 404 is a new home, and any other failure stops the boot with exit 75 and saves nothing, so a
good archive is never replaced by an empty home. The download and the upload at the end are each
tried up to nine times within 10 minutes (`curl --retry 8 --retry-max-time 600 --retry-all-errors`),
with a wait that doubles from 1 second, about 4 minutes in all: the object storage has slowed down
for minutes at a time and cut slow transfers at 60 seconds, and a try minutes later passed. Exit 75
(`EX_TEMPFAIL`) is the archive's own code, not the command's. After a restore it runs `TENBOX_SETUP` (the
manifest's `setup`) in the task worktree, when that exists, because the archive holds no
`node_modules`; a failed setup stops the boot with exit 1. `env -i` drops
the rest of the env, so the command gets only `HOME`, `PATH`, `USER`, `LOGNAME`, `SHELL`, the
egress settings the Job sets (`HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY`, each also in lowercase,
`NODE_USE_ENV_PROXY`, `DISABLE_TELEMETRY`, `DISABLE_ERROR_REPORTING`, and the image's
`DISABLE_AUTOUPDATER`, so claude does not download itself into the home) and the
project's variables: `TENBOX_ENV` holds one JSON object, each
key one variable; a key named like one of the box's loses to the box's, and a `TENBOX_ENV` that is not JSON stops the boot. The command may leave a
claude session behind (`tenbox start` does): the container then lives while
that session works (its `status` in `claude agents --json` is `busy`) and ends once no session is
left or the sessions have been idle for `IDLE_MINUTES` (1). Only
the sessions of this run count: before the command the box keeps the `id` + `pid` key of each
session, and after it a session counts when its key is new or its status is `busy`. With no
counted session the box logs `no session of this run` and ends at once, so a short command
does not wait for an old idle session in the home. A resumed
session can keep `state: working` after its turn ended, so `state` does
not count. Last it logs one line with what the
container used from its boot on, `tenbox-boot: memory peak <MiB> MiB, cpu <s> s, pids peak <n>, oom_kill <n>`, from
`memory.peak`, `cpu.stat`, `pids.peak` (processes and threads) and `memory.events` of its cgroup (`oom_kill` counts the processes the kernel killed at the memory limit); the peak counts the file cache too, so the real need
is at most that. tenyard's resource classes come from these lines. It exits with the command's exit code, or 75 for the task archive. The output goes to stdout and to `/var/log/tenbox-run.log`.
On exit, also after a SIGTERM (exit 143), it removes the logins from the home:
`~/.claude/.credentials.json`, gh's `hosts.yml` and the main checkout's `tenbox.local.yaml`; the
next boot writes them again. Then, when the archive was restored or was new and
`TENBOX_ARCHIVE_PUT` is set, it packs the home with tar and zstd, without `node_modules`,
`~/.cache`, `~/.npm`, `~/.bun/install/cache`, `~/.local/share/claude`, `~/.local/share/pnpm` and
`~/.claude/plugins/marketplaces` (claude downloads a marketplace again), and uploads it. A failed
pack is one log line and keeps the old archive. A failed upload also keeps the old archive, but the
box then exits 75 whatever the command's exit code, because the state the run wrote is lost. A SIGKILL or
an OOM kill of the box saves nothing: the next run starts from the archive of the run before.

The Job gives the box the rest. `GITHUB_TOKEN` is the run's placeholder; the injector behind
the egress proxy swaps it for the run token on its way to GitHub. With `TENBOX_INJECTOR_CA`, the
file of the injector's CA, the box gives the command `SSL_CERT_FILE` and `GIT_SSL_CAINFO` (the
system roots and that CA in one file) and `NODE_EXTRA_CA_CERTS`. The box unsets the secrets
before the command. Commits carry `TENBOX_GIT_NAME` and `TENBOX_GIT_EMAIL` of the Job, else the
name of the token's user. The Job and the bucket belong to
[Tenyard](https://github.com/enojen/tenyard); tenbox keeps no copy of them.

No tenbox command deletes a task archive: a person deletes it, and the bucket deletes an archive
30 days after its last write.
