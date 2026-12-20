const express = require('express');
const app = express();
app.use(express.json());

const PAGE_ACCESS_TOKEN = process.env.PAGE_ACCESS_TOKEN;
const VERIFY_TOKEN = process.env.VERIFY_TOKEN || 'MyBotToken2024';
const UPSTASH_URL = process.env.UPSTASH_REDIS_REST_URL;
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const PORT = process.env.PORT || 10000;
const MEMORY_SECONDS = 259200; // จำลูกค้า 72 ชม. (259200 วินาที)
const IMAGE_CACHE_SECONDS = 2592000; // จำ attachment_id รูปไว้ 30 วัน
const BOT_KEY = process.env.BOT_KEY || '';

const processedMids = new Set();
const attachmentCache = new Map();

const MSG1 = `▶ผ้าถุงเย็บพร้อมนุ่ง
10 ผืน 239 ค่าส่ง 50
รวมส่ง 289.-✅

20 ผืน 478.-ค่าส่ง50
รวมส่ง 528.-✅

100 ผืน 2390.-ส่งฟรี💥💥
💢ปลายทางไม่บวกเพิ่ม 💢`;

const MSG_PANT1 = `กางเกงขาสั้น ลายดอก
💙ขนาด ฟรีไซส์ 
ผ้าคอตตอนผสมโพลีเอสเทอร์
✔เอว26 -50 นิ้ว
✔สะโพก 58
✔เป้าหน้า15 นิ้ว
✔เป้าหลัง16 นิ้ว
✔ความยาวกางเกง 24 นิ้ว

ราคาส่ง ตัวละ 39.-✅
▶3 ตัว 117+ค่าส่ง 29 =146.-
▶6 ตัว 39×6=234.-ส่งฟรี💥
▶10 ตัว แถม 1 ตัว 💥💥💥
 390.-ส่งฟรี (ขายดี💥)`;

const MSG_PANT2 = `มี 8 สีตามรูป ระบุสีได้จ้า✅

❤แดง  ❤ ฟ้า
❤ เขียว  ❤ น้ำเงิน ❤ ม่วง
❤  ชมพู  ❤เหลือง ❤ดำ`;

const MSG_PANT3 = `ลูกค้ารับกางเกงกี่ตัว ❤

หรือ ลูกค้าสนใจผ้าถุงนะจ้ะ🥰`;

const IMAGE_FILES = [
  'thaistyle.jpg',
  'thaipattern.jpg',
  'flowera.jpg',
  'flowerb.jpg',
  'flowerc.jpg',
  'peacock60.jpg',
  'peacock70.jpg',
  'peacock80.jpg',
  'peacockk1.jpg',
  'peacockk2.jpg'
];
const IMAGES = IMAGE_FILES.map(f => `https://raw.githubusercontent.com/TonyEthan/facebook-bot-phathung/main/${f}`);

const PANT_FILES = ['pant1.jpg','pant2.jpg','pant3.jpg','pant4.jpg','pant5.jpg'];
const PANT_IMAGES = PANT_FILES.map(f => `https://raw.githubusercontent.com/TonyEthan/facebook-bot-phathung/main/${f}`);

function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

async function upstashGet(key) {
  if (!UPSTASH_URL || !UPSTASH_TOKEN) return null;
  try {
    const res = await fetch(`${UPSTASH_URL}/get/${encodeURIComponent(key)}`, { headers: { Authorization: `Bearer ${UPSTASH_TOKEN}` } });
    const data = await res.json();
    return data.result;
  } catch (e) { console.log('Upstash get error:', e.message); return null; }
}
async function upstashSet(key, value, ttlSeconds = MEMORY_SECONDS) {
  if (!UPSTASH_URL || !UPSTASH_TOKEN) return;
  try {
    await fetch(`${UPSTASH_URL}/set/${encodeURIComponent(key)}/${encodeURIComponent(value)}?EX=${ttlSeconds}`, { headers: { Authorization: `Bearer ${UPSTASH_TOKEN}` } });
  } catch (e) { console.log('Upstash set error:', e.message); }
}
async function upstashDel(key) {
  if (!UPSTASH_URL || !UPSTASH_TOKEN) return;
  try {
    await fetch(`${UPSTASH_URL}/del/${encodeURIComponent(key)}`, { headers: { Authorization: `Bearer ${UPSTASH_TOKEN}` } });
  } catch (e) { console.log('Upstash del error:', e.message); }
}
async function upstashTtl(key) {
  if (!UPSTASH_URL || !UPSTASH_TOKEN) return null;
  try {
    const res = await fetch(`${UPSTASH_URL}/ttl/${encodeURIComponent(key)}`, { headers: { Authorization: `Bearer ${UPSTASH_TOKEN}` } });
    const data = await res.json();
    return data.result;
  } catch (e) { return null; }
}

