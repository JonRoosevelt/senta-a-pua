# Release the web game

Jonathan tests the [installed staging PWA](https://senta-a-pua-preview-jonroosevelts-projects.vercel.app/). Keep this exact HTTPS origin. It owns the installation and local campaign saves. The fixed address stays in use. Manual uploads have ended.

**Hold handoff and promotion until the fixed address automatically follows protected staging deployments.** A passing GitHub check cannot prove the alias target or sign-in protection. Verify both on every staging push and again immediately before merge.

## From a feature to staging

1. Open a feature PR against `staging`. Vercel builds the branch from GitHub. Use its protected Preview for team checks. Wait for `Web CI` and `Vercel`. Merge into `staging` only when Jonathan requests a test candidate. Use a fresh staging commit so Vercel does not reuse a feature build.
2. On the staging push, check `Web CI` and `Staging push verification`. In Vercel confirm a READY Git Preview for project `jonroosevelts-projects/senta-a-pua` from `JonRoosevelt/senta-a-pua`, branch `staging`, at the current full staging SHA. Record the deployment ID and URL.
3. Match the fixed alias's deployment ID to that Preview. Anonymous requests for the game, manifest, entry script, Gym and admin must require Vercel sign-in. After sign-in, load [release.json](https://senta-a-pua-preview-jonroosevelts-projects.vercel.app/release.json) without cache. Require `environment=preview`, `branch=staging` and the same SHA. Stop on any mismatch.
4. Match the menu version to the hash in the entry script filename. Reopen or reload an old PWA session if it shows the previous version. Never clear site data to update it. The manifest keeps `id`, `start_url` and `scope` at `/`. There is no service worker.
5. On a fresh profile verify four unlocked chapters, visible **GYM LAB** and unchanged campaign saves after exercises and standalone play. Standalone Piave starts at the commander's orders. Ramos plays after Suffolk in campaign and when continuing a saved Piave briefing.

## Approval and production

Open a same-repository `staging` → `main` PR. Record the staging SHA, deployment ID and URL, fixed address, menu version and test results. Review the workflow diff too. Require `Web CI`, `Vercel`, `Staging deployment` and `Production approval` on this PR.

On staging pushes and main PRs, the workflow checks the [latest Vercel status](https://docs.github.com/en/rest/commits/statuses#list-commit-statuses-for-a-reference) for the staging SHA. Success requires bot user `35613825` and the expected project URL. An absent or pending status gets up to nine reads, 15 seconds apart, within a three-minute job limit. If this times out, confirm the same SHA is still current and rerun the failed job after Vercel succeeds. Investigate failures and unexpected sources before proceeding.

Only Jonathan may approve the matching run in GitHub's `production-approval` environment after testing the fixed address. A new staging SHA requires fresh evidence and approval. GitHub requests cancellation of older runs for the same PR. After approval, the job verifies that the [tested merge commit](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request) has current main and the approved staging SHA as parents, its full Git tree matches staging, and staging still points to that SHA.

The check cannot lock either branch. Immediately before manual merge, compare both branch tips with the approval summary and repeat the alias, sign-in and release checks. If either tip changed or the trees differ, stop. Bring staging up to date with main, test the new candidate and obtain fresh approval. Never enable auto-merge.

Vercel rebuilds the merged `main` commit as Production through Git integration. Never upload a build or promote Preview files. The merge SHA can differ from the staging SHA. Match GitHub main to Vercel's Git source, [public release.json](https://senta-a-pua.vercel.app/release.json) and the entry script served on the public domain. Confirm `branch=main`, `environment=production`, the menu version, normal chapter progression and working `GET /api/tuning`. Check that `/admin`, `?admin=1` and Gym/debug flags expose no tools. The SPA rewrite can return game HTML at `/admin`. Auth returns 404 and tuning mutations return 405.

For rollback, revert the faulty change on a feature branch, review the revert through staging and repeat the same approval and production checks. Preserve campaign data.

## Configuration and limits

- Vercel uses `web/`, Vite, Node 26, production branch `main`, Git integration, [system environment variables](https://vercel.com/docs/environment-variables/system-environment-variables) and Preview deployment protection. Configure and verify automatic tracking of `staging` at the fixed address separately. This workflow cannot bind an alias. A branch build alone is insufficient evidence. Never detach the installed address to test a binding.
- Keep the main ruleset bound to GitHub Actions app `15368` for the three workflow checks and Vercel app `8329` for `Vercel`. Keep `JonRoosevelt` as the sole [environment reviewer](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments) with admin bypass disabled. The approval job reads repository contents without checking out or deploying code. Main push checks run alongside Vercel, so PR checks must pass before merge.
- CI installs `web/package-lock.json` with `npm ci`, checks types, runs Vitest and builds QA, staging and production locally. Git LFS supplies nine PNGs. The release checks verify asset filtering, manifest identity, build metadata and known tool markers. CI uses simulated Vercel metadata. Hosted protection, actual device behavior and remote storage require separate verification.
- Only the staging Git Preview serves the deployed admin panel and accepts authenticated changes. Without separate staging credentials, admin stays unconfigured and the game can use default tuning. Never reuse production credentials. Scope any future admin password, session secret and separate Blob store to staging alone. Staging uses `staging/live-tuning.json`. Production reads `live-tuning.json`. Different paths prevent accidental overwrites but do not isolate credentials. Blob tuning contains public game values only.
