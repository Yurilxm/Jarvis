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
        versionCode = 18
        versionName = "1.10.6"
        // O endereço do seu computador no Tailscale, para o aplicativo já abrir sem cabo.
        // Vem de "jarvis celular instalar"; não fica no repositório.
        resValue("string", "rede", (project.findProperty("jarvisRede") as String? ?: "").takeIf { Regex("[a-z0-9.-]*").matches(it) } ?: "")
    }

    // A TV sem o computador usa as mesmas regras de voz e de tela, copiadas do código do computador
    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("regras-tv").get().asFile)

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

val regrasDaTv = tasks.register<Sync>("regrasDaTv") {
    from("../../src") { include("tv/*.js", "voice/intentMatcher.js", "voice/intents.js", "voice/self-correct.js", "voice/vosk/wakewords.js"); exclude("tv/discover.js") }
    into(layout.buildDirectory.dir("regras-tv/tv-celular/src"))
}
tasks.named("preBuild") { dependsOn(regrasDaTv) }
