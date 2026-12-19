# Vault for Bulwark Mail

Bring your [Vaultwarden](https://github.com/dani-garcia/vaultwarden) or
Bitwarden vault to [Bulwark Mail](https://bulwarkmail.org):

- **Vault** in the top bar opens your web vault in a new tab. When the
  administrator sets an SSO identifier, it goes straight into single sign-on,
  so people already signed in to your identity provider land in their vault
  without typing anything.
- **Vault link** in the composer shares a secret as a Bitwarden Send: you type
  the text, choose how long the link works (1 hour to 30 days), and optionally
  how many times it opens and a password for it. The plugin inserts the link
  where your cursor is; the recipient opens it on the vault's own web page.

## How a link stays private

- Your master password turns into your master key in your browser (PBKDF2 or
  Argon2id, as your account is set up). Only the master password hash goes to
  the vault, as with every Bitwarden client.
- Bulwark's secret proxy carries the sign-in and keeps the vault's access token
  on the webmail server for the one request; the plugin never sees it. Once the
  Send is made, the plugin replaces the stored token with the vault's public
  version string, so no usable token stays behind.
- Your vault's user key is opened in the dialog's memory, encrypts the Send's
  random key, and is wiped. The Send's key travels only in the link's fragment
  (after `#`), which browsers don't send to any server.
- The plugin keeps two things in its browser storage: the email of your vault
  account (to fill it in next time) and a random device id for the vault.
  No password, key or token.
- The vault is never shown inside the webmail. Vaultwarden and Bitwarden refuse
  to be framed by another site (`frame-ancestors 'self'`), and a password manager
  inside someone else's page invites clickjacking, so Vault always opens a tab.

## What it can't do

- **Accounts without a master password** (single sign-on with trusted devices,
  passkey only) can't make links here. The dialog says so and offers **Open Send
  page**, which makes the same link in the vault itself.
- **Two-step login:** authenticator app codes and email codes work. Security
  keys (WebAuthn), Duo and YubiKey OTP don't.
- **Text only:** file Sends are made in the vault.
- A vault that only allows single sign-on (Vaultwarden `SSO_ONLY`, Bitwarden's
  *Require single sign-on* policy) refuses master password sign-in, and with it
  the link button. **Vault** still works.
- Accounts on Bitwarden's newer encryption keys (v2) are not supported yet.

## Install

You need Bulwark Mail 1.15 or later (tested with 1.22) and Vaultwarden 1.37 or a
Bitwarden server (tested with Vaultwarden 1.37.5 and OIDCWarden 2026.10). Every
step is for the people who run your Bulwark.

### 1. Bulwark: let plugins run

- Plugins must be on for users: in the admin panel (`/admin`), *Plugins* >
  *Plugins* (the policy switch `features.pluginsEnabled`).
- Bulwark's *No third-party traffic* mode (`NO_THIRD_PARTY_TRAFFIC`) must be off
  for **Vault link**: the sign-in to the vault goes through a connected account.
- **Vault link** signs in from the Bulwark **server**, so the server must reach
  your vault. If the vault is on a private network or behind a VPN, list its
  origin in `PLUGIN_PROXY_PRIVATE_ORIGINS`, for example
  `PLUGIN_PROXY_PRIVATE_ORIGINS=https://vault.example.lan`; Bulwark's proxy
  refuses private addresses otherwise. **Vault** only needs the person's browser
  to reach the vault.

### 2. Bulwark: install the plugin

1. Download `vault.zip` from the
   [latest release](https://github.com/BRF-Tech/vault-bulwark/releases/latest).
   `vault.zip.sha256` next to it holds its SHA-256
   (`sha256sum -c vault.zip.sha256`). To build it yourself instead:
   `npm ci && npm run package`; the same commit gives the same file.
2. In the admin panel, *Plugins* > **Upload plugin**, and choose `vault.zip`.
   Bulwark lists what the plugin may do (see [Permissions](#permissions)).
3. Turn it on (*Always on* for everyone, or users turn it on themselves) and set:
   - **Vault address** (`vaultUrl`): your web vault, for example
     `https://vault.example.com`. A vault under a path keeps it:
     `https://example.com/vault`. The buttons appear once this is set.
   - **SSO identifier** (`ssoIdentifier`, optional): when set, **Vault** opens
     `<vault>/#/sso?identifier=<it>` and the web vault starts single sign-on at
     once. Leave it empty to open the vault's start page.
   - **Vault links in the composer** (`sendLinks`): on by default.

**Updating:** upload the newer `vault.zip` the same way. Bulwark keeps the
settings and each user's approval of the vault server.

### 3. Your vault

Nothing to change. Two things to know:

- Each link is a sign-in to the vault from the Bulwark server's address.
  Vaultwarden limits sign-ins per address (`LOGIN_RATELIMIT_SECONDS`,
  `LOGIN_RATELIMIT_MAX_BURST`, 10 at once by default); a large organisation may
  want to raise the burst.
- The first link from a browser registers a device called *Bulwark Mail* in the
  account, and the vault may email a *new device* notice, as for any new client.

## Using it

- **Vault** (top bar; in the bar's menu when there is no room): opens the vault.
- **Vault link** (composer, in *Options* when the tools row is full): the first
  time, Bulwark asks you to approve the vault's server. Then type what to share,
  pick the expiry, enter your vault email and master password, and **Create
  link**. If your account uses an authenticator app or email codes, the dialog
  asks for the code. The link is inserted as *Secure link* with its expiry.
- Your defaults for the expiry and the view limit are in *Settings* > *Plugins*
  > *Vault*.

## Permissions

| Permission | Why |
|---|---|
| `ui:toolbar` | the **Vault** button in the top bar |
| `ui:composer-toolbar` | **Vault link** in the composer |
| `compose:write` | inserts the link where your cursor is |
| `http:proxy` | signs in to your vault and makes the Send through Bulwark's secret proxy |

The plugin doesn't read your mail.

## Development

```sh
npm ci
npm test          # unit tests, with node:crypto as the reference for the key handling
npm run package   # dist/ and vault.zip
npm run check     # the extension directory's review rules, translations
```

`e2e/` drives a running Bulwark with Playwright: `install.cjs` installs the ZIP
and sets the admin settings, `flows.cjs` runs the steps (`open`, `link`, `totp`,
`wrong`), and `account.cjs` makes throwaway accounts on a **test** vault with
open signups. The checks open every link as a recipient in a fresh browser and
read the text back from the vault's own web page.

## License

[MIT](LICENSE)
