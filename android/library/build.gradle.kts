import javax.inject.Inject

plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.plugin.compose")
    id("maven-publish")
    id("signing")
}

group = (findProperty("agimatorGroup") as String?) ?: "com.agimator"
version = (findProperty("agimatorVersion") as String?) ?: "0.1.0"

android {
    namespace = "com.brainblast.animator"
    compileSdk = 37

    defaultConfig {
        minSdk = 26
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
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

    testOptions {
        unitTests.isIncludeAndroidResources = true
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
            artifactId = "agimator-compose"
            version = project.version.toString()

            afterEvaluate {
                from(components["release"])
            }

            pom {
                name.set("Agimator Compose")
                description.set("Agent-first declarative 2D, 2.5D & 3D animation and interactive component runtime (.agim) for Android Jetpack Compose.")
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
    inputs.dir(rootDir.resolve("../fixtures"))
        .withPropertyName("animatorFixtures")
        .withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.dir(rootDir.resolve("../animations"))
        .withPropertyName("animatorAnimations")
        .withPathSensitivity(PathSensitivity.RELATIVE)
}

/** Copies the shared fixtures, animations and theme into assets/bba/ for the Scene3D golden instrumentation test. */
abstract class SyncBbaGoldenAssets @Inject constructor(private val fs: FileSystemOperations) : DefaultTask() {
    @get:InputFiles abstract val fixtures: ConfigurableFileCollection
    @get:InputFiles abstract val visualDocs: ConfigurableFileCollection
    @get:InputFiles abstract val animations: ConfigurableFileCollection
    @get:InputFiles abstract val perfInput: ConfigurableFileCollection
    @get:InputFiles abstract val theme: ConfigurableFileCollection
    @get:OutputDirectory abstract val outputDir: DirectoryProperty

    @TaskAction
    fun sync() {
        fs.sync {
            from(fixtures) { into("bba/fixtures/scene3d") }
            from(visualDocs) { into("bba/fixtures/visual/docs") }
            from(animations) { into("bba/animations") }
            from(perfInput) { into("bba/perf") }
            from(theme) { into("bba/theme") }
            into(outputDir)
        }
    }
}

val syncGoldenAssets = tasks.register<SyncBbaGoldenAssets>("syncBbaGoldenAssets") {
    fixtures.from(rootDir.resolve("../fixtures/scene3d"))
    // The toneLab golden scenes (fixtures/scene3d/goldens/scenes.json) live with the other visual fixtures.
    visualDocs.from(rootDir.resolve("../fixtures/visual/docs"))
    animations.from(rootDir.resolve("../animations"))
    perfInput.from(providers.gradleProperty("bbaPerfInput"))
    theme.from(rootDir.resolve("../theme"))
}

androidComponents {
    onVariants { variant ->
        variant.androidTest?.sources?.assets?.addGeneratedSourceDirectory(syncGoldenAssets, SyncBbaGoldenAssets::outputDir)
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2026.06.00")
    implementation(composeBom)
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.ui:ui")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
    // Visual parity tests (fixtures/visual): Compose rendered on the JVM with Robolectric native graphics.
    testImplementation(composeBom)
    testImplementation("org.robolectric:robolectric:4.18.1")
    testImplementation("androidx.compose.ui:ui-test-junit4")
    testImplementation("androidx.test:core:1.7.0")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}
