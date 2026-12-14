const express = require('express');
const app = express();
app.use(express.json());

const PAGE_ACCESS_TOKEN = process.env.PAGE_ACCESS_TOKEN;
const VERIFY_TOKEN = process.env.VERIFY_TOKEN || 'MyBotToken2024';
const UPSTASH_URL = process.env.UPSTASH_REDIS_REST_URL;
const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const PORT = process.env.PORT || 10000;
const MEMORY_SECONDS = 259200; // 72 ชม. นับจากข้อความล่าสุดของลูกค้า
const BOT_KEY = process.env.BOT_KEY || ''; // เพจผ้าถุงไม่ต้องใส่ เพจที่ 2 ใส่ชื่อเพจ เช่น pajama

const processedMids = new Set();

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

// รูปผ้าถุง 10 รูป - ใช้ชื่อไฟล์เดิมทั้งหมด ไม่เปลี่ยนชื่อ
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

// รูป กางเกง 5 รูป
const PANT_FILES = [
  'pant1.jpg',
  'pant2.jpg',
  'pant3.jpg',
  'pant4.jpg',
  'pant5.jpg'
];
const PANT_IMAGES = PANT_FILES.map(f => `https://raw.githubusercontent.com/TonyEthan/facebook-bot-phathung/main/${f}`);

function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

async function upstashGet(key) {
  try {
    const res = await fetch(`${UPSTASH_URL}/get/${encodeURIComponent(key)}`, {
      headers: { Authorization: `Bearer ${UPSTASH_TOKEN}` }
    });
    const data = await res.json();
    return data.result;
  } catch (e) { console.log('Upstash get error:', e.message); return null; }
}

async function upstashSet(key, value) {
  try {
    await fetch(`${UPSTASH_URL}/set/${encodeURIComponent(key)}/${value}?EX=${MEMORY_SECONDS}`, {
      headers: { Authorization: `Bearer ${UPSTASH_TOKEN}` }
    });
  } catch (e) { console.log('Upstash set error:', e.message); }
}

// เช็คทั้ง key เก่าและ key ใหม่ กันลูกค้าเก่าหลุดตอนเปลี่ยนรูปแบบ key
async function findWelcomedKey(pageId, senderId) {
  const keys = [
    `welcomed:${pageId}:${BOT_KEY}:${senderId}`, // แบบใหม่
    `welcomed:${BOT_KEY}:${senderId}`, // แบบเก่า มี BOT_KEY ไม่มี pageId
    `welcomed:${senderId}`, // แบบเก่าสุด
    `welcomed:${pageId}:${senderId}` // กันกรณี BOT_KEY ว่างแล้วมี : เกิน
  ];
  const seen = new Set();
  for (const k of keys) {
    if (seen.has(k)) continue;
    seen.add(k);
    const v = await upstashGet(k);
    if (v) {
      console.log(`Found welcomed in old/new key: ${k}`);
      return k;
    }
  }
  return null;
}

async function sendMessage(senderId, text) {
  try {
    const res = await fetch(`https://graph.facebook.com/v18.0/me/messages?access_token=${PAGE_ACCESS_TOKEN}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipient: { id: senderId }, message: { text: text } })
    });
    const data = await res.json();
    console.log('SendMessage result:', JSON.stringify(data));
    return data;
  } catch (e) { console.log('SendMessage error:', e.message); }
}

// บอทโหลดรูปเอง แล้วอัพโหลดตรงให้ 【entity-Facebook¦canonical_name=Facebook】 ไม่ให้ 【entity-Facebook¦canonical_name=Facebook】 ไปโหลดจาก 【entity-GitHub¦canonical_name=GitHub】 เอง - ใช้ชื่อไฟล์เดิมได้เลย
async function uploadImageAttachment(imageUrl, filename) {
  console.log(`Downloading: ${filename}`);
  const imgRes = await fetch(imageUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!imgRes.ok) throw new Error(`download failed ${imgRes.status} for ${filename}`);
  const contentType = imgRes.headers.get('content-type') || 'image/jpeg';
  const arrayBuf = await imgRes.arrayBuffer();
  console.log(`Downloaded: ${filename} type=${contentType} size=${arrayBuf.byteLength} bytes`);

  const form = new FormData();
  form.append('message', JSON.stringify({ attachment: { type: 'image', payload: { is_reusable: true } } }));
  form.append('filedata', new Blob([arrayBuf], { type: contentType }), filename);

  const upRes = await fetch(`https://graph.facebook.com/v18.0/me/message_attachments?access_token=${PAGE_ACCESS_TOKEN}`, {
    method: 'POST',
    body: form
  });
  const upData = await upRes.json();
  if (!upData.attachment_id) throw new Error(`upload failed for ${filename} ${JSON.stringify(upData)}`);
  return upData.attachment_id;
}