async function findWelcomedKey(pageId, senderId) {
  const keys = [
    `welcomed:${pageId}:${BOT_KEY}:${senderId}`,
    `welcomed:${BOT_KEY}:${senderId}`,
    `welcomed:${senderId}`,
    `welcomed:${pageId}:${senderId}`
  ];
  const seen = new Set();
  for (const k of keys) {
    if (seen.has(k)) continue;
    seen.add(k);
    const v = await upstashGet(k);
    if (v) return k;
  }
  return null;
}

async function sendMessage(senderId, text) {
  try {
    const res = await fetch(`https://graph.facebook.com/v18.0/me/messages?access_token=${PAGE_ACCESS_TOKEN}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipient: { id: senderId }, message: { text } })
    });
    const data = await res.json();
    console.log('SendMessage result:', JSON.stringify(data));
    return data;
  } catch (e) { console.log('SendMessage error:', e.message); }
}

async function getCachedAttachmentId(cacheKey) {
  if (attachmentCache.has(cacheKey)) return attachmentCache.get(cacheKey);
  const val = await upstashGet(cacheKey);
  if (val) {
    attachmentCache.set(cacheKey, val);
    return val;
  }
  return null;
}

async function saveCachedAttachmentId(cacheKey, attachmentId) {
  if (!attachmentId) return;
  attachmentCache.set(cacheKey, attachmentId);
  await upstashSet(cacheKey, attachmentId, IMAGE_CACHE_SECONDS);
}

async function deleteCachedAttachmentId(cacheKey) {
  attachmentCache.delete(cacheKey);
  await upstashDel(cacheKey);
}

async function sendImageByAttachmentId(senderId, attachmentId) {
  const res = await fetch(`https://graph.facebook.com/v18.0/me/messages?access_token=${PAGE_ACCESS_TOKEN}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      recipient: { id: senderId },
      message: { attachment: { type: 'image', payload: { attachment_id: attachmentId } } }
    })
  });
  const data = await res.json();
  if (!data.message_id) throw new Error(JSON.stringify(data));
  return data;
}

