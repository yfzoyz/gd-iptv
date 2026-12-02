#!/bin/sh
# 拉取最新 anti-AD (SmartDNS 格式) 去广告规则至内存盘并重载 SmartDNS
mkdir -p /var/tmp/smartdns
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

URL1="https://anti-ad.net/anti-ad-for-smartdns.conf"
URL2="https://gh-proxy.com/https://raw.githubusercontent.com/privacy-protection-tools/anti-AD/master/anti-ad-for-smartdns.conf"
URL3="https://raw.githubusercontent.com/privacy-protection-tools/anti-AD/master/anti-ad-for-smartdns.conf"

rm -f "$TMP"
curl -k -s -L --connect-timeout 10 -m 60 "$URL1" -o "$TMP"
if [ ! -s "$TMP" ] || ! grep -q "^address " "$TMP" 2>/dev/null; then
    curl -k -s -L --connect-timeout 10 -m 60 "$URL2" -o "$TMP"
fi
if [ ! -s "$TMP" ] || ! grep -q "^address " "$TMP" 2>/dev/null; then
    curl -k -s -L --connect-timeout 10 -m 60 "$URL3" -o "$TMP"
fi

if [ -s "$TMP" ] && grep -q "^address " "$TMP" 2>/dev/null; then
    mv -f "$TMP" "$DEST"
    echo "[$(date)] anti-AD updated ($(wc -l < "$DEST") lines)" > /tmp/antiad.log
    # 仅在 anti-AD 与 SmartDNS 均未关闭时重启 SmartDNS 生效
    if ! grep -q '"antiad_enabled": *false' /status/iptv/config.json 2>/dev/null && \
       ! grep -q '"smartdns_enabled": *false' /status/iptv/config.json 2>/dev/null; then
        /bin/sh /status/smartdns/ctrl.sh reload_smartdns
    fi
else
    rm -f "$TMP"
    echo "[$(date)] anti-AD download failed" > /tmp/antiad.log
fi

rm -f "$LOCK"
exit 0
