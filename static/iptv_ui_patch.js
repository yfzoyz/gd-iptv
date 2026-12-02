// ZTE AX5400 Pro+ 插件开关改造 (Tab 2: 插件开关 -> IPTV / SmartDNS / anti-AD 独立三开关)
(function() {
  var API_BASE = 'http://' + window.location.hostname + ':4022';
  var uiState = {
    loaded: false,
    loading: false,
    saving: false,
    iptv: true,
    smartdns: true,
    antiad: true,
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

  function fetchPluginState() {
    if (uiState.loading) return;
    uiState.loading = true;
    fetch(API_BASE + '/api/plugin/state')
      .then(function(r) { return r.json(); })
      .then(function(d) {
        if (d && d.ok) {
          uiState.loaded = true;
          uiState.iptv = !!(d.iptv_enabled !== undefined ? d.iptv_enabled : d.enabled);
          uiState.smartdns = !!d.smartdns_enabled;
          uiState.antiad = !!d.antiad_enabled;
          uiState.smartdns_running = !!d.smartdns_running;
          uiState.antiad_rules = d.antiad_rules || 0;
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

  function buildMultiSwitchPanel(form, btnRow) {
    var box = document.createElement('div');
    box.id = 'iptv-multi-panel';

    // 1. IPTV 开关 + 提示栏
    var rowIptv = createSwitchRow('sw-iptv', 'IPTV', null, '');
    var rowIptvAlert = document.createElement('div');
    rowIptvAlert.className = 'el-form-item';
    rowIptvAlert.id = 'row-iptv-alert';
    rowIptvAlert.innerHTML =
      '<div class="el-form-item__content">' +
        '<div role="alert" class="el-alert el-alert--warning is-light">' +
          '<i class="el-alert__icon el-icon-warning"></i>' +
          '<div class="el-alert__content">' +
            '<span class="el-alert__title">' +
              '<span>已开启 IPTV，请点击链接：</span>' +
              '<a id="iptv-portal-link" class="text-blue text-href" href="' + API_BASE + '" target="_blank">IPTV设置页面</a>' +
              '<span> 进入 IPTV 设置页面。</span>' +
            '</span>' +
          '</div>' +
        '</div>' +
      '</div>';

    // 2. SmartDNS 开关
    var rowSd = createSwitchRow('sw-smartdns', 'SmartDNS', 'hint-smartdns', '');

    // 3. anti-AD 开关
    var rowAd = createSwitchRow(
      'sw-antiad',
      'anti-AD',
      'hint-antiad',
      '<a href="javascript:void(0)" id="btn-antiad-update" class="text-blue text-href" style="margin-left:10px;font-size:12px;display:none;">立即更新规则</a>'
    );

    // 4. 提交结果提示容器
    var msgRow = document.createElement('div');
    msgRow.className = 'el-form-item';
    msgRow.id = 'plugin-submit-msg';
    msgRow.style.display = 'none';

    box.appendChild(rowIptv);
    box.appendChild(rowIptvAlert);
    box.appendChild(rowSd);
    box.appendChild(rowAd);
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
    document.getElementById('btn-antiad-update').addEventListener('click', function(e) {
      e.preventDefault();
      var btn = e.currentTarget;
      btn.textContent = '更新中...';
      fetch(API_BASE + '/api/plugin/antiad-update', { method: 'POST' })
        .then(function(r) { return r.json(); })
        .then(function() {
          showSubmitBanner(true, '已在后台启动 anti-AD 规则更新，约 5~10 秒后自动生效。');
          setTimeout(fetchPluginState, 4000);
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
    // 1. Rename Tab 2 from "玩辰插件" to "插件开关"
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

    // 2. Transform pane-OWDplugin into unified 3-switch control panel
    var pane = document.getElementById('pane-OWDplugin');
    if (!pane) return;
    var form = pane.querySelector('form.el-form');
    if (!form) return;

    var btnRow = form.querySelector('.el-form-item.btnRow');
    // Hide Vue's original OwdStatus switch & alert rows, keeping our panel and btnRow visible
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

    // Hook Submit button once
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

          fetch(API_BASE + '/api/plugin/services', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              iptv: uiState.iptv,
              smartdns: uiState.smartdns,
              antiad: uiState.antiad
            })
          })
          .then(function(r) { return r.json(); })
          .then(function(d) {
            if (d && d.ok) {
              uiState.loaded = true;
              uiState.iptv = !!(d.iptv_enabled !== undefined ? d.iptv_enabled : d.enabled);
              uiState.smartdns = !!d.smartdns_enabled;
              uiState.antiad = !!d.antiad_enabled;
              uiState.smartdns_running = !!d.smartdns_running;
              uiState.antiad_rules = d.antiad_rules || 0;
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
