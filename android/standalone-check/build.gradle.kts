plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.plugin.compose")
}

// Compiles `agimator codegen-file --lang kotlin` output (fixtures/standalone/kotlin, written by
// `npm run bba -- codegen`) against the runtime alone. It must never depend on :samples: a generated
// file that needs the sample library or a repo path then fails this build. Not published.
android {
    namespace = "agimator.generated"
    compileSdk = 37

    defaultConfig {
        minSdk = 26
    }

    buildFeatures {
        compose = true
    }

    sourceSets {
        getByName("main") {
            kotlin.directories.add(rootDir.resolve("../fixtures/standalone/kotlin").path)
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

tasks.withType<Test>().configureEach {
    systemProperty("bba.root", rootDir.resolve("..").canonicalPath)
}

dependencies {
    implementation(project(":library"))
    val composeBom = platform("androidx.compose:compose-bom:2026.06.00")
    implementation(composeBom)
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.ui:ui")
    testImplementation("junit:junit:4.13.2")
}
