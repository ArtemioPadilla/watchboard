## Self review — `ungated-regressions`

| | |
| --- | --- |
| returned by the agent | 3 |
| filed | 3 |
| dropped (unverifiable, duplicate or over cap) | 0 |

- **init-tracker.yml's seed job commits and deploys seeded data without any schema validation** — `.github/workflows/init-tracker.yml:759`
- **The nightly commits data without running the validator that deploy.yml blocks on** — `.github/workflows/update-data.yml:1804`
- **The video type-check and tests are not triggered by several parent-repo files that video/ imports** — `.github/workflows/subpackage-types.yml:24`
