# Connect a ChatGPT plan from LibreChat

The model selector's OpenAI settings connect one ChatGPT account to the signed-in LibreChat user. The connector on the user's computer completes the OpenAI OAuth flow. It transfers the resulting grant to that LibreChat instance over HTTPS, or HTTP loopback for local testing. The server keeps the connection encrypted with the same credentials encryption configuration as provider keys and uses it for that user's ChatGPT Plan requests. The browser gets connection status and models.

## Run locally

1. Install Node.js 24.22.3 or later and start a dedicated local MongoDB database. Run `npm ci` and `npm run frontend` in this fork.
2. Configure an ignored `.env` with the local MongoDB URI and LibreChat session and credential secrets. Use `HOST=127.0.0.1`, `PORT=37426`, `DOMAIN_CLIENT=http://127.0.0.1:37426`, `DOMAIN_SERVER=http://127.0.0.1:37426`, `CONFIG_PATH=config/chatgpt-plan.example.yaml`, and `ENDPOINTS=custom,agents`. Leave the server bound to loopback for this test.
3. Provision an ordinary LibreChat account with `npm run create-user` and start the server with `npm run backend`.
4. On the Mac where the browser runs, start the connector from this fork.

   ```sh
   node config/chatgpt-plan-connect.mjs http://127.0.0.1:37426
   ```

5. Open [LibreChat](http://127.0.0.1:37426/login) and sign in to its local account. In the model selector, open the gear beside **OpenAI** and choose **Continue with ChatGPT**. Consent in the new tab with an eligible ChatGPT Plus or Pro account. The tab confirms the connection and the dialog updates.
6. Select a model under **OpenAI**. Enable **plan-check** from the chat tools menu. Send `Use get_test_receipt and return only the receipt it gives you.` The final answer should match the generated `LC-<UUID>` receipt. Check the app's usage in [ChatGPT settings](https://chatgpt.com/settings/usage).

If the browser asks to allow access to the local network, allow it for this LibreChat instance. With CSP enabled, append `http://127.0.0.1:37425` to `CSP_CONNECT_SRC_EXTRA`.

The connector binds only to `127.0.0.1:37425`. Give it the exact LibreChat base URL used in the browser, including any deployment subpath. It keeps a host identifier locally. Authorization uses a one-time ticket issued to the authenticated LibreChat user. The connector sends the grant only to its configured server. The OAuth callback stays on the computer running the browser.

## Reuse the connection across the owner's profiles

For a privately administered instance where the same person uses multiple LibreChat profiles, add this top-level setting to the server's `librechat.yaml`:

```yaml
chatgptPlanSharing:
  domain: example.com
  ownerUserId: '64b7b398aabcd00011223344'
```

Use the exact email domain and the LibreChat user ID of the profile that will authorize the connection. Keep email and social self-registration disabled (`ALLOW_REGISTRATION=false` and `ALLOW_SOCIAL_REGISTRATION=false`). Provision the owner's profiles with verified email addresses.

Open the gear next to **OpenAI** while signed in as the owner and connect ChatGPT once. Other verified profiles in that same domain and tenant use the owner's saved connection automatically. Connect, reconnect, switch accounts and disconnect from the owner's profile. Profiles outside the configured domain still use their own settings. Removing this setting restores personal connections.

## Server-managed providers

The example config also lists **OpenRouter** and **Qwen local**. Set `OPENROUTER_KEY` and `BIFROST_QWEN_API_KEY` in the LibreChat server environment and restart the backend. In a local install, use the ignored `.env` file. In a deployed install, inject the credentials through the server's secret configuration.

OpenRouter loads its model catalog and uses the server key for chat. Qwen uses `ninfer/qwen4-35b-a3b` at the configured Bifrost gateway. The host running LibreChat must have Tailscale access to `bifrost-share.taila6916.ts.net` to use Qwen.

## Connection lifecycle

Use **Reconnect** to reauthorize the current account and **Connect another account** to replace it after a fresh consent. The server refreshes expired access tokens with the selected connection's issued client ID. Disconnecting removes the server's encrypted connection and attempts to revoke it at OpenAI. You can manage or remove access from ChatGPT usage settings and review account or app usage limits there.

For a separate server, generate a stable `CHATGPT_PLAN_HOST_ID=urn:uuid:<UUIDv4>` and keep it with the deployment configuration. Reconnect uses this ID when initiating authorization for that server. OpenAI documents limitations for host-specific revocation and usage attribution after a session transfer. [VM guide](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms)

The refresh lock is process-local. Run this configuration with one LibreChat backend process. Before enabling ChatGPT plan use in a shared remote deployment, confirm eligibility with OpenAI. [Cookbook](https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt#usage-policy-and-terms) · [Hosted app interest form](https://openai.com/form/sign-in-with-chatgpt-interest/)
