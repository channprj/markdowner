#!/bin/sh
# HeadVer2: {head}.{yearweek}.{patch}. patch restarts at 0 whenever yearweek changes.
# State is .headver2 in the current directory: edit head by hand, bump writes version.
# HEADVER2_NOW=<Unix seconds> replaces the clock.
set -eu

state=.headver2
number='(0|[1-9][0-9]*)'

die() {
  echo "headver2: $*" >&2
  exit 1
}

matches() {
  printf '%s\n' "$1" | grep -Eqx "$2"
}

check_config() {
  matches "$head" "$number" || die "head must be a whole number without leading zeros, got '$head'"
  # date silently uses UTC for a zone it does not know.
  zoneinfo_found=0
  for zoneinfo_root in "${TZDIR:-}" /usr/share/zoneinfo /ucrt64/share/zoneinfo /mingw64/share/zoneinfo; do
    [ -n "$zoneinfo_root" ] || continue
    if [ -f "$zoneinfo_root/$timezone" ]; then
      zoneinfo_found=1
      TZDIR=$zoneinfo_root
      export TZDIR
      break
    fi
  done
  [ "$zoneinfo_found" -eq 1 ] || die "no IANA time zone '$timezone' on this machine"
}

load() {
  [ -f "$state" ] || die "no $state in $PWD; run init, or cd to the project root"
  head='' timezone='' version=''
  while IFS='=' read -r key value || [ -n "$key" ]; do
    case $key in
      head) head=$value ;;
      timezone) timezone=$value ;;
      version) version=$value ;;
      *) die "$state: unexpected line '$key'" ;;
    esac
  done < "$state"
  check_config
  [ -z "$version" ] || matches "$version" "$number\.[0-9]{4}\.$number" ||
    die "$state: version must look like 1.2653.4, got '$version'"
}

# Sets next from head, timezone and version.
compute_next() {
  now=${HEADVER2_NOW:-$(date +%s)}
  matches "$now" "$number" || die "HEADVER2_NOW must be Unix seconds, got '$now'"
  # BSD date reads seconds with -r, GNU and BusyBox date with -d @.
  # Git for Windows ships a GNU date that can ignore TZ, so Asia/Seoul falls
  # back to a fixed UTC+9 offset when the zone database is not applied.
  if [ "$timezone" = "Asia/Seoul" ] && [ "$(TZ=$timezone date +%z 2>/dev/null)" != "+0900" ]; then
    week=$(date -u -d "@$((now + 32400))" +%g%V 2>/dev/null || date -u -r "$((now + 32400))" +%g%V)
  else
    week=$(TZ=$timezone date -r "$now" +%g%V 2>/dev/null || TZ=$timezone date -d "@$now" +%g%V)
  fi
  patch=0
  if [ -n "$version" ]; then
    last_week=${version#*.}
    last_week=${last_week%.*}
    [ "$week" -ge "$last_week" ] || die "the clock is in week $week, but $version is already issued"
    [ "$head" -ge "${version%%.*}" ] || die "head $head is lower than the issued $version"
    [ "$week" != "$last_week" ] || patch=$((${version##*.} + 1))
  fi
  next=$head.$week.$patch
}

print_state() {
  printf 'head=%s\ntimezone=%s\nversion=%s\n' "$head" "$timezone" "$1"
}

case "$#:${1:-}" in
  3:init)
    head=$2 timezone=$3
    check_config
    (set -C; print_state '' > "$state") 2>/dev/null || die "cannot create $PWD/$state; it may already exist"
    ;;
  1:current)
    load
    [ -n "$version" ] || die "no version issued yet; run bump"
    echo "$version"
    ;;
  1:next)
    load
    compute_next
    echo "$next"
    ;;
  1:bump)
    # Creating this file without overwriting is the lock; renaming it is the atomic write.
    (set -C; : > "$state.lock") 2>/dev/null ||
      die "cannot create $PWD/$state.lock; another bump is running, or one was killed and left it behind"
    trap 'rm -f "$state.lock"' EXIT
    trap 'exit 1' HUP INT TERM
    load
    compute_next
    print_state "$next" > "$state.lock"
    mv "$state.lock" "$state"
    trap - EXIT
    echo "$next"
    ;;
  *) die "usage: headver2.sh init HEAD TIMEZONE | current | next | bump" ;;
esac
