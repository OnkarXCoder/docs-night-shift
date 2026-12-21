# Docs Night Shift

Docs Night Shift watches the CLI help in a repository and drafts a README correction when flags, defaults or descriptions drift. It runs on Future AGI Omega and delegates documentation drafting and handover review to Sonar's Tirion CLI. A fresh `--help` run verifies every proposed block before the runner saves it for a person to review.

The bundled Shiplog app summarizes release notes. Its README documents the wrong default output format and omits `--pending`, so the sample immediately gives the crew work to do.

## Run a shift

Install Node.js 22.18 or later and run `npm ci`. For the real workers, [install Tirion and connect a model](https://www.tirioncode.com/reference/getting-started/install/). Use `TIRION_BIN`, `TIRION_PROVIDER` and `TIRION_MODEL` in a local `.env` if you need to override the executable or configured route. See [.env.example](.env.example).

```sh
npm start -- --id tonight --duration 21600 --interval 300
```

With no duration the runner scans once. The example runs for six hours, checking every five minutes. Reuse the shift ID to resume after an interruption. Set `NIGHT_SHIFT_RUNS_DIR` in `.env` to use an existing directory you control. If you also pass `--runs-dir PATH`, it must match that configured directory. Set `--target PATH` to watch another local checkout you control. It must have a `cli.mjs` that prints help when passed `--help` and a `README.md` with one fenced `text` block between the `docs-night-shift:help:start` and `docs-night-shift:help:end` HTML comments shown in [Shiplog](sample/shiplog/README.md).

Open `runs/tonight/morning-report.md` for the proposed README, outstanding issues, SonarQube status and recovery history. `events.jsonl` records each workflow step with timestamps. The runner writes a review artifact in the run directory and leaves your checkout available for you to review, commit and merge.

## Pull the plug

```sh
npm run demo
npm run demo -- --mode tirion
npm test
```

The first demo uses an explicitly labelled deterministic worker so it runs without an account. The second uses Tirion. The driver waits for the audit checkpoint, forcibly terminates the child while its draft step is open and starts another process with the same shift ID. Assertions check that Omega resumes with `draft` next, the audit ran once and the verified artifact was produced.

## SonarQube Cloud

The [Docs Night Shift SonarQube Cloud project](https://sonarcloud.io/dashboard?id=OnkarXCoder_docs-night-shift&branch=main) analyzes `main` automatically. For your own copy, import your repo into [SonarQube Cloud](https://sonarcloud.io/). To include LCOV coverage from CI, switch to CI-based analysis, then set repository variables `SONAR_ORGANIZATION` and `SONAR_PROJECT_KEY` and the Actions secret `SONAR_TOKEN`. For US projects also set `SONAR_REGION=us`. Move [the workflow template](.github/quality.yml.example) to `.github/workflows/quality.yml` and commit it using a GitHub credential with workflow access. The workflow runs tests and waits for the configured quality gate.

To include the gate in the morning report, set `SONAR_PROJECT_KEY` in `.env`, plus `SONAR_TOKEN` if access requires it and `SONAR_BRANCH` if the target is on a branch other than `main`. Set `SONAR_GIT_BIN` to an absolute executable path if Git was installed outside the standard directories. The runner looks up the committed target revision and reports the matching analysis status. Local draft verification and the cloud gate are distinct checks. An unavailable gate is shown in the report, and the workflow has no merge operation.

## How recovery works

Omega runs the audit, delegates documentation to a bounded Tirion worker and checks its answer. A second Tirion worker writes a handover note for each new verified draft. The note is advisory. The actual CLI output is the proof used by the verifier.

After each Omega checkpoint, the runner flushes a new JSON file and renames it over the previous one. A run lock prevents two local processes from writing the same shift. Completed draft receipts and results stay on disk, and later scans skip previously verified input fingerprints. A crash during an active model call may require that call to run again. The sample CLI is executed locally, so point it at a checkout you trust.

Built for [WeMakeDevs Night Shift](https://www.wemakedevs.org/hackathons/nightshift). OpenAI Codex implemented the workflow and Sonar Tirion runs its model workers. See [the recorded fixture recovery](runs/evidence/recovery/morning-report.md), [Omega's crash recovery cookbook](https://github.com/future-agi/omega/tree/main/examples/cookbook/39-crash-safe-workflow) and [CLI worker cookbook](https://github.com/future-agi/omega/tree/main/examples/cookbook/52-supervise-cli-subagents).

[Watch the 75-second demo](runs/evidence/docs-night-shift-demo.mp4) for the recorded Tirion draft check, fixture crash recovery and morning handover.

## Recorded overnight run

On December 21, 2026, the live Omega shift ran for **6 hours, 21 minutes and 23 seconds** with one process start. It completed 45 checks and saved one verified Tirion draft. The [timestamped run log](runs/evidence/overnight/events.jsonl) and [morning handover](runs/evidence/overnight/morning-report.md) preserve the original results, including the rejected drafts and timeout.

The shift began at commit `f6e7b10` before the SonarQube project was connected. During the shift, one check detected that the sample CLI help had changed while a draft was in progress and discarded that draft. The current `main` quality gate is available in the [SonarQube Cloud dashboard](https://sonarcloud.io/dashboard?id=OnkarXCoder_docs-night-shift&branch=main).
