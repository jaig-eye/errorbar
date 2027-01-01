# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project follows [Semantic Versioning](https://semver.org/). The results file has its own
`schema` number; a baseline written by a different schema is rejected with a clear message.

## [0.2.1] - 2026-12-31

### Changed

- **Small suites can pass again.** 0.2.0 called an unchanged suite of fewer than about 122 cases
  *inconclusive*. When the scores look fine and the only problem is the number of cases, it now
  passes, and the report says once how large a problem a suite that size could miss. Scores too
  noisy to call, and suites under `min_cases`, are still *inconclusive*.
- A suite where some cases improved and none got worse no longer comes out *inconclusive*.

## [0.2.0] - 2026-12-31

### Changed

- **Small suites no longer pass.** A change that ruined 6% of cases was called a pass by 54% of
  10-case suites and 16% of 30-case suites, because none of the ruined cases were in them. A pass
  now needs enough cases to rule that out: about 122 at the default `max_drop` of 0.03, 72 at 0.05,
  36 at 0.10. Smaller suites that passed before now report *inconclusive*, which warns by default.
  **If you set `on_inconclusive: fail`, a small suite will start failing**: add cases, raise
  `max_drop`, or set it to `warn`. With `max_drop: 0` nothing can pass any more.

### Fixed

- **Small suites raised too many false alarms.** The confidence interval is now widened for the
  number of cases. At 10 cases the false-alarm rate goes from about 4% to 2.6% (target 2.5%); at 60
  or more almost nothing changes. A borderline verdict on a small suite can shift.
- **The smallest detectable drop was too optimistic for small suites.** At 10 cases, a drop of the
  printed size was caught 71% of the time instead of the promised 80%; now it is 80%.

### Documentation

- Measured and documented where the gate is weak: lopsided changes and near-duplicate cases.

## [0.1.0] - 2026-12-31

First release.

### Changed

- **Renamed from errorbar to evalfence** before this release. If you ran it from `main` under the
  old name: the config file is now `evalfence.yaml`, results go to `.evalfence/`, the default
  artifact is `evalfence-results`, and commands see `EVALFENCE=1`. The first run on `main` records a
  new baseline unless you set your own `artifact-name` or use a baseline file. Open pull requests
  get a new comment, and the default `seed` changed, so a borderline verdict can shift.

### Added

- **GitHub Action** that runs eval suites on a pull request, finds the baseline from the base
  branch (the results artifact of the latest successful non-pull-request run), compares, posts
  one updating pull request comment, writes the job summary, and fails the check on a
  regression. Skips cleanly on fork pull requests that have no secrets.
- **Statistical gate**: paired comparison on the same cases, a case-level bootstrap confidence
  interval, a non-inferiority rule against `max_drop`, Holm correction across gated metrics, a
  power readout (minimum detectable drop and cases needed), and an *inconclusive* verdict for
  suites too small or noisy to call.
- **Targets**: `prompt` (template plus provider) and `command` (your own pipeline over JSON
  lines, kept running between cases).
- **Providers**: Anthropic, any OpenAI-compatible endpoint, and a seeded `mock` provider.
  Retries with backoff and `Retry-After`, timeouts, and a `max_calls` cap.
- **Metrics**: `equals`, `contains`, `not_contains`, `regex`, `json_valid`, `json_schema`,
  `max_length`, `recall_at_k`, `mrr`, and LLM-judge `rubric`, `faithfulness` and
  `answer_relevance`.
- **Import** of scores from other tools as JSON lines, gated the same way.
- **CLI**: `init`, `check`, `run`, `compare`, `import`. `check` finds setup mistakes without calling a
  model, and every suite and the baseline are checked before a run spends anything.
- **Errors that say what to do**: suggestions for typos, the reason behind errored trials, and a note
  when a gated metric disappears.
- Detection of edited, added and removed cases, changed metric definitions, model alias moves,
  flaky cases, and runs broken by errored trials.
- A JSON Schema for the config, calibration simulations for the statistics, and two runnable
  examples (a prompt suite and a Python RAG pipeline).
