// qg_vec_ui_probe.js — 前端向量链路验证（不联网、不烧 API 额度）
// 用 headless Edge + 假 chrome.webview：把 embedding 换成"字符袋向量"，
// 这样能验证 索引落库 / 余弦排序 / doSearch 是否真的走向量 / UI 是否显示来源。
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const ROOT = 'E:\\workspace\\穷观';
const PORT_WEB = 8961;
const PORT_CDP = 9781;
const PROFILE = path.join(os.tmpdir(), 'qg_vec_ui_probe');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

function getJson(url) {
  return new Promise((res, rej) => {
    const r = http.get(url, x => { let d = ''; x.on('data', c => d += c); x.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); });
    r.on('error', rej);
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

const results = [];
function check(name, ok, detail) { results.push({ name, ok: !!ok, detail: detail || '' }); }

(async () => {
  try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) {}
  const srv = spawn(process.execPath, [path.join(ROOT, '桌面版', 'build', '_qa', 'server.js'), ROOT, String(PORT_WEB)], { stdio: 'ignore' });
  await sleep(800);
  const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + PORT_CDP,
    '--user-data-dir=' + PROFILE, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });

  let tab = null;
  for (let i = 0; i < 60; i++) {
    try { const l = await getJson('http://127.0.0.1:' + PORT_CDP + '/json/list'); tab = l.find(t => t.type === 'page'); if (tab) break; } catch (e) {}
    await sleep(500);
  }
  if (!tab) { console.log('NO_TAB'); process.exit(2); }

  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pend = {};
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pend[m.id]) { pend[m.id](m.result); delete pend[m.id]; } };
  const send = (method, params) => new Promise(res => { const i = ++id; pend[i] = res; ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const evalj = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r && r.exceptionDetails) return { __err: (r.exceptionDetails.exception || {}).description || r.exceptionDetails.text };
    return r && r.result ? r.result.value : undefined;
  };

  // 1) 在页面脚本之前装一个假宿主：emb 请求 → 字符袋向量（确定性）
  const mock = `(function(){
    window.chrome = window.chrome || {};
    var listeners = [];
    function vec(s, dim){
      var v = new Array(dim||64);
      for (var i=0;i<v.length;i++) v[i]=0;
      var t = String(s||'').replace(/\\s+/g,'');
      for (var j=0;j<t.length;j++){ v[t.charCodeAt(j)%v.length] += 1; }
      return v;
    }
    window.chrome.webview = {
      addEventListener: function(ev, cb){ if(ev==='message') listeners.push(cb); },
      removeEventListener: function(ev, cb){ listeners = listeners.filter(function(f){return f!==cb;}); },
      postMessage: function(m){
        setTimeout(function(){
          var out;
          if (m && m.kind === 'emb') {
            var inp = Array.isArray(m.input) ? m.input : [m.input];
            out = { kind:'embResp', ok:true, model:m.model, dims:64, tokens:inp.length*9,
                    vectors: inp.map(function(s){ return vec(s,64); }) };
          } else { out = { kind:'pong', ok:true }; }
          out._seq = m && m._seq;
          listeners.forEach(function(f){ try{ f({data:out}); }catch(e){} });
        }, 5);
      }
    };
  })();`;

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: mock });
  await send('Page.navigate', { url: 'http://127.0.0.1:' + PORT_WEB + '/index.html?skip=1' });
  await sleep(5000);

  check('QGVEC 已加载', await evalj('typeof window.QGVEC === "object"'), '');
  check('假宿主可见', await evalj('!!(window.chrome && window.chrome.webview && window.chrome.webview.postMessage)'), '');
  check('设置区已渲染', await evalj('!!document.getElementById("vecSec") && !!document.getElementById("vecBuild")'), '');
  const subj = await evalj('window.CUR_SUBJECT');
  const npts = await evalj('(function(){var k=window.CUR_SUBJECT;var d=window[k==="math"?"MATH_DB":k==="physics"?"PHYSICS_DB":k==="english"?"ENG_DB":k==="chemistry"?"CHEM_DB":"BIO_DB"];return d?d.points.length:-1;})()');
  check('当前科目有点', npts > 0, 'subject=' + subj + ' points=' + npts);

  // 2) 先填配置(建索引要校验 Key)，再建索引（走假宿主，不联网）
  await evalj(`(function(){var c=window.QGVEC.cfg();c.key='dummy-for-probe';c.model='BAAI/bge-m3';c.enabled=true;c.mode='semantic';return true;})()`);
  const built = await evalj(`window.QGVEC.buildIndex(function(){}).then(function(r){return {ok:true,count:r.count,dims:r.dims};}).catch(function(e){return {ok:false,err:String(e&&e.message||e)};})`);
  check('索引建立成功', built && built.ok, JSON.stringify(built));
  check('维度=64', built && built.dims === 64, 'dims=' + (built && built.dims));
  check('点数一致', built && built.count === npts, 'count=' + (built && built.count) + ' vs ' + npts);

  // 3) 语义检索：假装启用
  await evalj(`(function(){var c=window.QGVEC.cfg();c.key='dummy-for-probe';c.enabled=true;c.mode='semantic';return true;})()`);
  const hits = await evalj(`window.QGVEC.search('正弦定理', 5).then(function(a){return a.map(function(h){return {id:h.id,s:Math.round(h.score*1000)/1000};});}).catch(function(e){return {err:String(e&&e.message||e)};})`);
  check('语义检索返回结果', Array.isArray(hits) && hits.length > 0, JSON.stringify(hits).slice(0, 160));
  check('命中分数降序', Array.isArray(hits) && hits.every((h, i, a) => i === 0 || a[i - 1].s >= h.s), '');

  // 4) 检索链是否真的进 UI（doSearch 走向量分支）
  const ui = await evalj(`(function(){
    var si=document.getElementById('searchInput'); si.value='正弦定理';
    document.getElementById('searchBtn').click(); return true;
  })()`);
  await sleep(1200);
  const stat = await evalj(`document.getElementById('statBar').textContent`);
  const rows = await evalj(`document.getElementById('searchResults').querySelectorAll('li[data-id]').length`);
  check('搜索栏显示语义来源', typeof stat === 'string' && stat.indexOf('语义') >= 0, stat);
  check('结果列表非空', rows > 0, 'rows=' + rows);

  // 5) 关掉向量后应退回关键词
  await evalj('window.QGVEC.cfg().enabled=false');
  await evalj(`(function(){document.getElementById('searchInput').value='正弦定理';document.getElementById('searchBtn').click();return true;})()`);
  await sleep(800);
  const stat2 = await evalj(`document.getElementById('statBar').textContent`);
  check('关闭后退回关键词', typeof stat2 === 'string' && stat2.indexOf('语义') < 0, stat2);

  console.log(JSON.stringify({ results, subject: subj, points: npts }, null, 1));
  const bad = results.filter(r => !r.ok);
  console.log('PASS=' + (results.length - bad.length) + '/' + results.length);
  try { ws.close(); } catch (e) {}
  try { edge.kill(); } catch (e) {}
  try { srv.kill(); } catch (e) {}
  await sleep(800);
  try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) {}
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.log('FATAL=' + e.message); process.exit(3); });
