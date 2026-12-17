# ADR 0002 — SDK-based TypeScript implementation and Expo Router

Date: 16 October 2026. Status: **accepted and implemented**; physical outcome validations are tracked in [current status](../status.md).

The maintained implementation uses Expo Router, Location, TaskManager and SQLite. ADR 0003 removed the extra Notifications/control-action approach. Owned runtime logic is TypeScript; the custom Kotlin collector and Stop receiver are removed. Maintained native SDK binaries and build/signing configuration are not considered custom runtime modules.

Stop does not need to avoid JavaScript. The current requirements are screen-closed/locked collection and an explicit in-app Stop that persists locally and ends collection without a network dependency (ADR 0003). No claimed Expo-only failure justifies the reference collector.

Trade-offs to measure: JS background-task startup/delivery latency; conservative context/session recovery; SDK task restoration; no independent native 15-second heartbeat; registration state is not proof of service liveness. Counter/state tests do not replace Android/OEM field results.

The UI uses native Stack headers and file-based app routes, with domain/tasks/storage outside app/. Background tasks are defined before the Router entry, not in route effects. SQLite access is context-independent for headless handlers.

Local builds or the configured GitHub APK workflow are supported; third-party modules mean Expo Go is insufficient. No additional custom runtime native module or cloud build was introduced.
