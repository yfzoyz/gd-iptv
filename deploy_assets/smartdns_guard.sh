#!/bin/sh
# 单实例自愈守护进程 (部署至 /status/smartdns/guard.sh)
# 每 60 秒巡检已启用服务与防火墙规则；每 24 小时自动更新 anti-AD 规则
PIDFILE=/tmp/smartdns_guard.pid
CFG=/status/iptv/config.json

if [ -f "$PIDFILE" ]; then
    OLD_PID=$(cat "$PIDFILE" 2>/dev/null)
    if [ -n "$OLD_PID" ] && [ -d "/proc/$OLD_PID" ]; then
        exit 0
    fi
fi
echo $$ > "$PIDFILE"

COUNTER=0
while true; do
    sleep 60

    # 读取 config.json 中开关状态 (未显式设为 false 时默认开启)
    SD_ON=1
    AD_ON=1
    if [ -f "$CFG" ]; then
        grep -q '"smartdns_enabled": *false' "$CFG" 2>/dev/null && SD_ON=0
        grep -q '"antiad_enabled": *false' "$CFG" 2>/dev/null && AD_ON=0
    fi

    if [ "$SD_ON" = "1" ]; then
        /bin/sh /status/smartdns/ctrl.sh apply "$SD_ON" "$AD_ON" >/dev/null 2>&1
    fi

    COUNTER=$((COUNTER + 60))
    if [ "$COUNTER" -ge 86400 ]; then
        COUNTER=0
        if [ "$SD_ON" = "1" ] && [ "$AD_ON" = "1" ]; then
            setsid /bin/sh /status/smartdns/update_adblock.sh >/dev/null 2>&1 &
        fi
    fi
done
