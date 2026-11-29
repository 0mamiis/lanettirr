#!/usr/bin/env bash
set -euo pipefail

CS_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$CS_DIR"

JAVA_EXE=""
if [ -n "${JAVA_HOME:-}" ] && [ -x "$JAVA_HOME/bin/java" ]; then
  JAVA_EXE="$JAVA_HOME/bin/java"
elif command -v java >/dev/null 2>&1; then
  JAVA_EXE="$(command -v java)"
elif [ -n "${PREFIX:-}" ] && [ -x "$PREFIX/lib/jvm/java-21-openjdk/bin/java" ]; then
  JAVA_EXE="$PREFIX/lib/jvm/java-21-openjdk/bin/java"
  export JAVA_HOME="$PREFIX/lib/jvm/java-21-openjdk"
elif [ -n "${PREFIX:-}" ] && [ -x "$PREFIX/lib/jvm/java-17-openjdk/bin/java" ]; then
  JAVA_EXE="$PREFIX/lib/jvm/java-17-openjdk/bin/java"
  export JAVA_HOME="$PREFIX/lib/jvm/java-17-openjdk"
fi

if [ -z "$JAVA_EXE" ]; then
  echo "[cs-host] ERROR: Java not found. Install openjdk-21 (pkg install openjdk-21)." >> "$CS_DIR/host.log"
  echo "[cs-host] ERROR: Java not found." >&2
  exit 1
fi

export BB_DEX2JAR="$CS_DIR/tools/dex-tools-v2.4"
CP="$CS_DIR/out:$CS_DIR/lib/builtins:$CS_DIR/lib/okhttp-jvm.jar:$CS_DIR/lib/kotlin-reflect.jar:$CS_DIR/lib/cryptography-provider-jdk-jvm.jar:$CS_DIR/lib/cryptography-provider-optimal-jvm.jar:$CS_DIR/lib/cryptography-core-jvm.jar:$CS_DIR/lib/cryptography-provider-base-jvm.jar:$CS_DIR/lib/cryptography-random-jvm.jar:$CS_DIR/lib/cryptography-serialization-asn1-jvm.jar:$CS_DIR/lib/cryptography-serialization-asn1-modules-jvm.jar:$CS_DIR/lib/cryptography-serialization-pem-jvm.jar:$CS_DIR/lib/cryptography-bigint-jvm.jar:$CS_DIR/lib/cs-app.jar:$CS_DIR/lib/android.jar"

if [ "${IS_TERMUX:-}" = "1" ] || ([ -n "${PREFIX:-}" ] && printf '%s' "$PREFIX" | grep -q "com.termux"); then
  IS_TERMUX=1
else
  IS_TERMUX=0
fi

if [ "${IS_LOW_MEM:-}" = "1" ] || [ "${IS_LOW_MEM:-}" = "0" ]; then
  :
else
  IS_LOW_MEM=0
  EFF_MEM_BYTES=""
  if [ -r /sys/fs/cgroup/memory.max ]; then
    CG_V2="$(cat /sys/fs/cgroup/memory.max 2>/dev/null || true)"
    if [[ "$CG_V2" =~ ^[0-9]+$ ]] && [ "${#CG_V2}" -le 16 ] && [ "$CG_V2" -gt 0 ] && [ "$CG_V2" -lt 1125899906842624 ]; then
      EFF_MEM_BYTES="$CG_V2"
    fi
  fi
  if [ -r /sys/fs/cgroup/memory/memory.limit_in_bytes ]; then
    CG_V1="$(cat /sys/fs/cgroup/memory/memory.limit_in_bytes 2>/dev/null || true)"
    if [[ "$CG_V1" =~ ^[0-9]+$ ]] && [ "${#CG_V1}" -le 16 ] && [ "$CG_V1" -gt 0 ] && [ "$CG_V1" -lt 1125899906842624 ]; then
      if [ -z "$EFF_MEM_BYTES" ] || [ "$CG_V1" -lt "$EFF_MEM_BYTES" ]; then
        EFF_MEM_BYTES="$CG_V1"
      fi
    fi
  fi
  if [ -r /proc/meminfo ]; then
    MEM_KB="$(awk '/^MemTotal:/ {print $2; exit}' /proc/meminfo 2>/dev/null || true)"
    if [[ "$MEM_KB" =~ ^[0-9]+$ ]] && [ "${#MEM_KB}" -le 12 ] && [ "$MEM_KB" -gt 0 ]; then
      HOST_BYTES=$((MEM_KB * 1024))
      if [ -z "$EFF_MEM_BYTES" ] || [ "$HOST_BYTES" -lt "$EFF_MEM_BYTES" ]; then
        EFF_MEM_BYTES="$HOST_BYTES"
      fi
    fi
  fi
  if [ -n "$EFF_MEM_BYTES" ] && [ "$EFF_MEM_BYTES" -le 4831838208 ]; then
    IS_LOW_MEM=1
  fi
fi

if [ "$IS_TERMUX" = "1" ] || [ "$IS_LOW_MEM" = "1" ]; then
  export MALLOC_ARENA_MAX="${MALLOC_ARENA_MAX:-2}"
fi

if [ -f "$CS_DIR/host.log" ] && [ "$(wc -c < "$CS_DIR/host.log" 2>/dev/null || echo 0)" -gt 2097152 ]; then
  mv -f "$CS_DIR/host.log" "$CS_DIR/host.log.old" 2>/dev/null || : > "$CS_DIR/host.log"
fi

if [ "$IS_TERMUX" = "1" ]; then
  exec "$JAVA_EXE" -Xms32m -Xmx"${CS_HOST_XMX:-192m}" -XX:+UseSerialGC -XX:MaxHeapFreeRatio=20 -XX:MinHeapFreeRatio=10 -XX:MaxMetaspaceSize=224m -XX:MaxMetaspaceFreeRatio=30 -XX:MinMetaspaceFreeRatio=10 -XX:ReservedCodeCacheSize=48m -XX:CompressedClassSpaceSize=48m -cp "$CP" Host >> "$CS_DIR/host.log" 2>&1
elif [ "$IS_LOW_MEM" = "1" ]; then
  exec "$JAVA_EXE" -Xms32m -Xmx"${CS_HOST_XMX:-224m}" -XX:+UseSerialGC -XX:MaxHeapFreeRatio=20 -XX:MinHeapFreeRatio=10 -XX:MaxMetaspaceSize=224m -XX:MaxMetaspaceFreeRatio=30 -XX:MinMetaspaceFreeRatio=10 -XX:ReservedCodeCacheSize=48m -XX:CompressedClassSpaceSize=48m -cp "$CP" Host >> "$CS_DIR/host.log" 2>&1
else
  exec "$JAVA_EXE" -Xms48m -Xmx"${CS_HOST_XMX:-384m}" -XX:+UseG1GC -XX:MaxHeapFreeRatio=25 -XX:MinHeapFreeRatio=10 -XX:MaxMetaspaceSize=256m -XX:MaxMetaspaceFreeRatio=30 -XX:MinMetaspaceFreeRatio=10 -XX:CompressedClassSpaceSize=48m -cp "$CP" Host >> "$CS_DIR/host.log" 2>&1
fi

