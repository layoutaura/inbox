plugins {
    id("com.android.library")
    kotlin("android")
    `maven-publish`
}

android {
    namespace = "com.layoutaura.inbox"
    compileSdk = 34

    defaultConfig {
        minSdk = 21
    }
    sourceSets {
        getByName("main") {
            java.srcDirs(".")
        }
    }
}

publishing {
    publications {
        register<MavenPublication>("release") {
            groupId = "com.github.layoutaura"
            artifactId = "inbox"
            version = "2.2.0"
            afterEvaluate {
                from(components["release"])
            }
        }
    }
}
