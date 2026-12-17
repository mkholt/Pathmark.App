# ADR 0001 — Native Stop reference, not a native-first product commitment

Date: 16 October 2026. Status: **historical; superseded by ADR 0002 and ADR 0003**. See [current status](../status.md).

## Correction and verified Expo 58 capabilities

Expo can create notification action buttons. On Android, expo-notifications registerTaskAsync supports action taps while backgrounded/terminated via expo-task-manager. It loads JavaScript in the background; a closed React screen is not, by itself, a reason to write a native module.

The published expo-location 58.0.16 Android implementation of startLocationUpdatesAsync explicitly distinguishes background collection from a user-initiated foreground service. With foregroundService options, foreground permission and a foreground start, it skips the background-permission requirement. Therefore avoiding ACCESS_BACKGROUND_LOCATION also does not justify the entire custom collector.

The foregroundService public options expose notification title/body/color and killServiceOnDestroy, but not custom actions/category identifiers. Ordinary expo-notifications categories are not automatically applied to the foreground notification owned by expo-location.

## Why the current reference exists

The spike chose a synchronous native notification Stop: update durable state, stop collection without loading/calling JS, and avoid reviving a stopped session from late events. It also collected diagnostic sample/heartbeat counts without passing coordinates to JS. These are useful reference behaviours, not evidence that Expo cannot meet the product requirements.

The custom FusedLocation foreground service is broader than the minimum necessary. It should not have been presented as the required production approach, and Expo 58 should have been inspected before selecting it. Native code does not defeat OS force-stop, reboot or OEM restrictions.

## Alternatives to compare before production commitment

1. Expo Location + TaskManager, with Expo Notifications handling a Stop action in a background JS task. Verify Android 15/16 delivery/latency, durable stop, no UI dependency, failed/late callbacks and registration removal. A separate action notification may be needed because the Expo Location foreground notification has no public action hook.
2. Expo Location + a **small native Stop/notification extension**, if the stricter no-JS stop requirement is retained. Stop must unregister the location task/provider as well as stop its foreground notification/service; stopping only the notification service is not enough.
3. Retain the custom collector only for a documented, reproduced deficiency or clearly accepted reliability requirement. The current JVM/build results and absence of phone tests do not establish such a deficiency.

No Expo-only failure has been demonstrated. Keep the working native collector as an A/B reference; use the maintained Expo stack as the production default to evaluate, rather than growing custom native code by assumption. Real phone tests are still required for either approach.

## Verification sources

Inspected published npm source packages (not moving GitHub main): expo-location 58.0.16, src/Location.types.ts and android/src/main/java/expo/modules/location/LocationModule.kt; expo-notifications 58.1.4, src/registerTaskAsync.ts and src/Notifications.types.ts.

Official reference pages: https://docs.expo.dev/versions/v58.0.0/sdk/location/ ; https://docs.expo.dev/versions/v58.0.0/sdk/notifications/ ; https://docs.expo.dev/versions/v58.0.0/sdk/task-manager/ . Native platform constraints: https://developer.android.com/develop/background-work/services/fgs/service-types .

## Current decision

Superseded by ADRs 0002 and 0003. Independent native notification Stop is not a product requirement. This investigation explains the alternatives; it is not the active runtime implementation or a field acceptance result.
