plugins {
    id("com.android.application")
}

android {
    namespace = "jp.a09848281.locationintegritylab"
    compileSdk = 35

    defaultConfig {
        applicationId = "jp.a09848281.locationintegritylab"
        minSdk = 23
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
