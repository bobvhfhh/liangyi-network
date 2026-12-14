#!/bin/sh
set -eu

project_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$project_dir"
allow_missing_previous_image=false
if [ "$#" -eq 1 ] && [ "$1" = '--allow-missing-previous-image' ]; then
  allow_missing_previous_image=true
elif [ "$#" -ne 0 ]; then
  printf '%s\n' 'Usage: sh scripts/build-hardened.sh [--allow-missing-previous-image]' >&2
  exit 2
fi
export GIT_NO_REPLACE_OBJECTS=1
revision=$(git rev-parse --verify HEAD^{commit})
changes=$(git status --porcelain=v1 --untracked-files=all -- \
  Dockerfile .dockerignore package.json src public scripts/build-hardened.sh scripts/archive-build-context.sh)
# Git status omits ignored files, even when they look like new application code.
untracked_runtime=$(git ls-files --others -- \
  ':(glob)src/**/*.js' ':(glob)public/**/*.js' ':(glob)public/**/*.css' \
  ':(glob)public/**/*.html' ':(glob)public/assets/**/*.png' 'public/assets/liangyi-icon.svg')
if [ -n "$changes" ] || [ -n "$untracked_runtime" ]; then
  printf '%s\n' 'Uncommitted image inputs. Commit the intended changes or move local files before building.' >&2
  exit 1
fi

tmp_dir=$(mktemp -d)
env_file=''
trap 'rm -rf "$tmp_dir"; if [ -n "$env_file" ]; then rm -f "$env_file"; fi' EXIT
trap 'exit 1' HUP INT TERM
sh scripts/archive-build-context.sh "$revision" > "$tmp_dir/context.tar"

if [ -e .env.image ] || [ -L .env.image ]; then
  if [ ! -f .env.image ] || [ -L .env.image ]; then
    printf '%s\n' 'The existing image pin is invalid.' >&2; exit 1
  fi
  previous_pin=$(cat .env.image)
  case "$previous_pin" in
    PANEL_IMAGE=sha256:*) previous_digest=${previous_pin#PANEL_IMAGE=sha256:} ;;
    *) printf '%s\n' 'The existing image pin is invalid.' >&2; exit 1 ;;
  esac
  previous_image="sha256:$previous_digest"
  if [ "${#previous_digest}" -ne 64 ]; then
    printf '%s\n' 'The existing image pin is invalid.' >&2; exit 1
  fi
  case "$previous_digest" in *[!0123456789abcdef]*)
    printf '%s\n' 'The existing image pin is invalid.' >&2; exit 1 ;;
  esac

  rollback_owner=${PANEL_INSTALL_OWNER:-}
  if [ -z "$rollback_owner" ]; then
    owner_digest=$(printf '%s' "$(pwd -P)" | sha256sum)
    rollback_owner=${owner_digest%% *}
  fi
  case "$rollback_owner" in *[!0123456789abcdef]*|'')
    printf '%s\n' 'The install owner is invalid.' >&2; exit 1 ;;
  esac
  if [ "${#rollback_owner}" -ne 64 ]; then
    printf '%s\n' 'The install owner is invalid.' >&2; exit 1
  fi

  rollback_tag="cloudflare-panel-hardened:rollback-$rollback_owner"
  if ! docker image inspect "$previous_image" >/dev/null 2>&1; then
    if [ "$allow_missing_previous_image" != true ]; then
      printf '%s\n' 'The existing pinned image is unavailable; it cannot be preserved for rollback.' >&2
      exit 1
    fi
  else
    docker image tag "$previous_image" "$rollback_tag"
  fi
fi

docker build --network=none --iidfile "$tmp_dir/image.id" \
  --build-arg "PANEL_BUILD_REVISION=$revision" \
  --label "org.opencontainers.image.revision=$revision" \
  --tag cloudflare-panel-hardened:local - < "$tmp_dir/context.tar"
image_id=$(cat "$tmp_dir/image.id")
digest=${image_id#sha256:}
if [ "$image_id" = "$digest" ] || [ "${#digest}" -ne 64 ]; then
  printf '%s\n' 'Docker did not return a full SHA-256 image ID.' >&2; exit 1
fi
case "$digest" in *[!0123456789abcdef]*) printf '%s\n' 'Invalid SHA-256 image ID.' >&2; exit 1 ;; esac
env_file=$(mktemp "$project_dir/.env.image.XXXXXX")
printf 'PANEL_IMAGE=%s\n' "$image_id" > "$env_file"
mv "$env_file" "$project_dir/.env.image"
printf 'Built %s\nStart: docker compose --env-file .env.image up -d --wait\n' "$image_id"
