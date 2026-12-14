#!/bin/sh
set -eu

# Use only a disposable checkout and a capturing Docker command.
project_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
tmp_dir=$(mktemp -d)
trap 'rm -rf "$tmp_dir"' EXIT
trap 'exit 1' HUP INT TERM
export LC_ALL=C GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
mkdir -p "$tmp_dir/repo/scripts" "$tmp_dir/repo/src" "$tmp_dir/repo/public/assets" "$tmp_dir/bin"
cd "$tmp_dir/repo"
git init -q --template=
git config user.name 'Build fixture'
git config user.email 'fixture@example.invalid'
cp "$project_dir/scripts/archive-build-context.sh" "$project_dir/scripts/build-hardened.sh" "$project_dir/scripts/deployment-common.sh" scripts/
cp "$project_dir/Dockerfile" "$project_dir/.dockerignore" .
printf '%s\n' '{}' > package.json
printf '%s\n' '// This is immutable: $Format:%H$' > src/server.js
printf '%s\n' '<p>Fixture</p>' > public/index.html
printf '%s\n' 'fixture image bytes' > public/assets/logo.png
cp "$project_dir/public/assets/liangyi-icon.svg" public/assets/liangyi-icon.svg
printf '%s\n' '.env*' 'ignored.js' > .gitignore
printf '%s\n' 'src/server.js export-subst' 'public/index.html export-ignore' > .gitattributes
git add .
git commit -qm initial
first=$(git rev-parse HEAD)
printf '%s\n' 'private fixture' > public/.env.local
printf '%s\n' 'untracked notes' > notes.txt
mkdir -p .git/info
printf '%s\n' 'src/server.js export-ignore' > .git/info/attributes

sh scripts/archive-build-context.sh "$first" > "$tmp_dir/context.tar"
tar -tf "$tmp_dir/context.tar" > "$tmp_dir/list"
sed '/\/$/d' "$tmp_dir/list" | sort > "$tmp_dir/files"
printf '%s\n' .dockerignore Dockerfile package.json public/assets/liangyi-icon.svg public/assets/logo.png public/index.html src/server.js > "$tmp_dir/expected"
cmp "$tmp_dir/expected" "$tmp_dir/files"
tar -xOf "$tmp_dir/context.tar" src/server.js > "$tmp_dir/source"
cmp src/server.js "$tmp_dir/source"
tar -xOf "$tmp_dir/context.tar" public/assets/liangyi-icon.svg > "$tmp_dir/icon.svg"
cmp public/assets/liangyi-icon.svg "$tmp_dir/icon.svg"
if sh scripts/archive-build-context.sh HEAD > /dev/null 2>&1; then exit 1; fi

export BUILD_CAPTURE="$tmp_dir/built.tar"
export DOCKER_IMAGE_CAPTURE="$tmp_dir/docker-image.log"
export PATH="$tmp_dir/bin:$PATH"
cp "$project_dir/test/helpers/capture-docker-build.sh" "$tmp_dir/bin/docker"
chmod 700 "$tmp_dir/bin/docker"
digest=sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
export FIXTURE_IID="$digest"
sh scripts/build-hardened.sh > /dev/null
cmp "$BUILD_CAPTURE" "$tmp_dir/context.tar"
tar -tf "$BUILD_CAPTURE" | grep -Fx public/assets/liangyi-icon.svg > /dev/null
tar -xOf "$BUILD_CAPTURE" public/assets/liangyi-icon.svg > "$tmp_dir/built-icon.svg"
cmp public/assets/liangyi-icon.svg "$tmp_dir/built-icon.svg"
grep -Fx "org.opencontainers.image.revision=$first" "$BUILD_CAPTURE.args" > /dev/null
grep -Fx "PANEL_BUILD_REVISION=$first" "$BUILD_CAPTURE.args" > /dev/null
grep -Fx -- '--network=none' "$BUILD_CAPTURE.args" > /dev/null
grep -Fx -- "PANEL_IMAGE=$digest" .env.image > /dev/null

