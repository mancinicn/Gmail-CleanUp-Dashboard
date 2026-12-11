# Deploy a test Apps Script project from GitHub Actions

This workflow does not deploy to production. It uses an explicit manual dispatch and the dedicated review/clasp-deployment branch, after synthetic tests and a syntax check pass. No deployment runs on push.

## One-time setup (project owner)

1. Prefer a separate Google account with a synthetic test mailbox. A separate Apps Script project on the same account still has access to the same Gmail mailbox.
2. Create a standalone Apps Script test project, push the test code with clasp, run setup and create an owner-only web app deployment (Execute as me / Only myself). Set the Private list before indexing.
3. On GitHub create the environment **apps-script-test** under Settings > Environments. Restrict deployment branches to **review/clasp-deployment**; use reviewer approval if available. Do not use production credentials. Limit who can push to the deployment branch.
4. Under that environment's secrets, add:
   - CLASPRC_JSON: contents of the test user's ~/.clasprc.json, created by clasp login. This is a sensitive OAuth credential; never commit it, paste it into an issue, or disclose it in chat.
   - TEST_SCRIPT_ID: the separate Apps Script project ID from Project Settings.
   - TEST_DEPLOYMENT_ID: the existing test web app deployment ID from Manage deployments.
5. Verify the workflow code before approving it for the default branch. GitHub requires a workflow_dispatch workflow to exist on the default branch before manual dispatch works. Merge only the reviewed workflow and documentation, not unrelated feature code. Keep review/clasp-deployment up to date and bring approved test feature commits into that branch.
6. Actions > Apps Script test deployment > Run workflow > choose review/clasp-deployment. The workflow tests first; it then installs pinned clasp, writes temporary credential/config files, pushes code and updates the existing deployment to a new version. The URL remains the same. Temporary credential files are removed on exit.

The OAuth token can expire or be revoked. If so, authenticate again locally and update the secret. GitHub Actions runner quotas and Google API quotas apply. Never expose secrets to pull requests or unreviewed code. A successful CI test does not demonstrate that the live Apps Script deployment works; verify the test URL and test mailbox separately.

## Local equivalent

Run node tests/server.test.js. Then from an isolated checkout with a test-only .clasp.json run clasp push followed by clasp update-deployment TEST_DEPLOYMENT_ID. Never reuse a production .clasp.json for test deployment.
