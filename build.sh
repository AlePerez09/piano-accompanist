#!/usr/bin/env bash
# Builds two versions of the app:
#   service/target/accompanist.jar   runs on your computer, with a Java service
#   online/site/                     runs entirely in the browser, for phones and the web
set -euo pipefail
cd "$(dirname "$0")"

mkdir -p service/src/main/resources/pieces
cargo test --quiet --manifest-path engine/Cargo.toml &
engine_tests=$!
cargo run --quiet --release --manifest-path engine/Cargo.toml -- \
  export service/src/main/resources/pieces/ode-to-joy.mid
cargo build --release --target wasm32-unknown-unknown --manifest-path engine-web/Cargo.toml \
  --target-dir engine-web/target
cp engine-web/target/wasm32-unknown-unknown/release/engine_web.wasm \
  service/src/main/resources/static/engine.wasm
mvn --quiet --file online/coach/pom.xml process-classes &
coach=$!
wait "$engine_tests"
mvn --quiet --file service/pom.xml package
wait "$coach"

rm -rf online/site
cp -r service/src/main/resources/static online/site
cp service/src/main/resources/pieces/ode-to-joy.mid online/coach/target/js/coach.js online/*.js online/report.html online/site/
echo "Built service/target/accompanist.jar and online/site"
