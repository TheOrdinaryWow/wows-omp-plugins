# OMP Workflows

English | [简体中文](README.zh.md)

> See what your OMP sessions are working on from one Tern tab.

Workflow Dashboard groups plans, goals, audits, roadmap stages and decisions by the pane running each OMP session. You can open it from a desktop or phone connected to that host.

## Install

On the machine running the Tern host, with Tern 1.0.1 or later:

```sh
tern plugin install github.com/TheOrdinaryWow/wows-omp-plugins/tern/omp-workflows
```

Add `--force` to the same command to update. Open a new OMP session with the updated workflow plugins to start publishing pane-linked state.

## Quick start

1. Open a pane with an OMP workflow plugin enabled.
2. Open Tern's command palette and choose **New Workflow Dashboard block**.
3. Select a workflow to see its details. Use **Back to workflows** to return to the pane list.

Use ↑/↓ to select a workflow or scroll its details. Press Enter to open the workflow and Esc to go back. Use ←/→ or Page Up/Page Down to move between pages.

## Usage

### Check progress across panes

Atlas shows plan progress, individual tasks and pauses. `ulw-loop` shows goal progress and criteria for the active goal. Audit shows rounds and open findings. Roadmap shows the current round and stage readiness. Decisions lists ADRs by status, with proposed decisions first.

### Keep the count in the desktop bar

Open **Edit widgets** and add **Workflow panes**. It shows how many panes have workflow state on that host, followed by the lead workflow summary. On a phone, use the dashboard from the command palette.

## Settings

Set `OMP_WORKFLOWS_SNAPSHOT_ROOT` to an absolute path in the Tern host's environment and restart the host if it uses a different runtime directory from OMP. Point it at the directory containing `plugin-state`. By default, the host checks `$XDG_RUNTIME_DIR/wows-omp-plugins` or the per-user directory in the system temp folder.

## Working with other plugins

The dashboard reads state from any installed combination of `omo-prometheus`, `omo-ultrawork`, `audit-goal`, `roadmap` and `adr`. Use the original OMP pane to approve work, change a workflow or open its full plan.

## Known limitations

- The OMP session and the Tern host need to share the same snapshot directory. The dashboard shows one host at a time. Multiple Tern daemons with overlapping pane IDs need separate snapshot roots.
- A pane can keep its last published state if OMP exits to a shell that stays open, or if you switch to a session that publishes no state.
- Snapshot refresh can take up to 12 seconds while the dashboard is idle. Large snapshots and long detail lists are bounded.

## More details

See the [snapshot reference](../../REFERENCE.md).

## License

[MIT](LICENSE)
