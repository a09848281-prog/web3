# Android Location Integrity Lab v1.1.0

Android-only diagnostic app with an app-local location preview simulator.

## Included
- GPS and network provider status
- Mock-location flag on received Location samples
- Latitude, longitude, provider, accuracy, timestamp and speed display
- Heuristic warnings for unusually high calculated speed and rapid coordinate jumps
- Developer options and USB debugging status
- Active VPN transport, local interface IP addresses and system ProxySelector hints
- App-local coordinate simulator with editable latitude/longitude, city presets (Tokyo, Osaka, Sapporo, Fukuoka, Nagoya, Naha), speed, bearing and display accuracy
- Start/stop controls and live coordinate preview
- Synthetic self-test data and shareable diagnostic report

## Simulator boundary
The simulator runs only inside this app's UI. It does not register an Android mock-location provider, change system location, inject locations into other apps, or communicate simulated coordinates to other apps.

## Privacy and limitations
- No INTERNET permission. The app does not query an external IP lookup service.
- Location data stays on the device and is not uploaded.
- Android may not expose every VPN or proxy detail to ordinary apps; those fields are diagnostic hints.
- A missing mock flag does not prove a location is genuine. Speed and jump rules are heuristics and can produce false positives.

## Build
GitHub Actions builds the debug APK using JDK 17 and Android Gradle Plugin 8.7.3.
