#!/bin/sh
# 宿主原生开机守护入口 (部署至 /owdptsplugin/bin/owdpts/start.sh)

# 1. 宿主机挂载前端三开关界面补丁 (应用 -> 插件 -> 插件开关)
PATCH=/status/index_patched.html
TARGET=/kmodule/home/httpd/public/jquery/static/index.html
if [ -f "$PATCH" ] && [ -f "$TARGET" ]; then
    if ! grep -q "$PATCH" /proc/mounts 2>/dev/null; then
        mount --bind "$PATCH" "$TARGET"
        echo "[$(date)] UI patch bind-mounted" > /tmp/ui_patch.log
    fi
fi

# 2. 宿主机常驻 gd-iptv-panel (:4022 IPTV服务 + 三开关控制 API)
IPTV_DIR=/status/iptv
PIDFILE=/tmp/iptv.pid
if [ -x "$IPTV_DIR/gd-iptv-panel" ] && [ -f "$IPTV_DIR/config.json" ]; then
    if [ ! -f "$PIDFILE" ] || [ ! -d "/proc/$(cat "$PIDFILE" 2>/dev/null)" ]; then
        cd "$IPTV_DIR"
        setsid ./gd-iptv-panel -c config.json >/dev/null 2>&1 &
        echo $! > "$PIDFILE"
        echo "[$(date)] IPTV panel started on host with PID $!" > /tmp/iptv.log
    fi
fi

# 3. 按持久化配置启动 SmartDNS 与 anti-AD 及其单实例巡检守护 (未显式设为 false 时默认开启)
SD_CTRL=/status/smartdns/ctrl.sh
SD_GUARD=/status/smartdns/guard.sh
CFG=/status/iptv/config.json
if [ -f "$SD_CTRL" ] && [ -f "$CFG" ]; then
    SD_ON=1
    AD_ON=1
    grep -q '"smartdns_enabled": *false' "$CFG" 2>/dev/null && SD_ON=0
    grep -q '"antiad_enabled": *false' "$CFG" 2>/dev/null && AD_ON=0
    /bin/sh "$SD_CTRL" apply "$SD_ON" "$AD_ON" >/dev/null 2>&1
    if [ -f "$SD_GUARD" ]; then
        setsid /bin/sh "$SD_GUARD" >/dev/null 2>&1 &
    fi
fi

exit 0
