# Firebase Cloud Messaging for Gladys Assistant

An external integration for [Gladys Assistant](https://gladysassistant.com)
that sends push notifications to **your own apps** through
[Firebase Cloud Messaging](https://firebase.google.com/docs/cloud-messaging)
(FCM), with the official HTTP v1 API: a scene, or a message of Gladys, reaches
a phone (registration token) or every subscriber of a topic, with a title, a
text, an image, data for the app and a priority.

> **Developed without the hardware: feedback welcome.** The integration was
> tested against the real servers of Google (an unknown service account, an
> invalid access token), but without a real Firebase project, a phone nor a
> real Gladys: a successful delivery was only tested against a simulated FCM
> built from Google's documentation. Please report what works and what does
> not in the [issues](https://github.com/guim31/gladys-firebase-messaging/issues)
> or on the [Gladys forum](https://community.gladysassistant.com).

## Features

- **Scene action** _Send a Firebase notification_: title, text, image address,
  data (`key=value; …` or a JSON object), normal or high priority, to a named
  recipient of the configuration, a token or `/topics/<name>`. Data without
  title nor text makes a silent data message (an iOS background push).
- **Gladys messages** (scenes "Send a message", answers of Gladys, system
  messages) forwarded as notifications to the recipient each user picks in
  "My account" (a send-only communication channel).
- **Check** action and widget button: the key is exchanged for a token, then
  every recipient is tried with `validate_only`: dead tokens show, nobody is
  notified.
- **Daily cap** over a sliding 24 hours, and the triggers _Firebase daily cap
  reached_ and _Firebase notification not sent_ (filtered by reason, including
  "token no longer registered", and by origin; variables `reason`, `origin`,
  `recipient`, `error`).
- **Dashboard widget**: key state, notifications sent in 24 h against the cap,
  last one, last failure (a dead token named), check button.
- Documentation in English, French, German and Spanish
  ([docs/](docs/en.md)).

## Requirements

- Gladys Assistant 5.2.0 or later, with Internet access.
- A Firebase project with an app that receives FCM messages (this integration
  does not provide the app), and a **service account key** of that project
  (Firebase console → Project settings → Service accounts → Generate new
  private key), with the Firebase Cloud Messaging API (V1) enabled.

## Installation

In Gladys, **Integrations → Install from GitHub**, address
`https://github.com/guim31/gladys-firebase-messaging`. Paste the whole JSON of
the service account in the configuration, list the recipients
(`Phone = <token>; Family = /topics/family`), then press **Check the key and
the recipients**. Each user who wants the Gladys messages fills in **My
recipient** in "My account".

## How it works

- **OAuth 2 without a Google library**: a JWT signed RS256 with the key of the
  service account (`node:crypto`), exchanged at
  `https://oauth2.googleapis.com/token` for an access token with the scope
  `https://www.googleapis.com/auth/firebase.messaging`, cached until 5 minutes
  before it expires. The `token_uri` of the JSON is ignored: the signed
  assertion only goes to Google.
- **Send**: `POST https://fcm.googleapis.com/v1/projects/{project}/messages:send`.
  High priority sets `android.priority: HIGH`, `apns-priority: 10` (5 for a
  message without alert, as Apple requires) and `Urgency: high`.
- **Errors** are read from the FCM error codes: `UNREGISTERED` (dead token),
  `SENDER_ID_MISMATCH`, `INVALID_ARGUMENT`, `QUOTA_EXCEEDED`,
  `THIRD_PARTY_AUTH_ERROR`, `UNAVAILABLE`/`INTERNAL`, plus `UNAUTHENTICATED`
  (one new token, one more try) and `PERMISSION_DENIED` (API disabled, role
  missing). A refused key turns the connection status red.
- **Never twice**: a request whose fate is unknown (no answer after the body
  left) is counted and not sent again; only a request that surely never left
  is retried once (never for a Gladys message, acked within 5 s).
- `/data/fcm-state.json` keeps the times of the last 24 hours (the cap), the
  last sending and the last failure. No key, token or text is stored.

## Checked for real, and what was not

- **Real Google, without an account** (06/12/2026, also from the locked
  container): the token endpoint answers `400 invalid_grant` "Invalid grant:
  account not found" to a well-signed JWT of an unknown service account, and
  FCM answers `401 UNAUTHENTICATED` to an invalid access token. Both answers are
  fixtures (`test/fixtures/fcm/`), and the integration reports the first as a
  refused key.
- **Simulated**: a successful token, a successful send, `validate_only`, and
  the documented error codes (unregistered token, quota, sender mismatch, API
  disabled, 5xx) come from an in-memory Google that checks the JWT signature
  and claims and the message rules of the documentation
  (`test/helpers/fakeGoogle.js`).
- **Not checked**: a real Firebase project, a real phone receiving the
  notification, the rendering on Android, iOS and the web, a real Gladys.

## Limitations

- Sending only; one recipient per notification (topic conditions are not
  offered); 4 KB of title, text and data; the image must be a public address
  (a camera image of a Gladys message cannot follow).
- Notifications go through Google and are not end-to-end encrypted.
- FCM limits: about 240 messages per minute to one device, 600,000 per minute
  per project; Android lowers the high priority of apps whose high-priority
  messages are never shown.

## Development

```bash
npm ci
npm run format:check
npm run lint
npm test
npx -y github:GladysAssistant/integration-store --skip-image-check .
```

The tests run against the fake Gladys of the SDK and the in-memory Google; they
never touch the network. See [CLAUDE.md](CLAUDE.md) for the project rules.

## Credits

- [Firebase Cloud Messaging](https://firebase.google.com/docs/cloud-messaging)
  documentation (Google, CC BY 4.0): the HTTP v1 API, its error codes and the
  service account OAuth 2 flow. The cover shows the official Firebase logo
  ([Firebase brand guidelines](https://firebase.google.com/brand-guidelines)).
- [LlamaLab Automate for Gladys](https://github.com/guim31/gladys-llamalab-automate)
  and [Pushcut for Gladys](https://github.com/guim31/gladys-pushcut): the
  structure of this integration ("My account", cap, triggers, widget, `/data`
  store). [ntfy](https://github.com/callemand/gladys-ntfy) and
  [Simplepush](https://github.com/LM1LC3N7/gladys-simplepush) for Gladys were
  read for the notification side.
- Home Assistant has no integration sending through FCM with a service
  account; no third-party code was copied.

## Disclaimer

This project is not affiliated with, endorsed or sponsored by Google. Firebase
is a trademark of Google LLC.
