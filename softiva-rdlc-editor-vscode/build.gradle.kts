plugins { kotlin("jvm") version "2.4.0" }
repositories { mavenCentral() }
val shared = file("../softiva-rdlc-designer-rider")
kotlin {
    jvmToolchain(21)
    sourceSets.main {
        kotlin.srcDirs("src",shared.resolve("src/main/kotlin"))
        kotlin.exclude("**/RdlcFileEditor*.kt")
    }
}
tasks.jar {
    from(shared.resolve("src/main/resources")) { include("rdlc-2016-catalog.txt") }
    archiveFileName = "designer.jar"
}
tasks.register<Sync>("host") {
    into("runtime/lib")
    from(tasks.jar, configurations.runtimeClasspath)
}
