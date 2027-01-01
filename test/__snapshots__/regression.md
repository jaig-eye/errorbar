<!-- evalfence:report -->

## evalfence ❌ regression in support-bot › helpfulness

### support-bot

| metric | base | head | Δ (95% CI) | verdict |
|---|---:|---:|---:|---|
| `helpfulness` | 0.743 | 0.644 | -0.099 [-0.102, -0.095] | ❌ regression |
| `has_citation` | 0.962 | 0.962 | 0.000 [0.000, 0.000] | ✓ no change |
| `recall@5` | 0.872 | 0.872 | 0.000 [0.000, 0.000] | ✓ no change |

<sub>149 paired cases × 3 trials · detects drops ≥ 0.01 at 80% power · 17 flaky cases · 1.5k tokens · 1m 12s · baseline main@abcdef0</sub>

<details><summary>Biggest drops: support-bot › helpfulness</summary>

**case-074**: 0.638 → 0.479

Input: `{"q":"case-074"}`

Before:
```text
Answer text for case 74, version old.
```

After:
```text
Answer text for case 74, version new.
```

**case-121**: 0.899 → 0.742

Input: `{"q":"case-121"}`

Before:
```text
Answer text for case 121, version old.
```

After:
```text
Answer text for case 121, version new.
```

**case-126**: 0.743 → 0.590

Input: `{"q":"case-126"}`

Before:
```text
Answer text for case 126, version old.
```

After:
```text
Answer text for case 126, version new.
```

</details>

<details><summary>Flaky cases: support-bot (17)</summary>

These cases scored very differently from one trial to the next. Tightening their expected answers or rubric makes the gate more sensitive.

- `case-001` › `has_citation`: 0.000 to 1.000 across trials
- `case-010` › `has_citation`: 0.000 to 1.000 across trials
- `case-019` › `has_citation`: 0.000 to 1.000 across trials
- `case-028` › `has_citation`: 0.000 to 1.000 across trials
- `case-037` › `has_citation`: 0.000 to 1.000 across trials
- `case-046` › `has_citation`: 0.000 to 1.000 across trials
- `case-055` › `has_citation`: 0.000 to 1.000 across trials
- `case-064` › `has_citation`: 0.000 to 1.000 across trials
- `case-073` › `has_citation`: 0.000 to 1.000 across trials
- `case-082` › `has_citation`: 0.000 to 1.000 across trials
- `case-091` › `has_citation`: 0.000 to 1.000 across trials
- `case-100` › `has_citation`: 0.000 to 1.000 across trials
- `case-109` › `has_citation`: 0.000 to 1.000 across trials
- `case-118` › `has_citation`: 0.000 to 1.000 across trials
- `case-127` › `has_citation`: 0.000 to 1.000 across trials
- …and 2 more

</details>

<details><summary>Dataset changes: support-bot</summary>

Added, removed and edited cases are not compared, because they are not the same question on both sides.

- Added (1): `case-151`
- Edited (1): `case-004`

</details>
