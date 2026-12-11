plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.plugin.compose")
    id("maven-publish")
    id("signing")
}

group = (findProperty("agimatorGroup") as String?) ?: "com.agimator"
version = (findProperty("agimatorVersion") as String?) ?: "0.1.0"

// The generated sample library: every file in `animations/` and `components/`, the built
// `dist/agimator.bundle.json` and its images, as typed Kotlin. Apps that only use their own
// files depend on `:library` (agimator-compose) alone and never carry these.
android {
    namespace = "com.brainblast.animator.library"
    compileSdk = 37

    defaultConfig {
        minSdk = 26
    }

    buildFeatures {
        compose = true
    }

    publishing {
        singleVariant("release") {
            withSourcesJar()
            withJavadocJar()
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

publishing {
    publications {
        register<MavenPublication>("release") {
            groupId = project.group.toString()
            artifactId = "agimator-compose-library"
            version = project.version.toString()

            afterEvaluate {
                from(components["release"])
            }

            pom {
                name.set("Agimator Compose Library")
                description.set("Agimator's generated sample library (components and animations) for Android Jetpack Compose. Optional: apps that only use their own .agim files need agimator-compose alone.")
                url.set("https://agimator.com")
                licenses {
                    license {
                        name.set("MIT License")
                        url.set("https://opensource.org/licenses/MIT")
                    }
                }
                developers {
                    developer {
                        id.set("archetapp")
                        name.set("Agimator Contributors")
                        url.set("https://github.com/Archetapp/Agimator")
                    }
                }
                scm {
                    connection.set("scm:git:git://github.com/Archetapp/Agimator.git")
                    developerConnection.set("scm:git:ssh://github.com:Archetapp/Agimator.git")
                    url.set("https://github.com/Archetapp/Agimator")
                }
            }
        }
    }
    repositories {
        maven {
            name = "MavenCentral"
            url = uri(
                (findProperty("mavenCentralUrl") as String?)
                    ?: "https://ossrh-staging-api.central.sonatype.com/service/local/staging/deploy/maven2/",
            )
            credentials {
                username = (findProperty("mavenCentralUsername") as String?) ?: System.getenv("MAVEN_CENTRAL_USERNAME")
                password = (findProperty("mavenCentralPassword") as String?) ?: System.getenv("MAVEN_CENTRAL_PASSWORD")
            }
        }
    }
}

signing {
    val signingKey = (findProperty("signingInMemoryKey") as String?) ?: System.getenv("MAVEN_SIGNING_KEY")
    val signingPassword = (findProperty("signingInMemoryKeyPassword") as String?) ?: System.getenv("MAVEN_SIGNING_PASSWORD")
    if (!signingKey.isNullOrBlank() && !signingPassword.isNullOrBlank()) {
        useInMemoryPgpKeys(signingKey, signingPassword)
        sign(publishing.publications)
    }
}

tasks.withType<Test>().configureEach {
    systemProperty("bba.root", rootDir.resolve("..").canonicalPath)
    inputs.dir(rootDir.resolve("../animations"))
        .withPropertyName("animatorAnimations")
        .withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.dir(rootDir.resolve("../components"))
        .withPropertyName("animatorComponents")
        .withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.file(rootDir.resolve("../dist/agimator.bundle.json"))
        .withPropertyName("animatorBundle")
        .withPathSensitivity(PathSensitivity.RELATIVE)
}

dependencies {
    // `api`: the generated wrappers expose runtime types (Document, AnimatorPlayer, …) in their signatures.
    api(project(":library"))
    val composeBom = platform("androidx.compose:compose-bom:2026.06.00")
    implementation(composeBom)
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.ui:ui")
    testImplementation("junit:junit:4.13.2")
}
