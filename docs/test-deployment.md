# Personal Apps Script test deployment

Share source code only. Each user forks or independently copies the repository into their own GitHub account, creates their own Apps Script project and authorizes clasp with their own Google account. A branch in a shared repository is not a secret boundary. Forks do not inherit upstream Actions secrets. Never use another user's project, deployment, credentials or data spreadsheet. Anyone who can change authorized workflow code may be able to extract its secrets; grant write access only to trusted people.

## One-time configuration in your own repository

1. Prefer a dedicated Google test account with synthetic messages. A second script project under the same account still accesses the same Gmail mailbox.
2. Enable the Apps Script API, sign in with clasp locally, create a standalone test project and push reviewed code. Run setup, create an owner-only web app (Execute as me / Only myself), and save your own Private list before indexing.
3. Create the environment **apps-script-test** in your repository Settings > Environments. Restrict deployments to **review/clasp-deployment** and require approval where supported. If restrictions are unavailable, use a repository under your exclusive control or deploy locally.
4. Add these environment secrets: CLASPRC_JSON (a separate auth file holding only your test account's login, created with `clasp --auth <folder> login`; never your everyday ~/.clasprc.json, and never a file with several accounts — the workflow refuses those), TEST_SCRIPT_ID (your own test project ID), TEST_DEPLOYMENT_ID (your own existing test web app deployment ID). Never send these in chat, issue text, code or logs.
5. Under Settings > Secrets and variables > Actions > Variables add CLASP_DEPLOY_ENABLED=true and CLASP_DEPLOY_REPOSITORY=YOUR_OWNER/YOUR_REPOSITORY. Without matching explicit opt-in settings, the deployment job is skipped. These are not substitutes for access control.
6. Review and merge the workflow into your default branch to enable workflow_dispatch. Keep review/clasp-deployment up to date with reviewed code. Actions > Apps Script test deployment > Run workflow > review/clasp-deployment. The workflow runs synthetic tests, installs pinned clasp, creates temporary credential/config files, pushes and updates your existing test deployment. No deployment on push or pull requests.
7. Test the URL and test mailbox. CI success alone does not prove deployment works.

To disable: set CLASP_DEPLOY_ENABLED=false, remove your secrets and revoke authorization if no longer needed. If a credential leaks, revoke it immediately; removing the commit alone is insufficient. OAuth tokens can expire or be revoked. Never enable shell tracing or print credentials. Local deployment remains an option, with no GitHub secrets.

## Private runtime data

Mail indexes, protection lists, contact data, personal rules, samples and history remain in the user's private Google Drive/Apps Script installation. Do not export them to GitHub, CI, logs, artifacts, public PRs or coding-agent instructions. GitHub deployment transports code and a manifest, not runtime configuration. See [personalization workflow](personalization.md).
