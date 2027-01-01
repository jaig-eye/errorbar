<div align="center">

<img src="assets/icon.png" alt="evalfence icon" width="112" height="112">

# evalfence

**Fail a pull request only when your AI's quality really dropped, not when the scores wobbled.**

[![ci](https://github.com/jaig-eye/evalfence/actions/workflows/ci.yml/badge.svg)](https://github.com/jaig-eye/evalfence/actions/workflows/ci.yml)
[![codeql](https://github.com/jaig-eye/evalfence/actions/workflows/codeql.yml/badge.svg)](https://github.com/jaig-eye/evalfence/actions/workflows/codeql.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%E2%89%A520.19-339933.svg)](package.json)

[Quick start](#quick-start) · [How it works](#how-it-works) · [Usage](#usage) · [Action](#action-reference) · [CLI](#cli-reference) · [Docs](#documentation)

</div>

evalfence is regression testing for LLM evals: a GitHub Action and CLI that runs your prompt or RAG
eval suite on every pull request, compares it with the same suite on your main branch, and posts what changed. LLM outputs are noisy,
so a fixed threshold such as "average above 0.80" either fails at random or lets real drops through.
evalfence puts a confidence interval around the change, and tells you how big a drop your suite is
able to detect at all.

```text
evalfence ❌ regression in support-bot › helpfulness

| metric       | base  | head  | Δ (95% CI)              | verdict         |
|--------------|------:|------:|------------------------:|-----------------|
| helpfulness  | 0.743 | 0.644 | -0.099 [-0.102, -0.095] | ❌ regression   |
| has_citation | 0.962 | 0.962 |  0.000 [ 0.000,  0.000] | ✓ no change     |
| recall@5     | 0.872 | 0.872 |  0.000 [ 0.000,  0.000] | ✓ no change     |

149 paired cases × 3 trials · detects drops ≥ 0.01 at 80% power · 17 flaky cases · baseline main@abcdef0
▸ Biggest drops (input, before, after)   ▸ Flaky cases   ▸ Dataset changes
```

## Features

- **No account, no SaaS.** It runs in your workflow with your own model keys. Anthropic, any OpenAI-compatible endpoint (OpenAI, Azure, Groq, OpenRouter, Ollama, vLLM) and your own pipeline in any language.
- **Honest about noise.** Several trials per case, a confidence interval around every change, and a verdict of *inconclusive* when the suite is too small to tell. That is never reported as a pass.
- **Prompts and RAG.** Exact-match and regex checks, JSON validity, retrieval metrics (recall@k, MRR) and LLM-judge rubrics, including faithfulness and answer relevance.
- **Built to be checked.** The false-alarm rate and the power are tested by simulation in [`test/calibration.test.ts`](test/calibration.test.ts), and the method is written down in [docs/methodology.md](docs/methodology.md).

## Quick start

1. **Scaffold a project** (a config, a small dataset, a prompt and a workflow):

   ```bash
   npx github:jaig-eye/evalfence init
   ```

   Add `--mock` to get a version that runs with no API key.

2. **Add your key** as a repository secret, for example `ANTHROPIC_API_KEY`. To try it on your
   computer first, set the same variable in your shell and run
   `npx github:jaig-eye/evalfence check`: it finds setup mistakes without calling a model.

3. **Commit it and push to `main`.** That first run becomes the baseline.

4. **Open a pull request that changes a prompt.** evalfence runs the suite, finds the baseline from `main`, and comments with the result. A regression fails the check.

The workflow it writes:

```yaml
name: evals
on:
  pull_request:
  push:
    branches: [main]   # every run on main becomes the baseline pull requests are compared with
permissions:
  contents: read
  actions: read          # find the baseline from main
  pull-requests: write   # post the report
jobs:
  eval:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: jaig-eye/evalfence@v0   # pin a full commit SHA in production
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
```

### Try it offline

[`examples/support-bot`](examples/support-bot) (a prompt) and
[`examples/rag-python`](examples/rag-python) (a RAG pipeline) both run offline.
They are small, so comparing two runs of them warns rather than passes.

```bash
npx github:jaig-eye/evalfence run --config examples/support-bot/evalfence.yaml
```

## How it works

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/how-it-works-dark.svg">
    <img src="assets/how-it-works-light.svg" alt="The pull request and main are scored on the same cases, compared case by case, and the 95% confidence interval of the change decides between regression, inconclusive, pass and improved." width="800">
  </picture>
</p>

For each metric, evalfence averages each case's trials, takes the difference between the pull
request and the baseline *on the same cases*, and builds a 95% confidence interval around the
mean difference by resampling **cases** (not trials, which would make the interval too narrow).

| Verdict | Meaning | Build |
|---|---|---|
| ❌ **regression** | A drop that is statistically real and at least `max_drop` (default 0.03). | fails |
| ⚠️ **inconclusive** | The interval is too wide to rule out a drop of `max_drop`, or there are too few cases to be sure nothing broke unseen (about 122 at the default). The suite is too small or too noisy to say. | warns (configurable) |
| ✓ **pass** | The interval rules out any drop bigger than `max_drop`, and the suite is big enough that one could not have been missed. | passes |
| 🟢 **improved** | The whole interval is above zero. | passes |

Testing several metrics together raises the bar (Holm correction), so gating five metrics does
not make a false alarm five times as likely. Cases you added, removed or edited in the same
pull request are listed but not compared, since they are not the same question on both sides.
If the model alias moved underneath you (`claude-x` now resolves to a new snapshot), a
regression is reported as inconclusive with the reason, rather than blamed on your change.

The details, and the simulations behind the numbers, are in [docs/methodology.md](docs/methodology.md).

### Is the maths right?

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/false-alarms-dark.svg">
    <img src="assets/false-alarms-light.svg" alt="False alarm rate in simulation: evalfence 2.45%, treating every trial as independent 11.6%, against a 2.5% target." width="800">
  </picture>
</p>

Here a change helps some cases and hurts others, but average quality stays the same. evalfence
raises a false alarm about as often as it should. Counting every trial as separate evidence, a
common shortcut, does so almost five times as often. Both were measured with `max_drop: 0`; the
default of 0.03 is more forgiving. These are simulated scores, not a promise about your data; the setup is in
[docs/methodology.md](docs/methodology.md).

## Usage

### Configuration

```yaml
# evalfence.yaml
version: 1

defaults:
  trials: 3
  provider: { type: anthropic, model: claude-haiku-5-5, max_tokens: 400 }

gate:
  max_drop: 0.03          # largest acceptable drop on the 0-1 score scale
  on_inconclusive: warn   # warn | fail | pass

suites:
  - name: support-bot
    dataset: evals/support.jsonl          # one case per line: {"id", "vars", "expected"}
    target:
      type: prompt
      system: prompts/system.md
      prompt: prompts/answer.md           # {{question}} is filled from each case's vars
    metrics:
      - { type: contains, name: states_the_policy }      # the case's `expected` is in the answer
      - { type: regex, name: cites_source, pattern: "\\[\\d+\\]" }
      - type: rubric                                     # an LLM judge scores 1-5
        name: helpfulness
        rubric: The answer is correct, direct, and adds nothing that was not asked.
```

Editors that understand JSON Schema can autocomplete this file:
`# yaml-language-server: $schema=https://raw.githubusercontent.com/jaig-eye/evalfence/main/schema/evalfence.schema.json`.
Every option is in [docs/config.md](docs/config.md).

### Test a RAG pipeline

Point evalfence at the pipeline you already have, in any language. It is started once and kept
running; evalfence writes one JSON line per request to its stdin and reads one back from stdout.

```yaml
suites:
  - name: help-center
    dataset: evals/rag.jsonl     # {"id", "vars": {"question"}, "expected", "relevant_ids": [...]}
    trials: 1                    # a pipeline that never varies needs only one
    target: { type: command, command: [python3, rag.py], workers: 2 }
    metrics:
      - { type: recall_at_k, k: 5 }
      - { type: mrr }
      - { type: contains, name: answer_has_fact }
      - { type: faithfulness }     # a judge checks the answer against the retrieved text
```

```python
# rag.py
import json, sys
for line in sys.stdin:
    request = json.loads(line)                      # {"id", "case_id", "vars", "trial"}
    answer, docs = my_pipeline(request["vars"]["question"])
    print(json.dumps({
        "id": request["id"],                        # always echo the id
        "output": answer,
        "contexts": [{"id": d.id, "text": d.text} for d in docs],   # in rank order
    }), flush=True)
```

A complete, dependency-free version is in [`examples/rag-python`](examples/rag-python).

### Gate results from another tool

Already scoring with another framework? Feed its scores in as JSON lines and get the same
paired comparison, confidence intervals and report:

```yaml
suites:
  - { name: external, results: scores.jsonl }
```

```json
{"case_id": "refund-3", "trial": 0, "metric": "accuracy", "score": 1, "input_hash": "9f2c1a"}
```

Give `input_hash` a value that changes when a case's question or reference changes, so edited
cases are left out of the comparison instead of counted as a regression.

## Action reference

```yaml
- uses: jaig-eye/evalfence@v0
  with:
    config: evalfence.yaml
```

| Input | Default | |
|---|---|---|
| `config` | `evalfence.yaml` | Path to the config. |
| `working-directory` | `.` | Where `config` is resolved from. |
| `suite` | all | Run only this suite. |
| `baseline` | `artifact` | `artifact` (latest successful run on the base branch), `file` (`baseline-path`), or `none`. |
| `baseline-branch` | PR base | Branch the baseline comes from. |
| `artifact-name` | `evalfence-results` | Name of the results artifact. |
| `artifact-retention-days` | `30` | Baselines older than this are gone. |
| `comment` | `true` | Post and update one pull request comment. |
| `comment-tag` | | Keeps two evalfence jobs on one pull request from sharing a comment. |
| `on-missing-secrets` | `auto` | `auto` skips on fork pull requests and fails elsewhere. |
| `github-token` | `github.token` | |

Outputs: `verdict` (`pass`, `warn`, `fail`, `error`, `no_baseline`, `recorded`, `skipped`),
`results-path`, `report-path`. The report is also written to the job summary.

## CLI reference

```bash
npx github:jaig-eye/evalfence check                              # check config, data and keys; no model calls
npx github:jaig-eye/evalfence run --config evalfence.yaml        # run the suites, write .evalfence/results.json
npx github:jaig-eye/evalfence run --baseline base.json          # ...and compare, exit 1 on a regression
npx github:jaig-eye/evalfence compare base.json head.json       # compare two results files
npx github:jaig-eye/evalfence import scores.jsonl --suite name  # turn another tool's scores into a results file
npx github:jaig-eye/evalfence init                              # scaffold a project
```

Exit codes: `0` no regression, `1` regression, `2` the run itself was broken (bad config,
missing key, too many errored trials). A broken run is never reported as a verdict.

## Troubleshooting

| You see | Do this |
|---|---|
| `Missing API key` | Set the variable it names in your shell. On GitHub, add a repository secret and pass it to the step under `env:`. |
| `too many errored trials` | Read the *Most common error* line under it. 401 is a wrong key, 404 is usually a wrong model name. |
| The judge's model rejects `temperature` | Set `temperature: null` on the judge. |
| `No baseline yet` on every pull request | The workflow must also run on `push` to your base branch, and succeed there once. If your branch is not `main`, change `branches: [main]`. |
| Everything is *inconclusive* | Add cases; the report says about how many you need. Or accept a bigger `max_drop`, which needs fewer: 0.05 needs about 72, 0.10 about 36. To stop the warning, set `on_inconclusive: pass`. |

## How it compares

As of October 2026, from each project's public documentation. Corrections are welcome.

| | Gate | Baseline from your main branch | Needs a vendor account |
|---|---|---|---|
| **evalfence** | Statistical comparison with a confidence interval, plus a power readout | Yes, by default | No |
| promptfoo (`promptfoo-action`) | Fixed pass-rate threshold; repeats counted k-of-n | No: it evaluates the current checkout | No |
| DeepEval | Per-metric thresholds in pytest | No | Optional (Confident AI) |
| Braintrust (`eval-action`) | Compares with a baseline experiment | Yes, as a Braintrust experiment | Yes |
| Inspect AI | None built in; error bars within a single run | No | No |

These are good tools and evalfence does not replace them. The point is the gate: they are
mostly built to *run* evals, and evalfence is built to decide whether a change made things
worse. You can keep scoring with them and gate their scores with evalfence through
[the import](#gate-results-from-another-tool).

## Limitations

- **It can only see what your dataset covers.** A regression on questions you never wrote down is invisible. Add cases when you find a failure in production.
- **An LLM judge is a measuring instrument with its own error.** evalfence runs the judge at temperature 0 unless you set one, flags judge model changes, and refuses to compare scores from a changed rubric. It does not yet calibrate the judge against human labels; see the [roadmap](ROADMAP.md).
- **Small suites detect only big drops.** The report prints the smallest drop your suite can reliably catch. If that number is bigger than the drops you care about, add cases.
- **Small suites cannot pass.** 30 cases can easily miss a change that ruins 6% of answers, so evalfence says *inconclusive* until there are enough cases to rule that out: about 122 for the default `max_drop` of 0.03, 72 for 0.05, 36 for 0.10. That warns and does not fail the build unless you ask it to. *Improved* only says the average went up; it does not promise that nothing broke.
- **The gate settings come from the pull request.** Someone who can edit `evalfence.yaml` can loosen it. Protect it with CODEOWNERS and required review; see [docs/security.md](docs/security.md).
- **Results are only comparable when the pipeline around the model is stable.** Changing the dataset row is handled; changing a judge or metric definition is detected and not compared.
- **It compares two runs, so a slow slide gets through.** Five pull requests that each lose 0.02 can all pass, because each is under `max_drop`. Compare against an older saved baseline now and then.
- **Removed cases and metrics do not fail the build.** The report lists them, but the build stays green. Review changes to the dataset and config like code.

## Documentation

- [Configuration reference](docs/config.md)
- [Methodology and calibration](docs/methodology.md)
- [Recipes](docs/recipes.md): other providers, a committed baseline, several suites, controlling cost
- [Security](docs/security.md): fork pull requests, secrets, who can change the gate

## Contributing

Issues and pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md). If you change
the statistics, the calibration tests are the thing that has to keep passing.

## Acknowledgements

The method follows the ideas in Evan Miller's [*Adding Error Bars to Evals*](https://arxiv.org/abs/2411.00640)
(2024): treat an eval as an experiment, pair comparisons on the same questions, account for
clustered observations, and plan with power analysis. evalfence uses a case-level bootstrap
where the paper uses analytic standard errors.

## License

[MIT](LICENSE)
