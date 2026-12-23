# Release setup

Done once. After it, a release is: merge, test the zip, press Approve ([UPDATE.md](../UPDATE.md)).
Part 1 comes **before** the release jobs are merged; parts 2 to 4 can follow any time later.

## 1. GitHub: the approval door
A GitHub *environment* is a named door with rules. The release jobs can only run through this one.

1. Open the repository → **Settings** → **Environments** → **New environment**.
2. Name it exactly `chrome-web-store` → **Configure environment**.
3. Tick **Required reviewers**, add yourself, and leave **Prevent self-review** unticked (you approve your
   own merges). Press **Save protection rules**.
4. Under **Deployment branches and tags** choose **Selected branches and tags** → **Add deployment branch or
   tag rule** → Ref type **Branch**, name pattern `main` → **Add rule**.

GitHub creates a missing environment with no rules at all. As a second guard, the "Look for a new version"
job stops the release if this environment is missing, has no reviewer, or accepts every branch.

## 2. Google Cloud: a robot account, and trust in this repository only
Use one project for all of this, at [console.cloud.google.com](https://console.cloud.google.com).

1. **Project.** Project picker at the top → **New project** → name `learntube-release` → **Create**, then select it.
   Note its **Project number** (on the project's dashboard; it is digits only, not the project ID).
2. **APIs.** Search for each and press **Enable**: Chrome Web Store API, Identity and Access Management (IAM)
   API, IAM Service Account Credentials API, Security Token Service API, Cloud Resource Manager API.
3. **Robot account.** IAM & Admin → **Service Accounts** → **Create service account** → name
   `chrome-web-store-publisher` → **Create and continue** → skip the optional steps → **Done**. Copy its email.
   Don't create a key.
4. **Pool.** IAM & Admin → **Workload Identity Federation** → **Create pool** (or **Get started**) → name `github` →
   **Continue**.
5. **Provider.** Choose **OpenID Connect (OIDC)**; provider name `learntube`; issuer
   `https://token.actions.githubusercontent.com`; audience **Default audience** → **Continue**.
6. **Attribute mapping.**

   | Google | OIDC |
   | --- | --- |
   | `google.subject` | `assertion.sub` |
   | `attribute.repository_id` | `assertion.repository_id` |
   | `attribute.environment` | `assertion.environment` |
   | `attribute.ref` | `assertion.ref` |

7. **Attribute condition.** This is what limits the trust to this repository, this environment and `main`:

   ```
   assertion.repository_id == '1271962243' && assertion.environment == 'chrome-web-store' && assertion.ref == 'refs/heads/main'
   ```

   Press **Save**.
8. **Let it act as the robot.** On the pool's page press **Grant access** → **Grant access using service account
   impersonation** → pick the robot account → **Only identities matching the filter** → `repository_id` =
   `1271962243` → **Save** → **Dismiss** the configuration file; it isn't needed.

Google says these changes can take five minutes to work.

## 3. Chrome Web Store dashboard
At [chrome.google.com/webstore/devconsole](https://chrome.google.com/webstore/devconsole), signed in as the
account that owns LearnTube, with 2-step verification on:

1. **Account** → add the robot account's email as the service account. Only one is allowed per publisher.
2. **Publisher** → **Settings**: copy the **Publisher ID**.
3. **LearnTube** → **Package**: copy the **Item ID** (32 letters).

The robot account can manage every item of this publisher, not only LearnTube. That is how Google's store
works, and why the trust in step 2.7 is so narrow.

## 4. GitHub: the settings, then the switch
Repository → **Settings** → **Secrets and variables** → **Actions** → **Variables** tab → **New repository variable**.
None of these is a secret.

| Name | Value |
| --- | --- |
| `CHROME_PUBLISHER_ID` | the Publisher ID |
| `CHROME_EXTENSION_ID` | the Item ID |
| `GOOGLE_SERVICE_ACCOUNT` | the robot account's email |
| `GOOGLE_WORKLOAD_IDENTITY_PROVIDER` | `projects/<project number>/locations/global/workloadIdentityPools/github/providers/learntube` |
| `CHROME_WEB_STORE_UPLOAD` | `true` — add this one **last** |

`CHROME_WEB_STORE_UPLOAD` is the switch. Without it, or with any value but `true`, approving makes the tag and
the GitHub release and leaves the store alone. Set it only when parts 2 and 3 are done and no other version is
waiting for Google's review, and **before** you merge the version that should go to the store: turning it on
later doesn't send a version that is already released.
