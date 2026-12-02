// ZTE AX5400 Pro+ 插件开关改造 (Tab 2: 插件开关 -> IPTV / SmartDNS / anti-AD 独立三开关 + anti-AD 双链接编辑)
(function() {
  var API_BASE = 'http://' + window.location.hostname + ':4022';
  var DEFAULT_URL1 = 'https://anti-ad.net/anti-ad-for-smartdns.conf';
  var DEFAULT_URL2 = 'https://gh-proxy.com/https://raw.githubusercontent.com/privacy-protection-tools/anti-AD/master/anti-ad-for-smartdns.conf';

  var uiState = {
    loaded: false,
    loading: false,
    saving: false,
    urlsEdited: false,
    iptv: true,
    smartdns: true,
    antiad: true,
    antiad_url1: DEFAULT_URL1,
    antiad_url2: DEFAULT_URL2,
    smartdns_running: false,
    antiad_rules: 0
  };
  var pollTimer = null;

  function setSwitchVisual(sw, checked) {
    if (!sw) return;
    sw.setAttribute('aria-checked', checked ? 'true' : 'false');
    if (checked) {
      if (sw.className.indexOf('is-checked') === -1) sw.className += ' is-checked';
    } else {
      sw.className = sw.className.replace(/\bis-checked\b/g, '').replace(/\s+/g, ' ').trim();
    }
    var inp = sw.querySelector('input');
    if (inp) inp.checked = !!checked;
  }

  function updatePanelView() {
    var box = document.getElementById('iptv-multi-panel');
    if (!box) return;

    setSwitchVisual(document.getElementById('sw-iptv'), uiState.iptv);
    setSwitchVisual(document.getElementById('sw-smartdns'), uiState.smartdns);
    setSwitchVisual(document.getElementById('sw-antiad'), uiState.antiad);

    var iptvAlert = document.getElementById('row-iptv-alert');
    if (iptvAlert) {
      iptvAlert.style.display = uiState.iptv ? '' : 'none';
    }
    var link = document.getElementById('iptv-portal-link');
    if (link) {
      link.setAttribute('href', API_BASE);
    }

    var adUrlsRow = document.getElementById('row-antiad-urls');
    if (adUrlsRow) {
      adUrlsRow.style.display = uiState.antiad ? '' : 'none';
    }
    if (!uiState.urlsEdited) {
      var u1 = document.getElementById('inp-antiad-url1');
      var u2 = document.getElementById('inp-antiad-url2');
      if (u1 && u1.value !== uiState.antiad_url1) u1.value = uiState.antiad_url1;
      if (u2 && u2.value !== uiState.antiad_url2) u2.value = uiState.antiad_url2;
    }

    var hintSd = document.getElementById('hint-smartdns');
    if (hintSd) {
      if (!uiState.loaded) {
        hintSd.textContent = '正在读取运行状态...';
      } else if (uiState.smartdns) {
        hintSd.textContent = uiState.smartdns_running
          ? '运行中（监听 :6053，已接管局域网 DNS 并测速优选）'
          : '已开启（若未生效请点击下方「提交」）';
      } else {
        hintSd.textContent = '已关闭（局域网使用原厂默认 DNS）';
      }
    }

    var hintAd = document.getElementById('hint-antiad');
    var updBtn = document.getElementById('btn-antiad-update');
    if (hintAd) {
      if (!uiState.loaded) {
        hintAd.textContent = '正在读取规则状态...';
      } else if (uiState.antiad) {
        if (!uiState.smartdns) {
          hintAd.textContent = '已勾选（需同时开启 SmartDNS 才能生效）';
        } else if (uiState.antiad_rules > 0) {
          hintAd.textContent = '运行中（已加载 ' + uiState.antiad_rules + ' 条去广告规则，内存盘零磨损）';
        } else {
          hintAd.textContent = '已开启（正在后台下载规则，请稍候...）';
        }
      } else {
        hintAd.textContent = '已关闭（不拦截广告域名）';
      }
    }
    if (updBtn) {
      updBtn.style.display = (uiState.antiad && uiState.smartdns) ? 'inline-block' : 'none';
    }
  }

  function showSubmitBanner(ok, msg) {
    var wrap = document.getElementById('plugin-submit-msg');
    if (!wrap) return;
    wrap.style.display = '';
    wrap.innerHTML =
      '<div role="alert" class="el-alert ' + (ok ? 'el-alert--success' : 'el-alert--error') + ' is-light" style="margin-top:8px;">' +
      '<i class="el-alert__icon ' + (ok ? 'el-icon-success' : 'el-icon-error') + '"></i>' +
      '<div class="el-alert__content"><span class="el-alert__title">' + msg + '</span></div>' +
      '</div>';
    clearTimeout(wrap.__hideTimer);
    wrap.__hideTimer = setTimeout(function() {
      wrap.style.display = 'none';
    }, 4500);
  }

  function syncStateFromResponse(d) {
    uiState.loaded = true;
    uiState.iptv = !!(d.iptv_enabled !== undefined ? d.iptv_enabled : d.enabled);
    uiState.smartdns = !!d.smartdns_enabled;
    uiState.antiad = !!d.antiad_enabled;
    if (d.antiad_url1 !== undefined) uiState.antiad_url1 = d.antiad_url1;
    if (d.antiad_url2 !== undefined) uiState.antiad_url2 = d.antiad_url2;
    uiState.smartdns_running = !!d.smartdns_running;
    uiState.antiad_rules = d.antiad_rules || 0;
  }

  function fetchPluginState() {
    if (uiState.loading) return;
    uiState.loading = true;
    fetch(API_BASE + '/api/plugin/state')
      .then(function(r) { return r.json(); })
      .then(function(d) {
        if (d && d.ok) {
          syncStateFromResponse(d);
          updatePanelView();
          schedulePollIfPending();
        }
      })
      .catch(function() {
        var hintSd = document.getElementById('hint-smartdns');
        if (hintSd && !uiState.loaded) {
          hintSd.textContent = '未检测到宿主控制接口 (:4022)';
        }
      })
      .finally(function() {
        uiState.loading = false;
      });
  }

  function schedulePollIfPending() {
    clearTimeout(pollTimer);
    var pane = document.getElementById('pane-OWDplugin');
    if (!pane || pane.style.display === 'none') return;
    if (uiState.smartdns && uiState.antiad && uiState.antiad_rules === 0) {
      pollTimer = setTimeout(fetchPluginState, 3000);
    }
  }

  function createSwitchRow(id, labelText, hintId, extraHtml) {
    var item = document.createElement('div');
    item.className = 'el-form-item';
    item.innerHTML =
      '<div class="el-form-item__content">' +
        '<span class="spanwsty">' + labelText + '</span>' +
        '<div role="switch" id="' + id + '" aria-checked="false" class="el-switch" tabindex="0" style="cursor:pointer;">' +
          '<input type="checkbox" class="el-switch__input">' +
          '<span class="el-switch__core" style="width: 40px;"></span>' +
        '</div>' +
        (hintId ? '<span id="' + hintId + '" style="margin-left:12px;font-size:12px;color:#606266;"></span>' : '') +
        (extraHtml || '') +
      '</div>';
    return item;
  }

  function readInputUrls() {
    var u1 = document.getElementById('inp-antiad-url1');
    var u2 = document.getElementById('inp-antiad-url2');
    return {
      url1: u1 ? u1.value.trim() : uiState.antiad_url1,
      url2: u2 ? u2.value.trim() : uiState.antiad_url2
    };
  }

  function buildMultiSwitchPanel(form, btnRow) {
    var box = document.createElement('div');
    box.id = 'iptv-multi-panel';

    var rowIptv = createSwitchRow('sw-iptv', 'IPTV', null, '');
    var rowIptvAlert = document.createElement('div');
    rowIptvAlert.className = 'el-form-item';
    rowIptvAlert.id = 'row-iptv-alert';
    rowIptvAlert.innerHTML =
      '<div class="el-form-item__content">' +
        '<div role="alert" class="el-alert el-alert--warning is-light">' +
          '<i class="el-alert__icon el-icon-warning"></i>' +
          '<div class="el-alert__content">' +
            '<span class="el-alert__title" style="color:#222222;">' +
              '<span>已开启 IPTV，请点击链接：</span>' +
              '<a id="iptv-portal-link" class="text-blue text-href" href="' + API_BASE + '" target="_blank">IPTV设置页面</a>' +
              '<span> 进入 IPTV 设置页面。</span>' +
            '</span>' +
          '</div>' +
        '</div>' +
      '</div>';

    var div1 = document.createElement('div');
    div1.style.cssText = 'height:1px;background:#ebeef5;margin:18px 0;';

    var rowSd = createSwitchRow('sw-smartdns', 'SmartDNS', 'hint-smartdns', '');
    var rowSdTip = document.createElement('div');
    rowSdTip.className = 'el-form-item';
    rowSdTip.id = 'row-smartdns-tip';
    rowSdTip.style.marginTop = '-10px';
    rowSdTip.innerHTML =
      '<div class="el-form-item__content">' +
        '<div style="font-size:12px;color:#909399;line-height:1.6;">' +
          '<div>说明：自动接管局域网设备 DNS（:53 → :6053），多路并发测速优选阿里/腾讯/114 上游并缓存加速；关闭即恢复原厂 DNS。</div>' +
          '<div>生效验证：访问 <a class="text-blue text-href" href="https://nstool.netease.com/" target="_blank">网易 DNS 检测</a> 或 <a class="text-blue text-href" href="https://www.dnsleaktest.com/" target="_blank">DNSLeakTest</a>，若出口 DNS 出现阿里/腾讯等公共节点（非仅本地运营商 DNS）即已生效；或连续两次执行 <code>nslookup www.baidu.com</code> 延迟降至 1~2ms。</div>' +
        '</div>' +
      '</div>';

    var div2 = document.createElement('div');
    div2.style.cssText = 'height:1px;background:#ebeef5;margin:18px 0;';

    var rowAd = createSwitchRow(
      'sw-antiad',
      'anti-AD',
      'hint-antiad',
      '<a href="javascript:void(0)" id="btn-antiad-update" class="text-blue text-href" style="margin-left:10px;font-size:12px;display:none;">立即更新规则</a>'
    );

    var rowAdUrls = document.createElement('div');
    rowAdUrls.className = 'el-form-item';
    rowAdUrls.id = 'row-antiad-urls';
    rowAdUrls.innerHTML =
      '<div class="el-form-item__content">' +
        '<div role="alert" class="el-alert el-alert--warning is-light" style="display:block;padding:12px 16px;">' +
          '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">' +
            '<span style="font-size:12px;color:#222222;white-space:nowrap;min-width:56px;">规则链接 1</span>' +
            '<div class="el-input el-input--small" style="flex:1;">' +
              '<input id="inp-antiad-url1" type="text" autocomplete="off" placeholder="主用 anti-AD 规则链接（SmartDNS 格式）" class="el-input__inner" style="height:30px;line-height:30px;font-size:12px;background:#ffffff;border-color:#c6e2ff;color:#222222;">' +
            '</div>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:8px;">' +
            '<span style="font-size:12px;color:#222222;white-space:nowrap;min-width:56px;">规则链接 2</span>' +
            '<div class="el-input el-input--small" style="flex:1;">' +
              '<input id="inp-antiad-url2" type="text" autocomplete="off" placeholder="备用镜像链接（链接 1 失效时自动回退，可留空）" class="el-input__inner" style="height:30px;line-height:30px;font-size:12px;background:#ffffff;border-color:#c6e2ff;color:#222222;">' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div style="font-size:12px;color:#909399;line-height:1.6;margin-top:8px;">' +
          '<div>说明：规则链接 1（主用）与规则链接 2（备用）需为 SmartDNS 格式（<code>address /domain/...</code>），二者互为主备容灾（不会合并叠加）；链接 1 失效或超时时自动切换链接 2。修改后点击「提交」或「立即更新规则」保存生效，后台每 24 小时自动更新。</div>' +
          '<div>拦截验证：访问 <a class="text-blue text-href" href="https://adblock.turtlecute.org/" target="_blank">广告拦截测试站</a>，或终端执行 <code>nslookup ad.doubleclick.net</code> 返回找不到主机（NXDOMAIN）即已生效。</div>' +
        '</div>' +
      '</div>';

    var msgRow = document.createElement('div');
    msgRow.className = 'el-form-item';
    msgRow.id = 'plugin-submit-msg';
    msgRow.style.display = 'none';

    box.appendChild(rowIptv);
    box.appendChild(rowIptvAlert);
    box.appendChild(div1);
    box.appendChild(rowSd);
    box.appendChild(rowSdTip);
    box.appendChild(div2);
    box.appendChild(rowAd);
    box.appendChild(rowAdUrls);
    box.appendChild(msgRow);

    if (btnRow) {
      form.insertBefore(box, btnRow);
    } else {
      form.appendChild(box);
    }

    document.getElementById('sw-iptv').addEventListener('click', function(e) {
      e.preventDefault();
      uiState.iptv = !uiState.iptv;
      updatePanelView();
    });
    document.getElementById('sw-smartdns').addEventListener('click', function(e) {
      e.preventDefault();
      uiState.smartdns = !uiState.smartdns;
      updatePanelView();
    });
    document.getElementById('sw-antiad').addEventListener('click', function(e) {
      e.preventDefault();
      uiState.antiad = !uiState.antiad;
      updatePanelView();
    });

    ['inp-antiad-url1', 'inp-antiad-url2'].forEach(function(id) {
      document.getElementById(id).addEventListener('input', function() {
        uiState.urlsEdited = true;
      });
    });

    document.getElementById('btn-antiad-update').addEventListener('click', function(e) {
      e.preventDefault();
      var btn = e.currentTarget;
      btn.textContent = '更新中...';
      var urls = readInputUrls();
      fetch(API_BASE + '/api/plugin/services', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          antiad_url1: urls.url1,
          antiad_url2: urls.url2
        })
      })
        .then(function() {
          uiState.urlsEdited = false;
          return fetch(API_BASE + '/api/plugin/antiad-update', { method: 'POST' });
        })
        .then(function(r) { return r.json(); })
        .then(function() {
          showSubmitBanner(true, '已保存链接并在后台启动 anti-AD 规则更新，约 5~10 秒后自动生效。');
          setTimeout(fetchPluginState, 5000);
        })
        .catch(function() {
          showSubmitBanner(false, '触发规则更新失败，请检查 :4022 服务状态。');
        })
        .finally(function() {
          btn.textContent = '立即更新规则';
        });
    });

    updatePanelView();
    fetchPluginState();
  }

  function applyPluginPatch() {
    var tab = document.getElementById('tab-OWDplugin');
    if (tab) {
      for (var i = 0; i < tab.childNodes.length; i++) {
        var node = tab.childNodes[i];
        if (node.nodeType === 3 && node.nodeValue && (node.nodeValue.indexOf('玩辰') !== -1 || node.nodeValue.indexOf('OWD') !== -1 || node.nodeValue.indexOf('IPTV') !== -1)) {
          if (node.nodeValue !== '插件开关') {
            node.nodeValue = '插件开关';
          }
        }
      }
      if (tab.textContent.indexOf('玩辰') !== -1) {
        tab.textContent = '插件开关';
      }
    }

    var pane = document.getElementById('pane-OWDplugin');
    if (!pane) return;
    var form = pane.querySelector('form.el-form');
    if (!form) return;

    var btnRow = form.querySelector('.el-form-item.btnRow');
    var children = form.children;
    for (var j = 0; j < children.length; j++) {
      var ch = children[j];
      if (ch.id !== 'iptv-multi-panel' && (!btnRow || ch !== btnRow)) {
        if (ch.style.display !== 'none') {
          ch.style.display = 'none';
        }
      }
    }

    if (!document.getElementById('iptv-multi-panel')) {
      buildMultiSwitchPanel(form, btnRow);
    }

    if (btnRow) {
      var submitBtn = btnRow.querySelector('button');
      if (submitBtn && !submitBtn.__multi_hooked) {
        submitBtn.__multi_hooked = true;
        submitBtn.addEventListener('click', function(e) {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (uiState.saving) return;
          uiState.saving = true;
          var span = submitBtn.querySelector('span');
          var oldTxt = span ? span.textContent : '提交';
          if (span) span.textContent = '提交中...';

          var urls = readInputUrls();
          fetch(API_BASE + '/api/plugin/services', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              iptv: uiState.iptv,
              smartdns: uiState.smartdns,
              antiad: uiState.antiad,
              antiad_url1: urls.url1,
              antiad_url2: urls.url2
            })
          })
          .then(function(r) { return r.json(); })
          .then(function(d) {
            if (d && d.ok) {
              uiState.urlsEdited = false;
              syncStateFromResponse(d);
              updatePanelView();
              showSubmitBanner(true, '配置已保存并立即生效！');
              schedulePollIfPending();
            } else {
              showSubmitBanner(false, '保存失败：' + (d && d.error ? d.error : '未知错误'));
            }
          })
          .catch(function() {
            showSubmitBanner(false, '无法连接宿主控制服务 (:4022)，请检查进程状态。');
          })
          .finally(function() {
            uiState.saving = false;
            if (span) span.textContent = oldTxt;
          });
        }, true);
      }
    }
  }

  var scheduled = false;
  var obs = new MutationObserver(function() {
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(function() {
        scheduled = false;
        applyPluginPatch();
      });
    }
  });

  obs.observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true
  });

  window.addEventListener('hashchange', function() {
    applyPluginPatch();
    var pane = document.getElementById('pane-OWDplugin');
    if (pane && pane.style.display !== 'none') {
      fetchPluginState();
    }
  });
  document.addEventListener('DOMContentLoaded', applyPluginPatch);
  applyPluginPatch();
})();
