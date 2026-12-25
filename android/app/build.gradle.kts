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
        versionCode = 10
        versionName = "1.8.0"
        // O endereço do seu computador no Tailscale, para o aplicativo já abrir sem cabo.
        // Vem de "jarvis celular instalar"; não fica no repositório.
        resValue("string", "rede", (project.findProperty("jarvisRede") as String? ?: "").takeIf { Regex("[a-z0-9.-]*").matches(it) } ?: "")
    }

    buildFeatures { resValues = true }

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
