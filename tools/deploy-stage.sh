#!/bin/sh
set -eu
stage_dir="$(mktemp -d)"
trap 'rm -rf "$stage_dir"' EXIT
cp wrangler.stage.toml "$stage_dir/wrangler.toml"
cp -R public "$stage_dir/"
[ ! -d functions ] || cp -R functions "$stage_dir/"
cd "$stage_dir"
npx --yes wrangler@4.173.1 pages deploy public --project-name zerek-staging --branch main --commit-hash "${RELEASE_COMMIT:-$GITHUB_SHA}"
