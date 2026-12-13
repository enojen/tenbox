# Try

The Try of Tenbox runs the `tenbox` of the task worktree against Tenport in try mode (the image
`ghcr.io/enojen/tenport-try`, pinned by digest in `compose.yaml`). Tenbox is a CLI, so a scenario
names commands, not only HTTP calls.

## How to run a command

Every file of a scenario stays in the try directory, the directory where the try agent runs. Make a
new directory in it, run `git init -b main` there, and run the commands from there. Set
`TENBOX_WT_ROOT` and `TENBOX_HOME` to two directories inside the try directory, so that the task
worktree and the task dir stay there too. Write nothing in `/tmp`, in `~/wt` or in any other place
outside the try directory.

```
TENBOX_WT_ROOT=<try directory>/wt TENBOX_HOME=<try directory>/home \
TENPORT_URL=<address> TENPORT_TOKEN=tbx_0000000000000000000000000000000000000000000000000000000000000001 \
  bun <worktree>/cli/main.ts <command>
```

`<address>` is the proxy address of the sidecar that `tenbox try show` gives, so that the sidecar
records each call. The `worktree` is in the same output. Run no `claude` session and push nothing:
use only commands that reach Tenport and the local files.

## What a scenario prepares in Tenport

Tenport knows no project and no task at the start. Prepare them with `curl` and the try token
(`Authorization: Bearer <token>`), in this order:

1. `GET <address>/me` gives the id of the organization `Try`.
2. `POST <address>/projects` with `{"organization": <id>, "name": "demo", "repo": "enojen/tenbox-demo"}`
   gives the project, with its `id`. Tenport answers 404 for a project it does not know.
3. `PUT <address>/projects/<id>/tracker` with `{"kind":"github"}` answers 200. Without it,
   `GET /tasks/<task>` answers 409 "the project has no tracker".
4. `POST <address>/tasks?project=<id>` with `{"title": ..., "description": ...}` makes the task and
   gives its id; the fake GitHub keeps it, so Tenbox can read it back.
5. In the new git repo: write a `tenbox.yaml` with `project: demo` and `id: <the project id>`, and
   commit it on `main`. Without the commit, `tenbox start` fails with `manifest-not-committed`.

Then run the commands of the scenario, for example `tenbox start <task> --no-claude --no-setup`.

## What to check

- The output (JSON on stdout) and the exit code of each command; a failure has `ok: false`, `code` and `error`.
- The local files: `.tenbox/` and git.
- The records of the sidecar and the database of Tenport (`select * from events`).
- `GET <address>/try/requests` for the calls that Tenport made to the fake GitHub.

The keys and the Try paths are in the guide of Tenport (`docs/try.md` of enojen/tenport): the try
user token is above, the wrong token for a scenario of a refused call is any other `tbx_` value.
