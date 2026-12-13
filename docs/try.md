# Try

The Try of Tenbox runs the `tenbox` of the task worktree against Tenport in try mode (the image
`ghcr.io/enojen/tenport-try`, pinned by digest in `compose.yaml`). Tenbox is a CLI, so a scenario
names commands, not only HTTP calls.

## How to run a command

Make a new directory, run `git init` in it, and run the commands from there:

```
TENPORT_URL=<address> TENPORT_TOKEN=tbx_0000000000000000000000000000000000000000000000000000000000000001 \
  bun <worktree>/cli/main.ts <command>
```

`<address>` is the proxy address of the sidecar that `tenbox try show` gives, so that the sidecar
records each call. The `worktree` is in the same output. Run no `claude` session and push nothing:
use only commands that reach Tenport and the local files. Tenport answers 404 for a project it does not know, so first make
the project there: `GET <address>/me` gives the id of the organization `Try`, and
`POST <address>/projects` with `{"organization": <id>, "name": "demo", "repo": "enojen/tenbox-demo"}` gives
the project, with its `id`. Then write a `tenbox.yaml` in the directory that has `id: <that id>` and
`project: demo`.

## What to check

- The output (JSON on stdout) and the exit code of each command; a failure has `ok: false`, `code` and `error`.
- The local files: `.tenbox/` and git.
- The records of the sidecar and the database of Tenport (`select * from events`).
- `GET <address>/try/requests` for the calls that Tenport made to the fake GitHub.

The keys and the Try paths are in the guide of Tenport (`docs/try.md` of enojen/tenport): the try
user token is above, the wrong token for a scenario of a refused call is any other `tbx_` value.
