# Security policy

## Reporting a vulnerability

Please do **not** report a security problem in a public issue, pull request or
forum post.

Report it privately through GitHub instead: open the **Security** tab of this
repository, then **Report a vulnerability**.

No such button? Private reporting is not enabled yet: open an issue that only
asks the maintainers for a private contact, without any detail of the problem,
and send the report there.

Include, when you can:

- the version of the integration and of Gladys;
- what an attacker can do, and the steps to reproduce it;
- the log lines that help (remove tokens, passwords and addresses first).

The fix ships as a new version of the integration, and the advisory is
published once users can update.

## Supported versions

Only the latest release receives security fixes: update the integration from
Gladys before reporting a problem.

## Scope

In scope: the code of this repository and the Docker image it publishes.

What the integration handles:

- The **service account JSON** (configuration, kept by Gladys): its private key
  only signs, inside the container, the short-lived assertion sent to
  `oauth2.googleapis.com`; the `token_uri` of the file is ignored. The key, the
  access token it gives and the registration tokens are never written in the
  logs (a token is shown by its last 6 characters at most). Anyone holding the
  key can send notifications to every app of the Firebase project: delete it in
  the Firebase console if it leaks.
- `/data/fcm-state.json`: the times of the notifications of the last 24 hours
  (the daily cap), the time of the last one, and the kind and recipient name of
  the last failure. No key, token or message text is stored.
- Network: outgoing HTTPS to `oauth2.googleapis.com` and `fcm.googleapis.com`
  only; nothing listens. The notifications are not end-to-end encrypted (Google
  can read them).

Out of scope: Gladys Assistant itself (see its
[security policy](https://github.com/GladysAssistant/Gladys/security/policy)),
and the third-party services and devices the integration talks to.