previous_digest=sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
printf 'PANEL_IMAGE=%s\n' "$previous_digest" > .env.image
export FIXTURE_PREVIOUS_IMAGE=$previous_digest
rm -f "$DOCKER_IMAGE_CAPTURE"
sh scripts/build-hardened.sh > /dev/null
project_digest=$(printf '%s' "$(pwd -P)" | sha256sum)
project_owner=${project_digest%% *}
grep -Fx "tag $previous_digest cloudflare-panel-hardened:rollback-$project_owner" "$DOCKER_IMAGE_CAPTURE" > /dev/null
inspect_line=$(grep -n -Fx "inspect $previous_digest" "$DOCKER_IMAGE_CAPTURE" | cut -d: -f1)
tag_line=$(grep -n -Fx "tag $previous_digest cloudflare-panel-hardened:rollback-$project_owner" "$DOCKER_IMAGE_CAPTURE" | cut -d: -f1)
build_line=$(grep -n -Fx build "$DOCKER_IMAGE_CAPTURE" | cut -d: -f1)
test "$inspect_line" -lt "$tag_line"
test "$tag_line" -lt "$build_line"

previous_pin=sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
printf 'PANEL_IMAGE=%s\n' "$previous_pin" > .env.image
export FIXTURE_PREVIOUS_IMAGE=$previous_pin
export FIXTURE_MISSING_PREVIOUS_IMAGE=true
rm -f "$BUILD_CAPTURE" "$DOCKER_IMAGE_CAPTURE"
if sh scripts/build-hardened.sh > /dev/null 2>&1; then
  printf '%s\n' 'An unavailable pinned image must stop an upgrade build.' >&2; exit 1
fi
grep -Fx "PANEL_IMAGE=$previous_pin" .env.image > /dev/null
test ! -e "$BUILD_CAPTURE"

if PANEL_BUILD_ALLOW_MISSING_PREVIOUS_IMAGE=1 sh scripts/build-hardened.sh > /dev/null 2>&1; then
  printf '%s\n' 'An inherited recovery variable must not bypass the missing-image check.' >&2; exit 1
fi
test ! -e "$BUILD_CAPTURE"
sh scripts/build-hardened.sh --allow-missing-previous-image > /dev/null
grep -Fx "PANEL_IMAGE=$digest" .env.image > /dev/null
if grep -q '^tag ' "$DOCKER_IMAGE_CAPTURE"; then
  printf '%s\n' 'A missing pin recovery must not create a rollback tag.' >&2; exit 1
fi
export FIXTURE_MISSING_PREVIOUS_IMAGE=false

printf 'PANEL_IMAGE=%s\n\n\n' "$previous_pin" > .env.image
export FIXTURE_PREVIOUS_IMAGE=$previous_pin
rm -f "$DOCKER_IMAGE_CAPTURE"
prepared_pin=$(bash -c 'project_dir=$(pwd -P); PANEL_INSTALL_MODE=local; source scripts/deployment-common.sh; prepare_compose; printf "%s" "$PANEL_IMAGE"')
test "$prepared_pin" = "$previous_pin"
sh scripts/build-hardened.sh > /dev/null
grep -Fx "tag $previous_pin cloudflare-panel-hardened:rollback-$project_owner" "$DOCKER_IMAGE_CAPTURE" > /dev/null
grep -Fx "PANEL_IMAGE=$digest" .env.image > /dev/null

printf 'PANEL_IMAGE=%s\n' "$previous_pin" > .env.image
assert_refused() {
  rm -f "$BUILD_CAPTURE"
  if sh scripts/build-hardened.sh > /dev/null 2>&1; then
    printf '%s\n' "Unexpected build success: $1" >&2; exit 1
  fi
  grep -Fx "PANEL_IMAGE=$previous_pin" .env.image > /dev/null
}
printf '%s\n' 'PANEL_IMAGE=sha256:short' > .env.image
rm -f "$BUILD_CAPTURE"
if sh scripts/build-hardened.sh > /dev/null 2>&1; then
  printf '%s\n' 'A malformed image pin must be rejected.' >&2; exit 1
