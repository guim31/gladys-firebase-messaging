# Firebase Cloud Messaging

Send push notifications from Gladys to **your own apps** (a personal companion
app, a home app you built with Flutter, React Native, Kotlin or Swift, a web
app) through Firebase Cloud Messaging (FCM), with the official HTTP v1 API of
Google. A scene sends a notification (title, text, image, data for the app,
priority) to a phone or a topic, and Gladys can send you its own messages this
way.

> **Developed without the hardware: feedback welcome.** This integration was
> tested against the real servers of Google (unknown service account, invalid
> token) but without a real Firebase project nor a phone: the successful
> sending was tested against a simulated FCM built from Google's documentation.
> If something does not work as described, please say so on the
> [Gladys forum](https://community.gladysassistant.com) or in the
> [issues](https://github.com/guim31/gladys-firebase-messaging/issues).

## What you need

- Gladys Assistant 5.2.0 or later, with Internet access.
- A **Firebase project** with an app that receives FCM messages: the app gets
  a **registration token** from the Firebase SDK (`getToken()`), or subscribes
  to a **topic**. This integration does not provide the app.
- A **service account key** of that project: in the
  [Firebase console](https://console.firebase.google.com/), **Project
  settings → Service accounts → Generate new private key**. A JSON file is
  downloaded. The **Firebase Cloud Messaging API (V1)** must be enabled in the
  project (it is by default in new projects; see **Project settings → Cloud
  Messaging**).

## Set up

Install the integration from **Integrations → Install from GitHub** with the
address `https://github.com/guim31/gladys-firebase-messaging`, then fill in its
configuration:

| Field                  | What to enter                                                                                                                                                         |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Service account (JSON) | The whole content of the downloaded file (open it in a text editor, copy everything, paste).                                                                          |
| Recipients             | Short names for your tokens and topics: `Phone = dXk…:APA91b…; Family = /topics/family`. 20 at most; an unreadable entry is ignored, the widget and the check say it. |
| Default priority       | Normal, or High: High wakes a phone in power saving mode, use it for what is urgent.                                                                                  |
| Daily cap              | The most notifications sent over 24 hours (100 by default): protects from a scene that loops.                                                                         |
| Language               | Language of the title of Gladys messages, of the note on images and of the errors of the triggers.                                                                    |

The field drops the line breaks of the JSON: that is fine, the file still
reads. As soon as the configuration is saved, the integration asks Google for
an access token: the status of the integration turns red with the reason if
Google refuses the key.

Then press **Check the key and the recipients**: the integration asks Google
for a token, then checks every recipient of the list with a dry run (FCM
validates the message, nobody is notified, nothing is counted). The answer
lists each recipient: `OK`, or why it fails (a token no longer registered, a
token of another project).

### Write to your app

In your app, show the notification (the system does it when the app is in the
background) and read the data:

- `notification.title`, `notification.body`, `notification.image`;
- `data`: the key/value pairs of the scene, all strings; a Gladys message
  carries `source = gladys`.

A message with data but neither title nor text is a **silent data message**:
your app code receives it, nothing is shown. On iOS it is sent as a background push: iOS wakes the app if its background notifications are on, and may delay it when the battery is low.

## What Gladys sends

- **Your Gladys messages** (the messages of your scenes, the answers of Gladys,
  its system messages): only if you fill in **My recipient** in your Gladys
  profile, under the Firebase block of "My account": a name of the recipient
  list, or the token of your app. A priority can be chosen too. The message is
  shown with the title "Gladys", its Markdown turned into plain text; a longer
  one than 4 KB is cut with "…", and a camera image is replaced by a short note
  (FCM only takes the address of an image).
- **The notifications of the scene action.**

## Dashboard

The **Firebase Cloud Messaging** widget shows whether Google accepts the key
(or which setting is missing), the notifications sent over the last 24 hours
against the daily cap, the time of the last one, the last failure (a dead token
is named: "Token no longer valid: Phone"), and a **Check recipients** button running
the dry run above. The failure row and the button can each be hidden in the
settings of the widget.

## Scenes

### Triggers

- **Firebase notification not sent**: a notification of a scene or of Gladys
  could not be sent. Filters: the reason (configuration incomplete, service
  account refused, token no longer registered, recipient refused, message
  refused, daily cap reached, too many messages for FCM, Google unavailable,
  no answer from FCM) and who sent it. Variables: `reason`, `origin`,
  `recipient`, `error`. At most once per reason every 15 minutes, so a scene
  answering it cannot loop.
- **Firebase daily cap reached**: the notifications of the last 24 hours
  reached the cap of the configuration. Once, until the count drops below.
  Variable: `limit`.

### Actions

**Send a Firebase notification**: the recipient (a name of the list, a token,
or `/topics/name`), the title, the text, an image (`https://` address, shown with a title or a text only), data for
the app (`door=garage; state=open`, or a JSON object) and the priority (empty:
the one of the configuration). Variables of the scene are allowed. A failure shows in red with the reason; only this action fails, the rest of the scene goes on.

### Scene ideas

- When the doorbell rings, send "Someone at the door" with the High priority.
- At night, send a silent data message `screen=off` to the wall tablet: your
  app turns its screen off.
- With **Firebase notification not sent** and the reason "token no longer
  registered", send yourself a Gladys message by another channel: the app was
  reinstalled and its new token must be copied.

## Troubleshooting

- **"Google refuses the service account"**: the key was deleted in the console,
  or the service account was removed. Generate a new key and paste it.
- **"The clock of the Gladys machine is wrong"**: Google refuses a signed
  request dated more than a few minutes off. Set the time of the machine
  (NTP).
- **"The Firebase Cloud Messaging API is disabled"**: enable **Firebase Cloud
  Messaging API** in the Google Cloud console of the project.
- **"The token of … is no longer registered"**: the app was uninstalled,
  reinstalled or its data cleared; its token changed. Copy the new token from
  the app into the recipient list.
- **"The token of … belongs to another Firebase project"**: the service account
  and the app do not belong to the same project.
- **Sent, but nothing shows on the phone**: with the app in the foreground, the
  system does not show the notification: your app must. Check that the app
  asks for the notification permission (Android 13+, iOS).
- **"No answer from FCM"**: the request left but no answer came back. The
  notification may have arrived: it is not sent again.

## Limits

- Notifications go through Google's servers: Internet is needed, and they are
  not end-to-end encrypted. Do not send secrets in them.
- 4 KB of title, text and data at most per message; the image must be a public
  address. FCM is free; Google limits a single device to about 240 messages
  per minute and a project to 600,000 per minute, and lowers the High
  priority of apps that send many high-priority messages nobody sees (Android).
- One recipient per notification (a topic reaches all its subscribers);
  conditions on topics are not offered.
- Sending only: the app cannot answer Gladys through this integration.
- Not affiliated with Google. Firebase is a trademark of Google LLC.
