/* ============================================================
 * qgvec.js — 穷观 · 向量检索(BGE-M3 / 任意 OpenAI 兼容 embeddings 接口)
 *
 * 为什么单独成文件:检索链在 app.js 的闭包里,向量这块要能独立开关、
 * 独立配置、独立失败(接口挂了不能把关键词检索一起拖死),所以做成
 * window.QGVEC 这个"外挂能力":app.js 只在开头问一句 QGVEC.enabled。
 *
 * 数据放在 IndexedDB(不是 localStorage):英语库 3063 点 × 1024 维
 * × 4 字节 ≈ 12.5 MB,localStorage 的 5~10 MB 配额装不下。
 *
 * 安全:API Key 只存本机 localStorage、只经宿主转发(页面源 app.local
 * 直连会撞 CORS);日志里永不出现 Key(宿主侧已有 sk- 脱敏)。
 * ============================================================ */
(function () {
  'use strict';

  var CFG_KEY = 'qg_emb_cfg_v1';
  var DEF = {
    url: 'https://api.siliconflow.cn/v1/embeddings',
    key: '',
    model: 'BAAI/bge-m3',
    enabled: false,
    mode: 'semantic',        // hybrid | semantic | keyword（2026-10-18 用户要求：搜索主体走向量）
    topk: 40,
    batch: 16
  };
  var DB_NAME = 'qg_vec_db';
  var STORE = 'vec';

  var cfg = readCfg();
  var hostOk = !!(window.chrome && window.chrome.webview && window.chrome.webview.postMessage);

  function readCfg() {
    var c = {};
    for (var k in DEF) c[k] = DEF[k];
    try {
      var raw = localStorage.getItem(CFG_KEY);
      if (raw) {
        var o = JSON.parse(raw);
        for (var j in DEF) if (o && typeof o[j] !== 'undefined') c[j] = o[j];
      }
    } catch (e) { /* 忽略 */ }
    return c;
  }
  function saveCfg() {
    try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch (e) { /* 忽略 */ }
  }

  /* ---------- 宿主消息:带 _seq 的 Promise ---------- */
  var pend = Object.create(null);
  if (hostOk) {
    window.chrome.webview.addEventListener('message', function (ev) {
      var d = ev.data;
      if (!d || !Object.prototype.hasOwnProperty.call(pend, d._seq)) return;
      var e = pend[d._seq];
      delete pend[d._seq];          // 只删自己这一份:同一窗口还有别的通道
      clearTimeout(e.timer);
      e.resolve(d);
    });
  }
  function nextSeq() {
    window.__qgSeq = (window.__qgSeq || 0) + 1;
    return window.__qgSeq;
  }
  function ask(obj, timeoutMs) {
    return new Promise(function (res) {
      if (!hostOk) { res({ _nohost: true, ok: false, err: '向量检索需要桌面版(网页版没有宿主转发)' }); return; }
      var s = nextSeq();
      var msg = {};
      for (var k in obj) msg[k] = obj[k];
      msg._seq = s;
      var e = { resolve: res, timer: null };
      pend[s] = e;
      e.timer = setTimeout(function () {
        if (pend[s]) { delete pend[s]; res({ ok: false, err: '向量接口超时(' + Math.round((timeoutMs || 90000) / 1000) + 's)', _timeout: true }); }
      }, timeoutMs || 90000);
      try { window.chrome.webview.postMessage(msg); }
      catch (err) {
        clearTimeout(e.timer); delete pend[s];
        res({ ok: false, err: '无法连接宿主:' + err });
      }
    });
  }

  /* ---------- 当前科目 ---------- */
  function curSubject() { return window.CUR_SUBJECT || 'math'; }
  function curDb() {
    var sub = curSubject();
    var labelEl = document.getElementById('subjectLabel');
    var label = labelEl ? (labelEl.textContent || '') : '';
    var all = [];
    for (var k in window) {
      try {
        var v = window[k];
        if (v && v.subject && v.subjectName && v.boards && v.points &&
          Object.prototype.toString.call(v.points) === '[object Array]' &&
          Object.prototype.toString.call(v.boards) === '[object Array]') all.push(v);
      } catch (e) { /* 忽略 */ }
    }
    for (var i = 0; i < all.length; i++) if (all[i].subject === sub) return all[i];
    for (var j = 0; j < all.length; j++) if (label && all[j].subjectName && all[j].subjectName.indexOf(label) >= 0) return all[j];
    return all.length ? all[0] : null;
  }
  // 参与向量化的文本:名称 + 关键词 + 正文前 600 字。正文太长会把 token 预算吃满,
  // 而检索真正比的是"这一点讲什么",前 600 字已覆盖定义与要点。
  function pointText(p) {
    var s = String(p.name || '');
    if (p.keywords && p.keywords.length) s += ' | ' + p.keywords.join(' ');
    var c = String(p.content || '').replace(/\s+/g, ' ').slice(0, 600);
    if (c) s += '\n' + c;
    return s;
  }
  function digest(points) {
    var h = 5381, s = '';
    for (var i = 0; i < points.length; i++) s += points[i].id + '|';
    for (var j = 0; j < s.length; j++) h = ((h << 5) + h + s.charCodeAt(j)) | 0;
    return (h >>> 0).toString(36) + '-' + points.length;
  }

  /* ---------- IndexedDB ---------- */
  function idb() {
    return new Promise(function (res, rej) {
      if (!window.indexedDB) { rej(new Error('这个环境没有 IndexedDB')); return; }
      var r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = function () {
        var db = r.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error || new Error('IndexedDB 打开失败')); };
    });
  }
  function idbGet(key) {
    return idb().then(function (db) {
      return new Promise(function (res) {
        var tx = db.transaction(STORE, 'readonly');
        var g = tx.objectStore(STORE).get(key);
        g.onsuccess = function () { res(g.result || null); };
        g.onerror = function () { res(null); };
      });
    }).catch(function () { return null; });
  }
  function idbPut(key, val) {
    return idb().then(function (db) {
      return new Promise(function (res, rej) {
        var tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(val, key);
        tx.oncomplete = function () { res(true); };
        tx.onerror = function () { rej(tx.error || new Error('写入失败')); };
      });
    });
  }
  function idbDel(key) {
    return idb().then(function (db) {
      return new Promise(function (res) {
        var tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).delete(key);
        tx.oncomplete = function () { res(true); };
        tx.onerror = function () { res(false); };
      });
    }).catch(function () { return false; });
  }
  function idxKey(subj, model, dg) { return subj + '\u0001' + model + '\u0001' + dg; }

  /* ---------- 向量化 ---------- */
  // timeoutMs:建索引是批量后台活,给 120s;搜索框里的单条查询用户在等,见 SEARCH_TIMEOUT
  function embedBatch(texts, timeoutMs) {
    return ask({
      kind: 'emb',
      url: cfg.url,
      key: cfg.key,
      model: cfg.model,
      input: texts
    }, timeoutMs || 120000).then(function (r) {
      if (!r || !r.ok) throw new Error((r && r.err) || '向量接口没有正常返回');
      var vs = r.vectors || [];
      // 少回一条就会让后面的向量全部错位到别的知识点上,宁可整批失败
      if (vs.length !== texts.length) throw new Error('向量接口返回 ' + vs.length + ' 条,应为 ' + texts.length + ' 条');
      return vs;
    });
  }
  var SEARCH_TIMEOUT = 15000;

  function loadIndex() {
    var db = curDb();
    if (!db) return Promise.resolve(null);
    var k = idxKey(db.subject || curSubject(), cfg.model, digest(db.points));
    return idbGet(k).then(function (rec) {
      if (!rec) return null;
      // 存的是 ArrayBuffer,取出来还原成 Float32Array
      try {
        var f = new Float32Array(rec.buf);
        return { ids: rec.ids, vecs: f, dims: rec.dims, model: rec.model, builtAt: rec.builtAt, key: k };
      } catch (e) { return null; }
    });
  }

  function buildIndex(onProgress) {
    var db = curDb();
    if (!db) return Promise.reject(new Error('没有当前科目的知识云'));
    if (!cfg.key) return Promise.reject(new Error('还没填向量 API Key'));
    var pts = db.points || [];
    if (!pts.length) return Promise.reject(new Error('这个科目没有知识点'));
    var batch = Math.max(1, Math.min(32, cfg.batch || 16));
    var out = [];
    var dims = 0;
    var i = 0;
    var total = pts.length;
    var started = Date.now();

    function step() {
      if (i >= total) {
        var flat = new Float32Array(total * dims);
        for (var n = 0; n < out.length; n++) flat.set(out[n], n * dims);
        var k = idxKey(db.subject || curSubject(), cfg.model, digest(pts));
        return idbPut(k, {
          ids: pts.map(function (p) { return p.id; }),
          buf: flat.buffer,
          dims: dims,
          model: cfg.model,
          builtAt: Date.now()
        }).then(function () {
          return { count: total, dims: dims, ms: Date.now() - started };
        });
      }
      var chunk = pts.slice(i, i + batch);
      var texts = chunk.map(pointText);
      return embedBatch(texts).then(function (vecs) {
        for (var j = 0; j < chunk.length; j++) {
          var v = vecs[j] || [];
          if (!dims) dims = v.length;
          // 维度不一致(空向量/换了模型)会让平铺数组错位或 RangeError,这里给出能看懂的错误
          if (!v.length || v.length !== dims) {
            throw new Error('第 ' + (i + j + 1) + ' 个知识点的向量维度是 ' + v.length + ',应为 ' + dims);
          }
          // 归一化:余弦相似度 = 点积(省掉每次检索的两次开方)
          var norm = 0.0, f = new Float32Array(v.length);
          for (var a = 0; a < v.length; a++) { f[a] = v[a]; norm += v[a] * v[a]; }
          norm = Math.sqrt(norm) || 1;
          for (var b = 0; b < f.length; b++) f[b] /= norm;
          out.push(f);
        }
        i += chunk.length;
        if (onProgress) onProgress(i, total, dims);
        return step();
      });
    }
    return step();
  }

  /* ---------- 检索 ---------- */
  function cosineTop(queryVec, idx, topk) {
    var q = new Float32Array(queryVec.length), qn = 0;
    for (var i = 0; i < queryVec.length; i++) { q[i] = queryVec[i]; qn += q[i] * q[i]; }
    qn = Math.sqrt(qn) || 1;
    for (var j = 0; j < q.length; j++) q[j] /= qn;
    var dims = idx.dims;
    var n = idx.ids.length;
    var res = new Array(n);
    var vecs = idx.vecs;
    for (var k = 0; k < n; k++) {
      var off = k * dims, dot = 0.0;
      for (var d = 0; d < dims; d++) dot += q[d] * vecs[off + d];
      res[k] = { id: idx.ids[k], score: dot };
    }
    res.sort(function (a, b) { return b.score - a.score; });
    return res.slice(0, Math.max(1, topk || 40));
  }

  var _idxCache = null;
  function getIndex() {
    if (_idxCache) return Promise.resolve(_idxCache);
    return loadIndex().then(function (rec) { _idxCache = rec; return rec; });
  }
  function search(q, topk) {
    if (!q) return Promise.resolve([]);
    return getIndex().then(function (idx) {
      if (!idx) return [];
      return embedBatch([q], SEARCH_TIMEOUT).then(function (vecs) {
        var v = vecs[0];
        if (!v || !v.length) return [];
        // 查询向量与索引维度不同(接口换了模型但名字没变)时点积没有意义 → 让调用方退回关键词
        if (v.length !== idx.dims) throw new Error('查询向量 ' + v.length + ' 维,索引是 ' + idx.dims + ' 维,请重建索引');
        return cosineTop(v, idx, topk || cfg.topk);
      });
    });
  }

  /* ---------- 界面 ---------- */
  function $(id) { return document.getElementById(id); }
  function msg(text, kind) {
    var el = $('vecMsg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'vec-msg' + (kind ? ' ' + kind : '');
    el.title = text || '';
  }

  function refreshStatus() {
    var el = $('vecState');
    if (!el) return;
    if (!hostOk) { el.textContent = '⚠ 需要桌面版(网页版无宿主转发)'; el.className = 'vec-state bad'; return; }
    if (!cfg.enabled) { el.textContent = '未启用(仍用关键词检索)'; el.className = 'vec-state'; return; }
    if (!cfg.key) { el.textContent = '已启用但没填 Key'; el.className = 'vec-state bad'; return; }
    loadIndex().then(function (rec) {
      if (!rec) {
        el.textContent = '已启用,但还没建索引 → 点「建立索引」';
        el.className = 'vec-state warn';
      } else {
        el.textContent = '就绪 · ' + rec.ids.length + ' 点 × ' + rec.dims + ' 维 · ' + rec.model +
          ' · ' + new Date(rec.builtAt).toLocaleString();
        el.className = 'vec-state ok';
      }
    }).catch(function (e) {
      el.textContent = '索引读取失败:' + e.message;
      el.className = 'vec-state bad';
    });
  }

  function bindUi() {
    var sec = $('vecSec');
    if (!sec) return;
    // 包 form 只是为了消掉 Chromium 的 "password field is not contained in a form" 警告;
    // 它没有提交语义,回车也不该刷新页面。
    var form = $('vecForm');
    if (form) form.addEventListener('submit', function (e) { e.preventDefault(); });
    var urlEl = $('vecUrl'), keyEl = $('vecKey'), modelEl = $('vecModel'), modeEl = $('vecMode');
    if (urlEl) urlEl.value = cfg.url;
    if (keyEl) keyEl.value = cfg.key;
    if (modelEl) modelEl.value = cfg.model;
    if (modeEl) modeEl.value = cfg.mode;

    function collect() {
      if (urlEl) cfg.url = urlEl.value.trim() || DEF.url;
      if (keyEl) cfg.key = keyEl.value.trim();
      if (modelEl) cfg.model = modelEl.value.trim() || DEF.model;
      if (modeEl) cfg.mode = modeEl.value || DEF.mode;
    }

    var btnSave = $('vecSave');
    if (btnSave) btnSave.addEventListener('click', function () {
      collect(); saveCfg(); _idxCache = null;
      msg('已保存(本机 localStorage)', 'ok'); refreshStatus();
    });

    var btnToggle = $('vecToggle');
    if (btnToggle) btnToggle.addEventListener('click', function () {
      // 先读表单:用户常常填完 Key 直接点启用,不读就会显示"已开"而实际因没 Key 不生效
      collect(); _idxCache = null;
      cfg.enabled = !cfg.enabled; saveCfg(); refreshStatus();
      msg(cfg.enabled ? '向量检索已开:检索时会先看向量索引' : '向量检索已关:回到纯关键词检索', cfg.enabled ? 'ok' : '');
    });

    var btnTest = $('vecTest');
    if (btnTest) btnTest.addEventListener('click', function () {
      collect();
      if (!cfg.key) { msg('先填 Key', 'bad'); return; }
      msg('正在测连接…');
      var t0 = Date.now();
      embedBatch(['匀变速直线运动']).then(function (v) {
        msg('✅ 通 · ' + cfg.model + ' · ' + (v[0] ? v[0].length : 0) + ' 维 · ' + (Date.now() - t0) + ' ms', 'ok');
      }).catch(function (e) { msg('❌ ' + e.message, 'bad'); });
    });

    var btnBuild = $('vecBuild');
    if (btnBuild) btnBuild.addEventListener('click', function () {
      collect();
      if (!cfg.key) { msg('先填 Key', 'bad'); return; }
      var db = curDb();
      if (!db) { msg('没有当前科目数据', 'bad'); return; }
      btnBuild.disabled = true;
      var t0 = Date.now();
      msg('建立索引中… 0 / ' + db.points.length);
      buildIndex(function (done, total, dims) {
        msg('建立索引中… ' + done + ' / ' + total + ' (' + dims + ' 维)');
      }).then(function (r) {
        _idxCache = null;
        msg('✅ 索引完成 · ' + r.count + ' 点 × ' + r.dims + ' 维 · ' + Math.round(r.ms / 1000) + ' s', 'ok');
        refreshStatus();
      }).catch(function (e) {
        msg('❌ ' + e.message, 'bad');
      }).then(function () { btnBuild.disabled = false; });
    });

    var btnClear = $('vecClear');
    if (btnClear) btnClear.addEventListener('click', function () {
      var db = curDb();
      if (!db) return;
      var k = idxKey(db.subject || curSubject(), cfg.model, digest(db.points));
      idbDel(k).then(function () { _idxCache = null; msg('已删除本科目索引', 'ok'); refreshStatus(); });
    });

    refreshStatus();
  }

  /* ---------- 对外接口 ---------- */
  window.QGVEC = {
    enabled: function () { return !!(cfg.enabled && cfg.key && hostOk); },
    mode: function () { return cfg.mode; },
    cfg: function () { return cfg; },
    save: function () { saveCfg(); },
    search: search,
    buildIndex: buildIndex,
    refreshStatus: refreshStatus,
    origin: 'QG-20260920-5e5d5a-V'   // 原创指纹(向量模块)
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindUi);
  else bindUi();

  // 切换科目后索引变了,刷新一下状态(不主动重建,避免用户没点就被扣费)
  window.addEventListener('qg:subjectchange', function () { _idxCache = null; refreshStatus(); });
})();
