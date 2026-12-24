#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p runtime
if [[ ! -x runtime/jre/bin/java ]]; then
  "$JAVA_HOME/bin/jlink" --add-modules java.desktop,java.sql,java.naming,java.management,java.security.jgss,java.security.sasl,java.net.http,java.xml.crypto,jdk.crypto.ec,jdk.unsupported,jdk.charsets,jdk.localedata,jdk.zipfs --strip-debug --no-header-files --no-man-pages --compress=zip-6 --output runtime/jre
  cp "$JAVA_HOME"/{LICENSE,ASSEMBLY_EXCEPTION,ADDITIONAL_LICENSE_INFO} runtime/jre/
fi
