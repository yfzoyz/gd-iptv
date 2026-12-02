#!/bin/sh
# SmartDNS + anti-AD 宿主控制脚本 (部署至 /status/smartdns/ctrl.sh)
# 用法:
#   ctrl.sh apply <smartdns 0|1> <antiad 0|1>
#   ctrl.sh reload_smartdns
#   ctrl.sh stop_all

SD_DIR=/status/smartdns
SD_BIN=/tmp/smartdns
SD_CONF="${SD_DIR}/smartdns.conf"
SD_PID=/tmp/smartdns.pid
AD_DIR=/var/tmp/smartdns
AD_FILE="${AD_DIR}/anti-ad.conf"

ensure_bin() {
    mkdir -p "$AD_DIR"
    if [ ! -x "$SD_BIN" ] && [ -s "${SD_DIR}/smartdns.gz" ]; then
        gunzip -c "${SD_DIR}/smartdns.gz" > "$SD_BIN"
        chmod 755 "$SD_BIN"
    fi
}

is_sd_running() {
    if [ -f "$SD_PID" ]; then
        P=$(cat "$SD_PID" 2>/dev/null)
        if [ -n "$P" ] && [ -d "/proc/$P" ]; then
            return 0
        fi
    fi
    return 1
}

firewall_on() {
    iptables -C INPUT -i br0 -p udp --dport 6053 -j ACCEPT 2>/dev/null || \
        iptables -I INPUT 1 -i br0 -p udp --dport 6053 -j ACCEPT
    iptables -C INPUT -i br0 -p tcp --dport 6053 -j ACCEPT 2>/dev/null || \
        iptables -I INPUT 1 -i br0 -p tcp --dport 6053 -j ACCEPT
    iptables -t nat -C PREROUTING -i br0 -p udp --dport 53 -j REDIRECT --to-ports 6053 2>/dev/null || \
        iptables -t nat -I PREROUTING 1 -i br0 -p udp --dport 53 -j REDIRECT --to-ports 6053
    iptables -t nat -C PREROUTING -i br0 -p tcp --dport 53 -j REDIRECT --to-ports 6053 2>/dev/null || \
        iptables -t nat -I PREROUTING 1 -i br0 -p tcp --dport 53 -j REDIRECT --to-ports 6053

    if command -v ip6tables >/dev/null 2>&1; then
        ip6tables -C INPUT -i br0 -p udp --dport 53 -j REJECT --reject-with icmp6-port-unreachable 2>/dev/null || \
            ip6tables -I INPUT 1 -i br0 -p udp --dport 53 -j REJECT --reject-with icmp6-port-unreachable
        ip6tables -C INPUT -i br0 -p tcp --dport 53 -j REJECT --reject-with tcp-reset 2>/dev/null || \
            ip6tables -I INPUT 1 -i br0 -p tcp --dport 53 -j REJECT --reject-with tcp-reset
        ip6tables -C FORWARD -i br0 -p udp --dport 53 -j REJECT --reject-with icmp6-port-unreachable 2>/dev/null || \
            ip6tables -I FORWARD 1 -i br0 -p udp --dport 53 -j REJECT --reject-with icmp6-port-unreachable
        ip6tables -C FORWARD -i br0 -p tcp --dport 53 -j REJECT --reject-with tcp-reset 2>/dev/null || \
            ip6tables -I FORWARD 1 -i br0 -p tcp --dport 53 -j REJECT --reject-with tcp-reset
    fi
}

firewall_off() {
    while iptables -t nat -D PREROUTING -i br0 -p udp --dport 53 -j REDIRECT --to-ports 6053 2>/dev/null; do :; done
    while iptables -t nat -D PREROUTING -i br0 -p tcp --dport 53 -j REDIRECT --to-ports 6053 2>/dev/null; do :; done
    while iptables -D INPUT -i br0 -p udp --dport 6053 -j ACCEPT 2>/dev/null; do :; done
    while iptables -D INPUT -i br0 -p tcp --dport 6053 -j ACCEPT 2>/dev/null; do :; done

    if command -v ip6tables >/dev/null 2>&1; then
        while ip6tables -D INPUT -i br0 -p udp --dport 53 -j REJECT --reject-with icmp6-port-unreachable 2>/dev/null; do :; done
        while ip6tables -D INPUT -i br0 -p tcp --dport 53 -j REJECT --reject-with tcp-reset 2>/dev/null; do :; done
        while ip6tables -D FORWARD -i br0 -p udp --dport 53 -j REJECT --reject-with icmp6-port-unreachable 2>/dev/null; do :; done
        while ip6tables -D FORWARD -i br0 -p tcp --dport 53 -j REJECT --reject-with tcp-reset 2>/dev/null; do :; done
    fi
}

start_smartdns() {
    ensure_bin
    if [ ! -f "$AD_FILE" ]; then
        echo "# empty anti-ad placeholder" > "$AD_FILE"
    fi
    if ! is_sd_running && [ -x "$SD_BIN" ] && [ -f "$SD_CONF" ]; then
        setsid "$SD_BIN" -f -c "$SD_CONF" -p "$SD_PID" >/dev/null 2>&1 &
        sleep 1
        echo "[$(date)] SmartDNS started" > /tmp/smartdns_ctrl.log
    fi
}

stop_smartdns() {
    firewall_off
    if [ -f "$SD_PID" ]; then
        P=$(cat "$SD_PID" 2>/dev/null)
        [ -n "$P" ] && kill "$P" 2>/dev/null
        rm -f "$SD_PID"
    fi
    killall smartdns 2>/dev/null
    echo "[$(date)] SmartDNS stopped" > /tmp/smartdns_ctrl.log
}

reload_smartdns() {
    if [ -f "$SD_PID" ]; then
        P=$(cat "$SD_PID" 2>/dev/null)
        [ -n "$P" ] && kill "$P" 2>/dev/null
        rm -f "$SD_PID"
    fi
    killall smartdns 2>/dev/null
    sleep 1
    start_smartdns
    firewall_on
}

case "$1" in
    apply)
        SD_ON="${2:-0}"
        AD_ON="${3:-0}"
        mkdir -p "$AD_DIR"

        NEED_RELOAD=0
        if [ "$AD_ON" = "1" ]; then
            if [ ! -s "$AD_FILE" ] || ! grep -q "^address " "$AD_FILE" 2>/dev/null; then
                echo "# pending anti-AD download" > "$AD_FILE"
                if [ "$SD_ON" = "1" ]; then
                    setsid /bin/sh "${SD_DIR}/update_adblock.sh" >/dev/null 2>&1 &
                fi
            fi
        else
            if grep -q "^address " "$AD_FILE" 2>/dev/null; then
                NEED_RELOAD=1
            fi
            echo "# anti-AD disabled" > "$AD_FILE"
        fi

        if [ "$SD_ON" = "1" ]; then
            if [ "$NEED_RELOAD" = "1" ] && is_sd_running; then
                reload_smartdns
            else
                start_smartdns
                firewall_on
            fi
        else
            stop_smartdns
        fi
        ;;
    reload_smartdns)
        reload_smartdns
        ;;
    stop_all)
        stop_smartdns
        ;;
    *)
        exit 1
        ;;
esac
exit 0
