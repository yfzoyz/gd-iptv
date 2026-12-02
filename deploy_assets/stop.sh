#!/bin/sh
# Stop host services (IPTV + SmartDNS + Guard)

# 1. Stop guard & SmartDNS + clean DNS firewall rules
if [ -f /tmp/smartdns_guard.pid ]; then
    GPID=$(cat /tmp/smartdns_guard.pid 2>/dev/null)
    [ -n "$GPID" ] && kill "$GPID" 2>/dev/null
    rm -f /tmp/smartdns_guard.pid
fi
if [ -f /status/smartdns/ctrl.sh ]; then
    /bin/sh /status/smartdns/ctrl.sh stop_all >/dev/null 2>&1
fi

# 2. Stop IPTV panel
PIDFILE=/tmp/iptv.pid
if [ -f "$PIDFILE" ]; then
    PID=$(cat "$PIDFILE" 2>/dev/null)
    [ -n "$PID" ] && kill "$PID" 2>/dev/null
    rm -f "$PIDFILE"
fi
killall gd-iptv-panel 2>/dev/null
echo "[$(date)] Host plugin services stopped" > /tmp/iptv.log
exit 0
