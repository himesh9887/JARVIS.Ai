# JARVIS Device Control

- **Mobile**: Battery (`navigator.getBattery()` / `BatteryManager`), Network (`navigator.onLine`), Storage (`navigator.storage.estimate()` / `StatFs`), Wi-Fi & Bluetooth Settings shortcuts, Timer (`AlarmClock.ACTION_SET_TIMER`), Dialer (`tel:`), SMS (`sms:`).
- **Desktop (Independent)**: Windows Desktop Agent (`ai-assistant/desktop-agent/server.mjs` on `127.0.0.1:4717`) handles laptop volume, brightness, apps, and local window focus independently.
