package jp.a09848281.remotecamera

object AppConfig {
    // Read the same public config.json as the PWA. The raw branch URL is a fallback
    // for the case where GitHub Pages is temporarily unavailable.
    val REMOTE_CONFIG_URLS = listOf(
        "https://a09848281-prog.github.io/web3/config.json",
        "https://raw.githubusercontent.com/a09848281-prog/web3/feature/v3.0-ably-qr-p2p/config.json"
    )
    const val POLL_SECONDS = 10L
    const val MIN_POLL_SECONDS = 1
    const val MAX_POLL_SECONDS = 50
    const val PREFS = "remote_camera_web3_prefs"
    const val GAS_URL_PREF = "gasUrl"
}