package dev.rdlc.visual

import java.nio.file.Path

internal fun pluginRoot(): Path? = Path.of(System.getProperty("rdlc.root"))
