# Android Location Integrity Lab

Standalone Android diagnostic module for inspecting the device's own location and network state.

Included:
- GPS and network provider status
- Mock-location flag on received Location samples
- Latitude, longitude, provider, accuracy, timestamp and speed
- Heuristic warnings for unusually high calculated speed and rapid coordinate jumps
- Developer options and USB debugging status
- Active VPN transport, local interface IP addresses and system ProxySelector hints
- In-app synthetic self-test data that is never injected into Android's location system
- Shareable diagnostic report

Privacy and limitations:
- No INTERNET permission. The app does not query an external IP lookup service.
- No location is uploaded or sent to another app.
- No mock-location provider is created and no system location is changed.
- Android does not expose every VPN or proxy detail to ordinary applications. Results are diagnostic hints, not proof.
- A missing mock flag does not prove that a location is genuine. Speed and jump rules are heuristics and can produce false positives.
