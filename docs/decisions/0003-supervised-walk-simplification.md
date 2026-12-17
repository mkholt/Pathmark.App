# ADR 0003 — Explicit volunteer-operated walks

Date: 16 October 2026. Status: applied.

Collection must work while the app screen is closed. Notification-based Stop, automatic boot tracking, and a language selector are not requirements.

- Keep Expo Location foreground-service collection and a module-scope TaskManager callback, independent of React navigation and app foreground state. Start still happens explicitly in the visible app. Stop is a prominent in-app action and unregisters collection locally without network access.
- Remove Expo Notifications, the second control notification, categories, response listeners/headless action tasks and notification-permission gating. Expo Location still owns the required foreground-service notification; it instructs the volunteer to open the app to stop. No claim that Android always shows a drawer notification when notification permission is denied.
- Remove persisted JS runtime identity and runtime-change cancellation, boot/restart orchestration and the language field. Reopening does not cancel an active registered walk. Reconciliation only marks a vanished task interrupted, stops an orphan registration, or finishes an incomplete Stop. SDK registration is not proof of service liveness; phone/force-stop/reboot behavior still needs testing. No automatic Start is performed by our code.
- Keep local durable state, one active walk, late-callback rejection after Stop, explicit provider-stop failure and quality counters. These protect data without treating the app as unattended automation.
- English only in the app. Later introduce an i18n library using device/app preferred locales and English fallback; do not add a selector by default.

Preserve compatibility for supported diagnostic schemas. These decisions do not establish locked-screen reliability or supervised-device and PMTiles acceptance.
