// Autoatendimento das comandas (o cliente bipa e paga), app separado do çom: tela do garçom da balança (bipa a comanda, lança as bebidas) num app próprio, separado do app da maquininha.
plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "br.tec.livefood.autocaixa"
    compileSdk = 35

    defaultConfig {
        applicationId = "br.tec.livefood.autocaixa"
        minSdk = 24
        targetSdk = 34
        versionCode = (System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull() ?: 1)
        versionName = "1.0.0"
    }

    // mesma chave de teste do app da maquininha: dá para atualizar sem desinstalar
    signingConfigs {
        create("teste") {
            storeFile = file("../app/teste.keystore")
            storePassword = "livefoodteste"
            keyAlias = "teste"
            keyPassword = "livefoodteste"
        }
    }
    buildTypes { debug { signingConfig = signingConfigs.getByName("teste") } }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin { jvmToolchain(17) }
