# Changelog

## 0.1.1 - 2026-12-23

- **Vault link** signs in to Vaultwarden 2026.11 and later again. Those servers
  refuse a sign-in that doesn't name a client version, and the plugin now sends one.

## 0.1.0 - 2026-12-19

- **Vault** in the top bar opens the Vaultwarden or Bitwarden web vault in a new
  tab, straight into single sign-on when the administrator sets an SSO
  identifier.
- **Vault link** in the composer makes a Bitwarden Send (text) with the
  person's master password and inserts its link: expiry from 1 hour to 30 days,
  an optional view limit and link password, authenticator and email two-step
  codes. Keys stay in the dialog's memory; the access token stays on the webmail
  server for the one request and is then replaced.
- English and Turkish.
