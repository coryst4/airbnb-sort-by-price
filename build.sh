#!/bin/sh
# Збирає airbnb-price-sort.xpi із src/. Запуск: sh build.sh
set -e
cd "$(dirname "$0")"
rm -f airbnb-price-sort.xpi
cd src
# -X не пише розширені атрибути macOS; манифест має лежати в корені архіву.
zip -qr -X ../airbnb-price-sort.xpi . -x '.DS_Store' -x '__MACOSX/*' -x '*/.DS_Store'
cd ..
echo "OK: $(ls -lh airbnb-price-sort.xpi | awk '{print $5}')  airbnb-price-sort.xpi"
