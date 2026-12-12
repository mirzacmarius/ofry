# Deploying Ofry.ro

Every push to `main` runs CI first. When CI passes and the commit is still the newest on `main`, `.github/workflows/deploy.yml` deploys:

1. the **backend** (database, functions, file storage, login) to **Convex**, then
2. the **website** to **Cloudflare Workers**.

The workflow skips itself until it has the keys below. You do this setup once and it takes about 15 minutes.

You'll need two free accounts: [Convex](https://dashboard.convex.dev) and [Cloudflare](https://dash.cloudflare.com). Sign in to both with GitHub if you like.

## Where the values go

All six values go in **GitHub → `mirzacmarius/ofry` → Settings → Secrets and variables → Actions**:
<https://github.com/mirzacmarius/ofry/settings/secrets/actions>

The page has two tabs:

| Tab                               | Button                    | Names                                                                                    |
| --------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------- |
| **Secrets** (hidden after saving) | _New repository secret_   | `CONVEX_DEPLOY_KEY`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `ALCHEMY_PASSWORD` |
| **Variables** (visible)           | _New repository variable_ | `VITE_CONVEX_URL`, `VITE_CONVEX_SITE_URL`                                                |

For each value, type the **Name** exactly as written here (capital letters, underscores), paste the value, and click **Add secret** or **Add variable**.

## Step 1: Convex (3 values)

1. Go to <https://dashboard.convex.dev> and click **Create Project**. Name it `ofry`.
2. At the top of the project, switch the deployment selector from **Development** to **Production**. Everything below must come from **Production**.
3. Open **Settings** in the left sidebar. On **URL & Deploy Key** you'll find:
   - **Deployment URL**, which looks like `https://happy-animal-123.convex.cloud`. Save it as the **variable** `VITE_CONVEX_URL`.
   - **HTTP Actions URL**: the same address ending in `.convex.site`, for example `https://happy-animal-123.convex.site`. Save it as the **variable** `VITE_CONVEX_SITE_URL`.
   - **Generate Production Deploy Key**: click it, copy the key (it starts with `prod:`), and save it as the **secret** `CONVEX_DEPLOY_KEY`.
4. Still in **Settings**, open **Environment Variables** and add two entries. These go in Convex, not in GitHub:
   - `BETTER_AUTH_SECRET`: a long random string. You can generate one at <https://generate-secret.vercel.app/32>, or run `openssl rand -base64 32`.
   - `SITE_URL`: the address people will use to open the site. If ofry.ro isn't connected yet, use the `workers.dev` address from Step 4 for now. Login only works from the address you put here.

## Step 2: Cloudflare (2 values)

1. **Account ID.** Go to <https://dash.cloudflare.com> and open **Workers & Pages** in the left sidebar. The **Account ID** is in the right-hand panel, with a copy button. It's also the long hex string in the browser address bar (`dash.cloudflare.com/<account-id>/...`). Save it as the **secret** `CLOUDFLARE_ACCOUNT_ID`.
2. **API token.** Go to <https://dash.cloudflare.com/profile/api-tokens>, click **Create Token**, and next to the **Edit Cloudflare Workers** template click **Use template**.
   - **Permissions**: keep the template rows and click **+ Add more** to add **Account → Secrets Store → Edit**. Alchemy keeps its deployment records in a Cloudflare Secrets Store, and without this permission the deploy fails with `Unauthorized: Authentication error`.
   - **Account Resources**: Include → your account.
   - **Zone Resources**: Include → All zones (or just `ofry.ro` once the domain is on Cloudflare).
   - Click **Continue to summary**, then **Create Token**, and copy the token. Cloudflare shows it only once. Save it as the **secret** `CLOUDFLARE_API_TOKEN`.

## Step 3: Alchemy password (1 value)

Alchemy is the tool that deploys the website. It needs a password to encrypt its deployment records. Make up any long random string, for example from <https://generate-secret.vercel.app/32>. Save it as the **secret** `ALCHEMY_PASSWORD`. Never change it afterwards.

## Step 4: Run the deploy

1. Open <https://github.com/mirzacmarius/ofry/actions/workflows/deploy.yml> and click **Run workflow** → **Run workflow**. Any later push to `main` also deploys, once its CI passes.
2. When the run turns green, open the **Deploy web app to Cloudflare** step. The website address is near the end of the log, something like `https://ofry-web-prod.<your-subdomain>.workers.dev`.
3. Set Convex `SITE_URL` (Step 1.4) to that address, or to `https://ofry.ro` once the domain is connected.
4. Optional demo data: Convex dashboard (Production) → **Functions** → `seed:run` → **Run function**.

## Optional: email

Without email the site works, but nobody can reset a forgotten password, addresses are not confirmed, and a seller only learns about a new message when the site is open. To switch email on:

1. Create an account at <https://resend.com> and add your domain under **Domains**. Resend lists a few DNS records; add them where the domain's DNS is kept and wait for **Verified**.
2. Under **API Keys**, create a key with **Sending access**.
3. In Convex (Production → **Settings** → **Environment Variables**) add:
   - `RESEND_API_KEY`: the key from step 2.
   - `EMAIL_FROM`: the sender on the verified domain, for example `Ofry <noreply@ofry.ro>`.
   - `SITE_NAME` (optional): the name used in emails. Defaults to `Ofry`.

Nothing needs deploying: from the next request, the sign-in form offers "Ai uitat parola?", new accounts get a confirmation email, **Contul meu** shows the email settings, and unread messages, offers, price drops, saved-search matches and expiring listings are emailed. Every email has a one-press unsubscribe link. Remove `RESEND_API_KEY` to switch it all off again.

## Optional: moderators

Reporting a listing, blocking someone in chat and the limits on how often one account can publish or write need no setup. To review what people report, add in Convex (Production → **Settings** → **Environment Variables**):

- `MODERATOR_IDS`: the user ids of the accounts that moderate, separated by commas. An account's id is the last part of its public profile's address: **Contul meu** → **Vezi profilul public** → `/seller/<id>`.

Nothing needs deploying: from the next request those accounts find **Moderare** in **Contul meu**, with the reported listings (keep or hide), the hidden listings, the messages from the contact page and the suspended accounts, and they are notified of a new report or contact message. From then on a listing reported by three different people leaves the site until a moderator has looked at it. While `MODERATOR_IDS` is empty nothing is hidden on its own, because nobody could show it again.

## Notifications on the device

Nothing to set up. Someone who switches on **Notificări pe acest dispozitiv** in **Contul meu** gets messages, offers, price drops, saved-search matches and expiring listings as notifications of their phone or computer, even with the site closed (web push). On an iPhone the switch appears once Ofry is added to the home screen.

- The deploy creates the server's key pair once (the step **Create the notification keys if there are none**, `pushNode:ensureKeys`) and keeps it in the Convex table `pushKeys`. Browsers subscribe with its public half, so the row must stay: deleting it silences every device until each person switches notifications on again.
- A device belongs to the address of the site it was switched on at. When the site moves to its own domain, people switch notifications on again there.
- A notification is encrypted for the one browser it goes to and sent through that browser's own service (Google, Mozilla, Apple or Microsoft). No account with any of them is needed.

## Search engines and link previews

Nothing to set up. A small Worker (`apps/web/worker`) is deployed beside the site's files. A browser opening a page gets the files straight from Cloudflare, as before, without running it. Search engines and link previews (a link pasted in WhatsApp, Facebook or Slack) do not run the app, so the Worker fills in the title, description and photo of a listing, a seller or a search from Convex, answers 404 for a listing that is gone, and serves `/sitemap.xml`. `/robots.txt` names the sitemap.

- To see what they get: `curl -H "x-crawler-view: 1" https://<site>/listing/<id>`. The sitemap: `curl https://<site>/sitemap.xml` (a browser tab shows the app instead, since a browser opening a page is always given the app).
- Only these requests count towards the Workers plan's daily allowance (100,000 on the free plan). Past it they are refused until the next day; people's visits are not affected.
- When the site moves to its own domain, set the address in two places: Convex's `SITE_URL` (the addresses inside pages and in the sitemap) and the GitHub repository variable `SITE_URL` (`robots.txt` and the files for agents, at the next deploy).
- Once the domain is connected, add it in [Google Search Console](https://search.google.com/search-console) and submit `https://<domain>/sitemap.xml` there.

## Checklist

| Name                    | Kind (GitHub tab)  | Where it comes from                                                                                     |
| ----------------------- | ------------------ | ------------------------------------------------------------------------------------------------------- |
| `CONVEX_DEPLOY_KEY`     | Secret             | Convex → Production → Settings → Generate Production Deploy Key                                         |
| `VITE_CONVEX_URL`       | Variable           | Convex → Production → Settings → Deployment URL (`.convex.cloud`)                                       |
| `VITE_CONVEX_SITE_URL`  | Variable           | Convex → Production → Settings → HTTP Actions URL (`.convex.site`)                                      |
| `CLOUDFLARE_ACCOUNT_ID` | Secret             | Cloudflare → Workers & Pages → Account ID                                                               |
| `CLOUDFLARE_API_TOKEN`  | Secret             | Cloudflare → Profile → API Tokens → "Edit Cloudflare Workers" template + Account → Secrets Store → Edit |
| `ALCHEMY_PASSWORD`      | Secret             | Any random string you make up                                                                           |
| `BETTER_AUTH_SECRET`    | **Convex** env var | Any random string you make up                                                                           |
| `SITE_URL`              | **Convex** env var | The site's address (workers.dev URL for now, later `https://ofry.ro`)                                   |
| `RESEND_API_KEY`        | **Convex** env var | Optional, for email: Resend → API Keys                                                                  |
| `EMAIL_FROM`            | **Convex** env var | Optional, for email: the sender on a domain verified in Resend, e.g. `Ofry <noreply@ofry.ro>`           |
| `MODERATOR_IDS`         | **Convex** env var | Optional, for moderation: the user ids of the moderators, separated by commas                           |
