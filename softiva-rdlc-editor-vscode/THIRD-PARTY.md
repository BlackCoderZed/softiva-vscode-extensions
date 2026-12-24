# Runtime components

- Amazon Corretto OpenJDK 21, GPLv2 with Classpath Exception. License files and module notices are under runtime/jre. Sources are available from https://github.com/corretto/corretto-21.
- Kotlin standard library and JetBrains annotations, Apache License 2.0. See https://github.com/JetBrains/kotlin and https://github.com/JetBrains/java-annotations.
- The Linux renderer builds against https://github.com/NicFT/RdlCore at revision 6782cfec5d4f56208aa45870c91dc45faa9674d1. Its .NET dependencies are listed in runtime/renderer/Rdlc.Render.deps.json.
- JDBC drivers are packaged separately. See the notices in the jars and the corresponding upstream sources at https://github.com/xerial/sqlite-jdbc, https://github.com/microsoft/mssql-jdbc, https://github.com/pgjdbc/pgjdbc and https://github.com/mariadb-corporation/mariadb-connector-j.
