plugins {
    id("com.android.application")
}

android {
    namespace = "com.jarvis.celular"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.jarvis.celular"
        minSdk = 26
        targetSdk = 34
        versionCode = 3
        versionName = "1.1.1"
    }

    buildTypes {
        release {
            // Uso pessoal, instalado pelo cabo: assina com a chave de desenvolvimento
            // deste computador. Continua sem depuração, ao contrário do APK de debug.
            signingConfig = signingConfigs.getByName("debug")
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
