package jp.a09848281.remotecamera

object AppConfig {
    // The APK reads the public Pages config. It never needs raw.githubusercontent.com.
    const val REMOTE_CONFIG_URL = "https://a09848281-prog.github.io/web3/config.json"
    // Public GAS deployment URL fallback. It is not an API secret.
    const val FALLBACK_GAS_URL = "https://script.google.com/macros/s/AKfycbzwUJQI5pDACEaJVYjoqtXnlqKwShkpElpcDvLrX08dr5NKF4JWZqx0cVTkeFyzQcbP_A/exec"
    const val POLL_SECONDS = 60L
    const val MIN_POLL_SECONDS = 60
    const val MAX_POLL_SECONDS = 300
    const val PREFS = "remote_camera_web3_prefs"
    const val GAS_URL_PREF = "gasUrl"
}