fi
test ! -e "$BUILD_CAPTURE"
printf 'PANEL_IMAGE=%s\n' "$previous_pin" > .env.image
export PANEL_INSTALL_OWNER=invalid-owner
if sh scripts/build-hardened.sh > /dev/null 2>&1; then
  printf '%s\n' 'A malformed install owner must be rejected.' >&2; exit 1
fi
test ! -e "$BUILD_CAPTURE"
unset PANEL_INSTALL_OWNER
export FIXTURE_TAG_FAIL=true
rm -f "$BUILD_CAPTURE"
if sh scripts/build-hardened.sh > /dev/null 2>&1; then
  printf '%s\n' 'A failed rollback tag must stop the build.' >&2; exit 1
fi
grep -Fx "PANEL_IMAGE=$previous_pin" .env.image > /dev/null
test ! -e "$BUILD_CAPTURE"
export FIXTURE_TAG_FAIL=false
printf '%s\n' 'new source' > src/new.js
assert_refused 'untracked source'
test ! -e "$BUILD_CAPTURE"
mv src/new.js src/ignored.js
assert_refused 'ignored source'
test ! -e "$BUILD_CAPTURE"
rm src/ignored.js
printf '%s\n' '// staged changes' >> src/server.js
git add src/server.js
assert_refused 'staged source'
test ! -e "$BUILD_CAPTURE"
git commit -qm changed
sh scripts/archive-build-context.sh "$first" > "$tmp_dir/earlier.tar"
cmp "$tmp_dir/context.tar" "$tmp_dir/earlier.tar"
FIXTURE_IID=sha256:short assert_refused 'incomplete Docker image ID'
test -f "$BUILD_CAPTURE"
FIXTURE_DOCKER_FAIL=true assert_refused 'failed Docker build'
test -f "$BUILD_CAPTURE"

mkdir -p public/local
symlink_blob=$(printf '%s\n' '../../src/server.js' | git hash-object -w --stdin)
git update-index --add --cacheinfo "120000,$symlink_blob,public/local/copy.js"
git commit -qm symlink
rm -f "$BUILD_CAPTURE"
if sh scripts/archive-build-context.sh "$(git rev-parse HEAD)" > /dev/null 2> "$tmp_dir/symlink-error"; then
  printf '%s\n' 'Unexpected archive success for committed symlink.' >&2; exit 1
fi
grep -F 'Unexpected file or mode' "$tmp_dir/symlink-error" > /dev/null || {
  cat "$tmp_dir/symlink-error" >&2
  exit 1
}
test ! -e "$BUILD_CAPTURE"
git update-index --force-remove public/local/copy.js
printf '%s\n' 'fixture only' > public/local/unexpected.txt
git add -A public/local
git commit -qm unexpected
assert_refused 'unexpected committed file type'
test ! -e "$BUILD_CAPTURE"
rm public/local/unexpected.txt
git add -A public/local
git commit -qm remove-unexpected

printf '%s\n' '<svg xmlns="http://www.w3.org/2000/svg"/>' > public/assets/unknown.svg
git add public/assets/unknown.svg
git commit -qm unknown-svg
if sh scripts/archive-build-context.sh "$(git rev-parse HEAD)" > /dev/null 2>&1; then
  printf '%s\n' 'Unexpected archive success for unknown SVG.' >&2; exit 1
fi
assert_refused 'unknown committed SVG'
test ! -e "$BUILD_CAPTURE"
rm public/assets/unknown.svg
git add -A public/assets/unknown.svg
git commit -qm remove-unknown-svg

git rm --cached -q public/assets/liangyi-icon.svg
git commit -qm untrack-official-svg
printf '%s\n' 'public/assets/liangyi-icon.svg' >> .git/info/exclude
test -f public/assets/liangyi-icon.svg
git check-ignore -q public/assets/liangyi-icon.svg
test -z "$(git status --porcelain=v1 --untracked-files=all -- Dockerfile .dockerignore package.json src public scripts/build-hardened.sh scripts/archive-build-context.sh)"
assert_refused 'ignored untracked official SVG'
test ! -e "$BUILD_CAPTURE"
printf '%s\n' 'PASS: commit archive, exact SVG source bytes, Docker context, allowlist, ignored local drift and failure-safe image pin.'