async function sendImageByUrl(senderId, imageUrl) {
  const res = await fetch(`https://graph.facebook.com/v18.0/me/messages?access_token=${PAGE_ACCESS_TOKEN}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      recipient: { id: senderId },
      message: { attachment: { type: 'image', payload: { url: imageUrl, is_reusable: true } } }
    })
  });
  const data = await res.json();
  if (!data.message_id) throw new Error(JSON.stringify(data));
  return data;
}

async function sendImage(pageId, senderId, imageUrl, filename) {
  const cacheKey = `img_att:${pageId}:${filename}`;

  // 1. ถ้ามี attachment_id ที่จำไว้ ส่งจากแคชทันที (ไวมากและไม่กิน Bandwidth)
  const cachedId = await getCachedAttachmentId(cacheKey);
  if (cachedId) {
    try {
      const data = await sendImageByAttachmentId(senderId, cachedId);
      console.log(`SendImage Cache OK [${filename}]`);
      return data;
    } catch (e) {
      console.log(`SendImage Cache fail [${filename}]:`, e.message);
      await deleteCachedAttachmentId(cacheKey);
    }
  }

  // 2. ถ้ายังไม่มีในแคช ส่งแบบ URL ตรงๆ ให้ Facebook ดึงจาก GitHub เอง (ไม่โหลดผ่าน Render)
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const data = await sendImageByUrl(senderId, imageUrl);
      if (data.attachment_id) {
        await saveCachedAttachmentId(cacheKey, data.attachment_id);
      }
      console.log(`SendImage URL OK [${attempt}/3] ${filename}`);
      return data;
    } catch (e) {
      console.log(`SendImage URL fail [${attempt}/3] ${filename}:`, e.message);
      if (attempt < 3) await delay(1200);
    }
  }
  return null;
}

async function sendImages(pageId, senderId, images, files) {
  for (let i = 0; i < images.length; i++) {
    await sendImage(pageId, senderId, images[i], files[i]);
    await delay(800);
  }
}

app.get('/', (req, res) => res.send('Bot ทำงานอยู่ครับ'));

app.get('/upstash-test', async (req, res) => {
  try {
    const testKey = 'test:ping';
    const setRes = await fetch(`${UPSTASH_URL}/set/${testKey}/1?EX=60`, { headers: { Authorization: `Bearer ${UPSTASH_TOKEN}` } });
    const setData = await setRes.json();
    const getRes = await fetch(`${UPSTASH_URL}/get/${testKey}`, { headers: { Authorization: `Bearer ${UPSTASH_TOKEN}` } });
    const getData = await getRes.json();
    res.json({ ok: true, set: setData, get: getData, upstash_url_set: !!UPSTASH_URL });
  } catch (e) {
    res.json({ ok: false, error: e.message, upstash_url_set: !!UPSTASH_URL });
  }
});

app.get('/clear-images', async (req, res) => {
  try {
    attachmentCache.clear();
    let cleared = 0;
    if (UPSTASH_URL && UPSTASH_TOKEN) {
      let cursor = 0;
      for (let i = 0; i < 10; i++) {
        const r = await fetch(`${UPSTASH_URL}/scan/${cursor}/match/img_att:*/count/100`, {
          headers: { Authorization: `Bearer ${UPSTASH_TOKEN}` }
        });
        const d = await r.json();
        const nextCursor = d.result?.[0];
        const keys = d.result?.[1] || [];
        for (const k of keys) {
          await upstashDel(k);
          cleared++;
        }
        cursor = parseInt(nextCursor);
        if (cursor === 0) break;
      }
    }
    res.json({ ok: true, cleared, message: 'ล้างแคชรูปทั้งหมดแล้วครับ รอบหน้าบอทจะดึงรูปใหม่จาก GitHub' });
  } catch (e) {
    res.json({ ok: false, error: e.message });
  }
});

app.get('/upstash-check', (req, res) => {
  res.send(`
  <!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>เช็ค Upstash 72 ชม.</title>
  <style>body{font-family:sans-serif;max-width:520px;margin:20px auto;padding:0 16px}input{width:100%;padding:12px;margin:6px 0;font-size:16px;box-sizing:border-box}button{width:100%;padding:14px;font-size:18px;background:#0084ff;color:#fff;border:0;border-radius:10px}.ok{color:green;font-weight:bold}.no{color:red;font-weight:bold}</style></head>
  <body><h2>เช็คจำ 72 ชม. - ผ้าถุง</h2>
  <p>ใส่ Page ID กับ Sender ID ที่เห็นใน Render Logs ตรง <b>Received pageId=...</b></p>
  <input id="pageId" placeholder="Page ID"><input id="senderId" placeholder="Sender ID ของลูกค้า">
  <button onclick="check()">เช็คเลย</button><div id="out" style="margin-top:16px"></div>
  <p><a href="/upstash-list">ดูรายชื่อลูกค้าทั้งหมด ไม่ต้องใส่เลข</a> | <a href="/clear-images">ล้างแคชรูป (ใช้เมื่อเปลี่ยนรูปใน GitHub)</a></p>
  <script>
  async function check(){
    const page=document.getElementById('pageId').value.trim();
    const sender=document.getElementById('senderId').value.trim();
    if(!page||!sender){alert('ใส่ Page ID กับ Sender ID ก่อนครับ');return;}
    document.getElementById('out').innerHTML='กำลังเช็ค...';
    const r=await fetch('/upstash-check-api?page='+encodeURIComponent(page)+'&sender='+encodeURIComponent(sender));
    const d=await r.json();
    let html='<h3 class="'+(d.found?'ok':'no')+'">'+d.summary+'</h3>';
    d.keys.forEach(k=>{ html+='<div><b>'+k.key+'</b><br>'+(k.found?('จำอยู่ เหลือ '+k.ttl_text+' หมดอายุ '+k.expire_at):'ไม่เจอ / หมดแล้ว')+'</div><hr>'; });
    document.getElementById('out').innerHTML=html;
  }
  </script></body></html>`);
});

app.get('/upstash-check-api', async (req, res) => {
  const pageId = req.query.page || '';
  const senderId = req.query.sender || '';
  if (!pageId || !senderId) return res.json({ ok:false, error:'missing page/sender' });
  const keys = [
    `welcomed:${pageId}:${BOT_KEY}:${senderId}`,
    `welcomed:${BOT_KEY}:${senderId}`,
    `welcomed:${senderId}`,
    `welcomed:${pageId}:${senderId}`
  ];
  const seen = new Set(); const out = []; let found=false;
  for (const k of keys) {
    if (seen.has(k)) continue; seen.add(k);
    const v = await upstashGet(k);
    const ttl = v ? await upstashTtl(k) : null;
    let ttl_text='', expire_at='';
    if (ttl!=null && ttl>0) {
      const h=Math.floor(ttl/3600), m=Math.floor((ttl%3600)/60), s=ttl%60;
      ttl_text = h+' ชม. '+m+' นาที '+s+' วิ';
      expire_at = new Date(Date.now()+ttl*1000).toLocaleString('th-TH');
    }
    if (v) found=true;
    out.push({ key:k, found:!!v, ttl, ttl_text, expire_at });
  }
  res.json({ ok:true, found, summary: found ? 'ยังอยู่ใน 72 ชม. บอทจะไม่ส่งซ้ำ' : 'หมด 72 ชม. แล้ว บอทจะส่งรูปใหม่', keys: out });
});

// หน้า List ดูทุกคน ไม่ต้องใส่ Sender ID
app.get('/upstash-list', (req, res) => {
  res.send(`
  <!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>รายชื่อลูกค้า 72 ชม.</title>
  <style>body{font-family:sans-serif;max-width:640px;margin:20px auto;padding:0 16px}button{width:100%;padding:14px;font-size:18px;background:#0084ff;color:#fff;border:0;border-radius:10px}.card{border:1px solid #ddd;padding:12px;border-radius:10px;margin:10px 0}</style></head>
  <body><h2>ลูกค้าที่ยังจำอยู่ (72 ชม.)</h2><button onclick="load()">โหลดรายชื่อ</button><div id="out" style="margin-top:16px">กดโหลดรายชื่อครับ</div>
  <p><a href="/upstash-check">เช็คเป็นรายคนด้วย Page ID + Sender ID</a> | <a href="/clear-images">ล้างแคชรูป</a></p>
  <script>
  async function load(){
    document.getElementById('out').innerHTML='กำลังโหลด...';
    const r=await fetch('/upstash-list-api'); const d=await r.json();
    if(!d.ok){ document.getElementById('out').innerHTML='Error: '+d.error; return; }
    if(d.items.length===0){ document.getElementById('out').innerHTML='ไม่มีลูกค้าที่จำอยู่เลย (หมด 72 ชม. หมดแล้ว)'; return; }
    let html='<p>เจอ '+d.items.length+' คน</p>';
    d.items.forEach(it=>{
      html+='<div class="card"><b>Sender ID:</b> '+it.senderId+'<br><b>Page ID:</b> '+it.pageId+'<br><b>Key:</b> '+it.key+'<br><b>เหลือ:</b> '+it.ttl_text+'<br><b>หมดอายุ:</b> '+it.expire_at+'</div>';
    });
    document.getElementById('out').innerHTML=html;
  }
  load();
  </script></body></html>`);
});

app.get('/upstash-list-api', async (req, res) => {
  try {
    let cursor = 0; let allKeys = [];
    for (let i=0;i<5;i++) {
      const r = await fetch(`${UPSTASH_URL}/scan/${cursor}/match/welcomed:*/count/100`, { headers: { Authorization: `Bearer ${UPSTASH_TOKEN}` } });
      const d = await r.json();
      const nextCursor = d.result?.[0];
      const keys = d.result?.[1] || [];
      allKeys.push(...keys);
      cursor = parseInt(nextCursor);
      if (cursor === 0) break;
    }
    const items = [];
    for (const key of allKeys) {
      if (key === 'test:ping') continue;
      const ttl = await upstashTtl(key);
      if (ttl==null || ttl<=0) continue;
      const parts = key.split(':');
      const senderId = parts[parts.length-1];
      const pageId = parts[1] || '';
      const h=Math.floor(ttl/3600), m=Math.floor((ttl%3600)/60), s=ttl%60;
      items.push({ key, senderId, pageId, ttl, ttl_text: h+' ชม. '+m+' นาที '+s+' วิ', expire_at: new Date(Date.now()+ttl*1000).toLocaleString('th-TH') });
    }
    res.json({ ok:true, items });
  } catch (e) { res.json({ ok:false, error:e.message }); }
});

app.get(['/privacy', '/privacy/'], (req, res) => {
  res.send(`<h1>Privacy Policy - Phathung Bot</h1><p>เราเก็บข้อมูลแชทเพื่อตอบคำถามและจัดส่งสินค้าเท่านั้น</p>`);
});

app.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && token === VERIFY_TOKEN) return res.status(200).send(challenge);
  return res.sendStatus(403);
});

app.post('/webhook', (req, res) => {
  res.sendStatus(200);
  const body = req.body;
  if (body.object !== 'page') return;
  body.entry?.forEach(entry => {
    entry.messaging?.forEach(event => {
      handleEvent(event).catch(e => console.log('handleEvent error:', e.message));
    });
  });
});

async function handleEvent(event) {
  const senderId = event.sender?.id;
  const pageId = event.recipient?.id || 'unknown';
  if (!senderId || senderId === pageId) return;
  if (event.message?.is_echo) return;
  const msg = event.message?.text?.trim() || '';
  const hasAttachment = !!event.message?.attachments?.length;
  const isPostback = !!event.postback;
  const mid = event.message?.mid || event.postback?.mid || event.postback?.title;
  if (mid) {
    if (processedMids.has(mid)) return;
    processedMids.add(mid);
    if (processedMids.size > 500) processedMids.clear();
  }
  if (!msg && !hasAttachment && !isPostback) return;
  console.log(`Received pageId=${pageId} senderId=${senderId} BOT_KEY=${BOT_KEY} :`, msg || (isPostback ? '[กดปุ่ม]' : '[ส่งรูปมา]'));
  try {
    const newKey = `welcomed:${pageId}:${BOT_KEY}:${senderId}`;
    const foundKey = await findWelcomedKey(pageId, senderId);
    if (foundKey) {
      await upstashSet(newKey, '1');
      if (foundKey !== newKey) await upstashSet(foundKey, '1');
      console.log('Already welcomed, refresh 72h from last message - let admin reply');
      return;
    }
    await upstashSet(newKey, '1');
    await sendImages(pageId, senderId, IMAGES, IMAGE_FILES);
    await sendMessage(senderId, MSG1);
    await delay(500);
    await sendImages(pageId, senderId, PANT_IMAGES, PANT_FILES);
    await sendMessage(senderId, MSG_PANT1);
    await delay(500);
    await sendMessage(senderId, MSG_PANT2);
    await delay(500);
    await sendMessage(senderId, MSG_PANT3);
    console.log('Welcome sent, waiting for admin');
  } catch (e) { console.log('handleEvent error:', e.message); }
}

app.listen(PORT, () => console.log(`Bot running on port ${PORT}`));
