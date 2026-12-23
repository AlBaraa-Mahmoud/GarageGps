#!/bin/sh
# Bump the asset version so browsers and the CDN fetch fresh files after a deploy.
# Usage: scripts/bump-version.sh 8
set -e
V="$1"
[ -n "$V" ] || { echo "usage: $0 <version>"; exit 1; }
sed -i -E "s#(app\.(js|css))\?v=[0-9]+#\1?v=$V#g" index.html
sed -i -E "s#\.js\?v=[0-9]+'#.js?v=$V'#g" assets/js/app.js assets/js/route.js
sed -i -E "s#garagegps-v[0-9]+#garagegps-v$V#" sw.js
