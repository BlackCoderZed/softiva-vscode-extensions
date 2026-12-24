#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
shared="../softiva-rdlc-designer-rider"
gradle host
bash jre.sh
python3 "$shared"/tools/jdbc.py
if [[ ! -f "$shared"/build/renderer/Rdlc.Render.dll ]] || find "$shared"/renderer -maxdepth 1 -type f -newer "$shared"/build/renderer/Rdlc.Render.dll | grep -q .; then
  bash "$shared"/tools/build-renderer.sh
fi
mkdir -p runtime/{renderer,drivers}
cp -a "$shared"/build/renderer/. runtime/renderer/
while read -r digest url; do
  cp "$shared/build/drivers/${url##*/}" runtime/drivers/
done < "$shared"/tools/drivers.sha256
node --test test/*.test.js
vsce package --no-dependencies --allow-missing-repository --target linux-x64
