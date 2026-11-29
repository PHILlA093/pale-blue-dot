// qg_click_verify2.js — 逐行验收 + 直接判定"这次 pointerdown 有没有被拖窗口逻辑接管"
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const EXE = 'E:\\QG\\穷观学习\\穷观学习.exe';
const PORT = 9397;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function getJson(url) {
  return new Promise((res, rej) => {
    const r = http.get(url, x => { let d = ''; x.on('data', c => d += c); x.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); });
    r.on('error', rej); r.setTimeout(3000, () => r.destroy(new Error('timeout')));
  });
}

(async () => {
  const env = Object.assign({}, process.env, { QG_WEBVIEW_ARGS: '--remote-debugging-port=' + PORT });
  const app = spawn(EXE, ['--qa=skip=1'], { env, stdio: 'ignore', cwd: path.dirname(EXE) });
  let tab = null;
  for (let i = 0; i < 60; i++) {
    try { const l = await getJson('http://127.0.0.1:' + PORT + '/json/list'); tab = l.find(t => t.type === 'page' && /app\.local/.test(t.url)); if (tab) break; } catch (e) {}
    await sleep(1000);
  }
  if (!tab) { console.log('NO_TARGET'); try { app.kill(); } catch (e) {} process.exit(3); }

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
  await send('Page.enable'); await send('Runtime.enable');
  await sleep(4000);

  async function search() {
    await evalj(`(function(){var b=document.getElementById('dClose'); if(b) b.click(); return 1;})()`);
    await sleep(300);
    await evalj(`(function(){var si=document.getElementById('searchInput'); si.value='求导'; document.getElementById('searchBtn').click(); return 1;})()`);
    await sleep(2500);
  }

  const rows = [];
  for (let i = 0; i < 3; i++) {
    await search();
    const box = await evalj(`(function(){
      var li=document.querySelectorAll('#searchResults li[data-id]')[${i}];
      if(!li) return null;
      var r=li.getBoundingClientRect();
      return { id: li.getAttribute('data-id'), x: r.left+r.width/2, y: r.top+r.height/2, w: r.width, h: r.height };
    })()`);
    if (!box || !(box.w > 0)) { rows.push({ i, err: 'no row' }); continue; }
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
    await sleep(900);
    const st = await evalj(`(function(){var dp=document.getElementById('detailPanel'),dn=document.getElementById('dName');
      return { open: dp?dp.classList.contains('open'):null, name: dn?dn.textContent.trim():null };})()`);
    rows.push({ i, id: box.id, y: Math.round(box.y), open: st.open, name: st.name, pass: !!st.open && !!st.name });
  }
  console.log('ROW_CLICKS=' + JSON.stringify(rows));

  // 直接判定拖动是否被接管：拖窗口逻辑会 preventDefault；结果行不应被 preventDefault
  const probe = await evalj(`(function(){
    window.__pd = [];
    document.addEventListener('pointerdown', function(e){
      window.__pd.push({ tag: e.target.tagName,
        onResult: !!(e.target.closest && e.target.closest('#searchResults')),
        inTopbar: !!(e.target.closest && e.target.closest('#topbar')),
        prevented: e.defaultPrevented });
    }, false);  // 冒泡阶段:此时 topbar 的处理器已执行
    return true;
  })()`);

  await search();
  const rowPos = await evalj(`(function(){var li=document.querySelector('#searchResults li[data-id]'); if(!li) return null;
    var r=li.getBoundingClientRect(); return {x:r.left+r.width/2, y:r.top+r.height/2};})()`);
  if (rowPos) {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rowPos.x, y: rowPos.y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rowPos.x, y: rowPos.y, button: 'left', clickCount: 1 });
    await sleep(400);
  }
  const emptyPos = await evalj(`(function(){var t=document.getElementById('topbar'); var r=t.getBoundingClientRect();
    return { x: r.left + r.width*0.72, y: r.top + r.height/2 };})()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: emptyPos.x, y: emptyPos.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: emptyPos.x, y: emptyPos.y, button: 'left', clickCount: 1 });
  await sleep(400);
  const pd = await evalj('window.__pd');
  console.log('POINTERDOWN=' + JSON.stringify(pd));

  const pass = rows.filter(r => r.pass).length;
  console.log('PASS=' + pass + '/3');
  try { ws.close(); } catch (e) {}
  try { app.kill(); } catch (e) {}
  await sleep(1500);
  process.exit(pass === 3 ? 0 : 1);
})().catch(e => { console.log('FATAL=' + e.message); try { require('child_process').execSync('taskkill /F /IM 穷观学习.exe', { stdio: 'ignore' }); } catch (x) {} process.exit(1); });
