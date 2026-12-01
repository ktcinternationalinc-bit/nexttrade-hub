# Hub Deployment Process

## One Automatic Deployment Owner

Vercel's Git integration is the production deployment owner for this repository.
An approved push to `main` builds and deploys the exact pushed commit to the
`nexttrade-hub` project. Do not also run `vercel --prod`, `vercel deploy --prod`,
or a GitHub Actions deployment for the same release.

- Repository: `ktcinternationalinc-bit/nexttrade-hub`
- Vercel project: `prj_0c2jW5UkaWvGWZvXE8JapcfaQqll`
- Vercel team: `team_156nxvQgKQo0dxLKtLHgirD6`
- Production sites: `https://hub.ktcus.com` and `https://nexttrade-hub.vercel.app`

The former GitHub Actions deploy workflow is preserved at
`archived-workflows/deploy.yml.disabled`, outside `.github/workflows`.
It is historical reference, not a second/manual deployment option. Do not
restore it while Vercel's Git deployment remains enabled. GitHub Actions may
be used for tests, but must not independently deploy this project.

## Release Checklist (Including Concurrent Work)

1. Work in an isolated branch/worktree. Do not stage another session's edits.
2. Fetch `origin/main` and inspect active/recent Vercel deployments before a
   release. Preserve concurrent released commits. If a live release has not
   reached main, reconcile its source before pushing; never deploy an older
   application tree over it.
3. Run the relevant regression tests. Integrate current main, resolve conflicts
   deliberately, and rerun affected tests. Do not force-push main.
4. Push the approved commit once. Let Vercel Git build it; do not start a second
   CLI deployment. A non-fast-forward rejection means fetch and reconcile again.
5. Match the deployment's Git SHA to the intended commit, wait for READY, then
   confirm production aliases and relevant live behavior. Do not claim success
   merely because a commit was pushed or a build started.
6. If another release advances main during verification, check ancestry and
   preserve that release. Do not re-promote an older build to win the race.

Emergency rollback/redeployment requires explicit approval and coordination with
any active release. Do not change or disable another session's running job.
GitHub/Vercel secrets and existing application settings are unchanged by this
deployment consolidation.

## Consolidation Verification

The duplicate processes were observed for commit
`240518d01b95e0e67b206d8f54f6839af3ab9a8d`: one Vercel Git build and one
GitHub Actions prebuilt CLI deployment. Both completed before this change.

For the consolidation commit, verify:

- The archived workflow's content matches its original, but no executable
  deployment workflow remains under `.github/workflows`.
- Application files, dependencies, database scripts, and `vercel.json` are
  unchanged from the integrated main baseline.
- Exactly one Vercel deployment is associated with the commit, with source
  `git`; it reaches READY and production resolves to it (or a verified newer
  descendant release).
- GitHub Actions has no deployment workflow run for the same commit.
- Both production sites return a successful response.

Check deployment history and workflow runs again after the build completes,
since absence immediately after a push alone does not prove deduplication.
