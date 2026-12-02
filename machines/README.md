# Machines

This directory holds the login sync (`login/`): it runs on your computer and sends your
claude.ai login to your agent in Tenport. The box image is not built here: it belongs to
[Tenyard](https://github.com/enojen/tenyard).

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
