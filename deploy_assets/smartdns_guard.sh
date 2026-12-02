#!/bin/sh
# 单实例自愈守护进程 (部署至 /status/smartdns/guard.sh)
# 巡检已启用服务与防火墙规则；若 anti-AD 规则尚未加载 (如开机 PPPoE 尚未拨通)，每 20 秒快速重试直至成功，随后每 60 秒巡检 + 每 24 小时自动更新
PIDFILE=/tmp/smartdns_guard.pid
CFG=/status/iptv/config.json
AD_FILE=/var/tmp/smartdns/anti-ad.conf

if [ -f "$PIDFILE" ]; then
    OLD_PID=$(cat "$PIDFILE" 2>/dev/null)
    if [ -n "$OLD_PID" ] && [ -d "/proc/$OLD_PID" ]; then
        exit 0
    fi
fi
echo $$ > "$PIDFILE"

COUNTER=0
while true; do
    SD_ON=1
    AD_ON=1
    if [ -f "$CFG" ]; then
        grep -q '"smartdns_enabled": *false' "$CFG" 2>/dev/null && SD_ON=0
        grep -q '"antiad_enabled": *false' "$CFG" 2>/dev/null && AD_ON=0
    fi

    # 若开启了 anti-AD 但尚无规则 (开机 PPPoE 拨号延迟场景)，等待 20s 后快速重试；否则正常 60s 巡检
    if [ "$SD_ON" = "1" ] && [ "$AD_ON" = "1" ] && ! grep -q "^address " "$AD_FILE" 2>/dev/null; then
        sleep 20
        COUNTER=$((COUNTER + 20))
    else
        sleep 60
        COUNTER=$((COUNTER + 60))
    fi

    # 重新读取最新配置后执行巡检
    SD_ON=1
    AD_ON=1
    if [ -f "$CFG" ]; then
        grep -q '"smartdns_enabled": *false' "$CFG" 2>/dev/null && SD_ON=0
        grep -q '"antiad_enabled": *false' "$CFG" 2>/dev/null && AD_ON=0
    fi

    if [ "$SD_ON" = "1" ]; then
        /bin/sh /status/smartdns/ctrl.sh apply "$SD_ON" "$AD_ON" >/dev/null 2>&1
    fi

    if [ "$COUNTER" -ge 86400 ]; then
        COUNTER=0
        if [ "$SD_ON" = "1" ] && [ "$AD_ON" = "1" ]; then
            setsid /bin/sh /status/smartdns/update_adblock.sh >/dev/null 2>&1 &
        fi
    fi
done
