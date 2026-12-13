#!/bin/sh
set -eu
if [ "$1" = image ] && [ "$2" = inspect ]; then
  printf 'inspect %s\n' "$3" >> "$DOCKER_IMAGE_CAPTURE"
  if [ "${FIXTURE_MISSING_PREVIOUS_IMAGE:-false}" = true ]; then exit 1; fi
  [ "$3" = "$FIXTURE_PREVIOUS_IMAGE" ]
  exit
fi
if [ "$1" = image ] && [ "$2" = tag ]; then
  printf 'tag %s %s\n' "$3" "$4" >> "$DOCKER_IMAGE_CAPTURE"
  if [ "${FIXTURE_TAG_FAIL:-false}" = true ]; then exit 1; fi
  exit
fi
test "$1" = build
printf '%s\n' build >> "$DOCKER_IMAGE_CAPTURE"
printf '%s\n' "$@" > "$BUILD_CAPTURE.args"
while [ "$#" -gt 1 ]; do
  if [ "$1" = --iidfile ]; then iid_file=$2; shift; fi
  shift
done
test "$1" = -
cat > "$BUILD_CAPTURE"
if [ "${FIXTURE_DOCKER_FAIL:-false}" = true ]; then exit 1; fi
printf '%s\n' "$FIXTURE_IID" > "$iid_file"
