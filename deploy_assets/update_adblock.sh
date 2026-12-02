#!/bin/sh
# 拉取最新 anti-AD (SmartDNS 格式) 去广告规则至内存盘并重载 SmartDNS（仅保留 2 个可配置链接）
mkdir -p /var/tmp/smartdns
CFG=/status/iptv/config.json
TMP=/var/tmp/smartdns/anti-ad.conf.tmp
DEST=/var/tmp/smartdns/anti-ad.conf
LOCK=/tmp/antiad_update.lock

# 防并发重入
if [ -f "$LOCK" ]; then
    LPID=$(cat "$LOCK" 2>/dev/null)
    if [ -n "$LPID" ] && [ -d "/proc/$LPID" ]; then
        exit 0
    fi
fi
echo $$ > "$LOCK"

DEFAULT_URL1="https://anti-ad.net/anti-ad-for-smartdns.conf"
DEFAULT_URL2="https://gh-proxy.com/https://raw.githubusercontent.com/privacy-protection-tools/anti-AD/master/anti-ad-for-smartdns.conf"

URL1="$DEFAULT_URL1"
URL2="$DEFAULT_URL2"
if [ -f "$CFG" ]; then
    if grep -q '"antiad_url1":' "$CFG" 2>/dev/null; then
        URL1=$(sed -n 's/.*"antiad_url1": *"\([^"]*\)".*/\1/p' "$CFG" | sed '1q')
    fi
    if grep -q '"antiad_url2":' "$CFG" 2>/dev/null; then
        URL2=$(sed -n 's/.*"antiad_url2": *"\([^"]*\)".*/\1/p' "$CFG" | sed '1q')
    fi
fi

rm -f "$TMP"
if [ -n "$URL1" ]; then
    curl -k -s -L --connect-timeout 10 -m 60 "$URL1" -o "$TMP"
fi
if [ -n "$URL2" ] && { [ ! -s "$TMP" ] || ! grep -q "^address " "$TMP" 2>/dev/null; }; then
    curl -k -s -L --connect-timeout 10 -m 60 "$URL2" -o "$TMP"
fi

if [ -s "$TMP" ] && grep -q "^address " "$TMP" 2>/dev/null; then
    mv -f "$TMP" "$DEST"
    echo "[$(date)] anti-AD updated ($(wc -l < "$DEST") lines)" > /tmp/antiad.log
    # 仅在 anti-AD 与 SmartDNS 均未关闭时重启 SmartDNS 生效
    if ! grep -q '"antiad_enabled": *false' "$CFG" 2>/dev/null && \
       ! grep -q '"smartdns_enabled": *false' "$CFG" 2>/dev/null; then
        /bin/sh /status/smartdns/ctrl.sh reload_smartdns
    fi
else
    rm -f "$TMP"
    echo "[$(date)] anti-AD download failed" > /tmp/antiad.log
fi

rm -f "$LOCK"
exit 0
