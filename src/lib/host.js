// The plugin api, for code that runs in the background frame (handed to
// activate) and in slot frames (require('@plugin-host')). Library modules take
// `api` as their first argument so they stay testable with a fake.

let current = null;

export function setApi(api) {
  current = api;
}

export function getApi() {
  return current;
}
