# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [1.0.0] - 2026-12-06

### Added

- Push notifications to your own apps through Firebase Cloud Messaging (HTTP
  v1 API), authenticated with the JSON key of a service account (OAuth 2
  token signed in the container, cached).
- Scene action "Send a Firebase notification": title, text, image, data for
  the app, normal or high priority, to a named recipient (registration token
  or topic), a token or `/topics/<name>`; data alone makes a silent message.
- Gladys messages forwarded as notifications to the recipient each user picks
  in "My account" (Markdown turned into plain text, long texts cut to 4 KB).
- Action "Check the key and the recipients" and a widget button: every
  recipient tried as a dry run (`validate_only`), dead tokens named, nobody
  notified.
- A daily cap over a sliding 24 hours, and the triggers "Firebase daily cap
  reached" and "Firebase notification not sent" (filtered by reason, including
  a token no longer registered, and by origin).
- Dashboard widget: key state, notifications sent over 24 h against the cap,
  last one, last failure, check button.
- The connection status turns red, with the reason, when Google refuses the
  service account, the clock is off or the FCM API is disabled.
- Documentation in English, French, German and Spanish.

[Unreleased]: https://github.com/guim31/gladys-firebase-messaging/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/guim31/gladys-firebase-messaging/releases/tag/v1.0.0