async function sendImage(senderId, imageUrl, filename) {
  console.log(`Sending image: ${filename}`);
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const attachment_id = await uploadImageAttachment(imageUrl, filename);
      const res = await fetch(`https://graph.facebook.com/v18.0/me/messages?access_token=${PAGE_ACCESS_TOKEN}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipient: { id: senderId }, message: { attachment: { type: 'image', payload: { attachment_id } } } })
      });
      const data = await res.json();
      console.log(`SendImage OK: ${filename}`, JSON.stringify(data));
      if (data.message_id) return data;
      throw new Error(JSON.stringify(data));
    } catch (e) {
      console.log(`SendImage fail [${attempt}/2] ${filename}:`, e.message);
      if (attempt < 2) await delay(1000);
    }
  }
  return null;
}

async function sendImages(senderId, images, files) {
  for (let i = 0; i < images.length; i++) {
    await sendImage(senderId, images[i], files[i]);
    await delay(800);
  }
}

app.get('/', (req, res) => res.send('Bot ทำงานอยู่ครับ'));

app.get(['/privacy', '/privacy/'], (req, res) => {
  res.send(`
    <h1>Privacy Policy - Phathung Bot</h1>
    <p>เราเก็บข้อมูลแชท เช่น ชื่อ และข้อความ เพื่อใช้ตอบคำถามและจัดส่งสินค้าเท่านั้น ไม่ขายข้อมูลให้ใคร</p>
    <h2>การลบข้อมูล / Data Deletion</h2>
    <p>หากต้องการลบข้อมูลแชททั้งหมด สามารถทำได้ 2 วิธี:</p>
    <p>1. ทัก inbox มาที่เพจ แล้วพิมพ์ว่า ขอลบข้อมูล</p>
    <p>2. ส่งอีเมลมาที่ tonyethanroiet@outlook.co.th โดยระบุ Facebook ID ของคุณ</p>
    <p>เราจะลบข้อมูลของคุณภายใน 7 วัน และแจ้งกลับเมื่อลบเสร็จ</p>
  `);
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
  if (!senderId) return;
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
  console.log(`Received pageId=${pageId} BOT_KEY=${BOT_KEY} :`, msg || (isPostback ? '[กดปุ่ม]' : '[ส่งรูปมา]'));

  try {
    // จำ 72 ชม. นับจากข้อความล่าสุด แยกตามเพจ + เช็ค key เก่าด้วย
    const newKey = `welcomed:${pageId}:${BOT_KEY}:${senderId}`;
    const foundKey = await findWelcomedKey(pageId, senderId);
    if (foundKey) {
      // เคยส่งแล้ว ต่อเวลา 72 ชม. ใหม่ทุกครั้งที่ลูกค้าพิมพ์ แล้วปล่อยให้แอดมินตอบ
      await upstashSet(newKey, '1');
      if (foundKey !== newKey) await upstashSet(foundKey, '1'); // ต่อเวลาให้ key เก่าด้วย
      console.log('Already welcomed, refresh 72h from last message - let admin reply');
      return;
    }

    await upstashSet(newKey, '1');

    // ชุดที่ 1 : ผ้าถุง
    await sendImages(senderId, IMAGES, IMAGE_FILES);
    await sendMessage(senderId, MSG1);
    await delay(500);

    // ชุดที่ 2 : กางเกง ส่ง 3 ก้อน
    await sendImages(senderId, PANT_IMAGES, PANT_FILES);
    await sendMessage(senderId, MSG_PANT1);
    await delay(500);
    await sendMessage(senderId, MSG_PANT2);
    await delay(500);
    await sendMessage(senderId, MSG_PANT3);

    console.log('Welcome sent, waiting for admin');
  } catch (e) {
    console.log('handleEvent error:', e.message);
  }
}

app.listen(PORT, () => console.log(`Bot running on port ${PORT}`));
