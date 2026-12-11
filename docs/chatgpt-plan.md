# ChatGPT plan usage on a personal LibreChat instance

The Bleu fork starts at LibreChat-AI/LibreChat `v0.8.9` (`d4e85d2205c78413ee27d631d7e3b7313556f21d`). Keep that commit as the base when reviewing this integration.

This configuration requires an eligible ChatGPT Plus or Pro account in a workspace that grants the app plan usage. The open-source flow registers a client for that user and workspace on first consent. Use a local LibreChat installation under the account holder's control. A remote runtime requires exclusive control by the account holder under the published terms. Contact OpenAI through the interest form for the a proposed shared LibreChat service before using ChatGPT plans there. [Quickstart](https://developers.openai.com/siwc/quickstart) · [Terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) · [Interest form](https://openai.com/form/sign-in-with-chatgpt-interest/)

## Start LibreChat locally

1. Use Node.js 24.22.3 or later and a dedicated local MongoDB database. Run `npm ci` and `npm run frontend`.
2. Create an ignored `.env` with the usual LibreChat MongoDB and generated secret settings. Set `HOST=127.0.0.1`, `PORT=37419`, `DOMAIN_CLIENT=http://127.0.0.1:37419`, `DOMAIN_SERVER=http://127.0.0.1:37419`, `ALLOW_REGISTRATION=false`, `ALLOW_SOCIAL_LOGIN=false`, `SEARCH=false`, `ENDPOINTS=agents,custom`, and `CONFIG_PATH=config/chatgpt-plan.example.yaml`. Keep the development instance off reverse proxies and tunnels.
3. Provision one account with `npm run create-user` and set `CHATGPT_PLAN_OWNER_ID` to that account's `users._id` in MongoDB. Keep the local password and application secrets out of shell arguments and version control.
4. Run `node --env-file=.env config/chatgpt-plan.mjs connect`. Open [the authorization page](http://127.0.0.1:37418/), choose **Continue with ChatGPT** and grant plan usage to **LibreChat (Bleu fork)**. The local page confirms connection after verifying the callback, identity and granted scope.
5. Run `node --env-file=.env config/chatgpt-plan.mjs models` to verify the account's current catalog. If `gpt-6.2-sol` is absent, set `models.default` in a local copy of the example YAML to a model in that catalog that supports local function calls. Point `CONFIG_PATH` at that copy and run `npm run backend`.

The ChatGPT connection supplies inference for the configured LibreChat account. LibreChat still authenticates that account and owns its conversation history. Use a separate local LibreChat account and runtime with its own credential record to test another ChatGPT account. Each record is bound to the issued OAuth client ID and verified ChatGPT subject. The OS user owns the directory (`0700`) and credential file (`0600`) under `~/.config/librechat/chatgpt-plan/`. The configuration in Git has a placeholder; the browser, MongoDB and LibreChat logs do not receive the OAuth access or refresh tokens.

## Verify a turn

1. In [LibreChat](http://127.0.0.1:37419/login) sign in to the local account. Select **ChatGPT Plan**, select the authorized model and enable the local MCP server **plan-check** in the chat tools menu.
2. Send `Run the get_test_receipt tool and return only the receipt it gives you.` The tool generates a random `LC-<UUID>` locally. Compare the tool output with the assistant's final answer.
3. Verify usage for the connected app in [ChatGPT settings](https://chatgpt.com/settings/usage). The test uses only synthetic input.

The transport uses stateless streaming Responses API requests. LibreChat runs MCP tools locally and sends the function result back as conversation input. Use direct local function tools for this integration. [Preview request limits](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)

## Renew or disconnect

LibreChat renews the token near expiry and saves the new access and rotating refresh tokens together. If the refresh token is revoked or unusable, run the `connect` command again and use the same ChatGPT account and workspace. To end the local session, run `node --env-file=.env config/chatgpt-plan.mjs disconnect`. If the command cannot verify remote revocation, remove the app's access in ChatGPT settings. When a request reaches a plan or app usage limit, review the limit under **Usage** and retry only when usage is available again. [Accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions) · [Error recovery](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery)
