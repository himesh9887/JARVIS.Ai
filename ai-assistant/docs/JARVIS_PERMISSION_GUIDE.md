# JARVIS Permission Guide

The Permission Center (`JarvisMobileOperatorPanel.tsx`) checks real OS/browser state for Microphone, Camera, Location, Contacts, Notifications, Photos & Media, Bluetooth, Calendar, Nearby Devices, and Files.

Statuses: `GRANTED`, `DENIED`, `NOT_REQUESTED`, `RESTRICTED`, `UNAVAILABLE`.

- Permissions are requested only when the user taps **Request** or invokes a feature.
- `visibilitychange` and `MainActivity.onResume()` automatically re-check permissions to detect revocations.
- Never reports a permission as granted without verifying the OS/browser API result.
