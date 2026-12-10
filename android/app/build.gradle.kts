plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}
android {
    namespace = "jp.a09848281.remotecamera"
    compileSdk = 35
    defaultConfig {
        applicationId = "jp.a09848281.remotecamera.web3"
        minSdk = 26
        targetSdk = 35
        versionCode = 518
        versionName = "3.11.0"
    }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    packaging { resources.excludes += setOf("META-INF/DEPENDENCIES","META-INF/LICENSE","META-INF/LICENSE.txt","META-INF/NOTICE","META-INF/NOTICE.txt") }
}
dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("io.github.webrtc-sdk:android:150.7871.04")
    implementation("io.ably.pubsub:device:2.2.0")
    implementation("com.google.zxing:core:3.5.3")
}
