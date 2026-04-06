const express = require('express');
const cors = require('cors');
const fetch = require('node-fetch');
const webpush = require('web-push');

const app = express();
app.use(cors());
app.use(express.json());

const VAPID_PUBLIC = process.env.VAPID_PUBLIC_KEY || '';
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY || '';
const VAPID_EMAIL = 'mailto:livecointrack@example.com';

if (VAPID_PUBLIC && VAPID_PRIVATE) {
  webpush.setVapidDetails(VAPID_EMAIL, VAPID_PUBLIC, VAPID_PRIVATE);
}

let subscriptions = [];
let lastPrices = {};
const ALERT_THRESHOLD = 5;

app.post('/subscribe', (req, res) => {
  const sub = req.body;
  if (!sub || !sub.endpoint) return res.status(400).json({ error: 'Invalid subscription' });
  const exists = subscriptions.find(s => s.endpoint === sub.endpoint);
  if (!exists) {
    subscriptions.push(sub);
    console.log(`[구독] 새 구독자 추가. 총 ${subscriptions.length}명`);
  }
  res.json({ success: true, total: subscriptions.length });
});

app.post('/unsubscribe', (req, res) => {
  const sub = req.body;
  subscriptions = subscriptions.filter(s => s.endpoint !== sub.endpoint);
  res.json({ success: true });
});

app.get('/vapid-key', (req, res) => {
  res.json({ key: VAPID_PUBLIC });
});

app.get('/status', (req, res) => {
  res.json({
    subscribers: subscriptions.length,
    lastPrices,
    threshold: ALERT_THRESHOLD,
    uptime: process.uptime()
  });
});

async function sendNotification(title, body, icon) {
  const payload = JSON.stringify({
    title,
    body,
    icon: icon || 'https://livecointrack.netlify.app/favicon.ico',
    url: 'https://livecointrack.netlify.app'
  });

  const failed = [];
  for (const sub of subscriptions) {
    try {
      await webpush.sendNotification(sub, payload);
    } catch (err) {
      if (err.statusCode === 410 || err.statusCode === 404) {
        failed.push(sub.endpoint);
      }
    }
  }
  subscriptions = subscriptions.filter(s => !failed.includes(s.endpoint));
}

async function checkPrices() {
  try {
    const coins = 'bitcoin,ethereum,solana,ripple,dogecoin';
    const url = `https://api.coingecko.com/api/v3/simple/price?ids=${coins}&vs_currency=usd&include_24hr_change=true`;
    const res = await fetch(url);
    const data = await res.json();

    for (const [id, info] of Object.entries(data)) {
      const price = info.usd;
      const change = info.usd_24h_change || 0;
      const name = id.charAt(0).toUpperCase() + id.slice(1);
      const prevPrice = lastPrices[id]?.price;

      if (Math.abs(change) >= ALERT_THRESHOLD && subscriptions.length > 0) {
        const direction = change > 0 ? '📈 상승' : '📉 하락';
        const sign = change > 0 ? '+' : '';
        await sendNotification(
          `${name} ${direction} 알림!`,
          `현재가: $${price.toLocaleString()} (${sign}${change.toFixed(2)}%)`
        );
      }

      if (prevPrice) {
        const shortChange = ((price - prevPrice) / prevPrice) * 100;
        if (Math.abs(shortChange) >= 2 && subscriptions.length > 0) {
          const dir = shortChange > 0 ? '🚀 급등' : '🔻 급락';
          await sendNotification(
            `${name} ${dir}!`,
            `$${prevPrice.toLocaleString()} → $${price.toLocaleString()} (${shortChange > 0 ? '+' : ''}${shortChange.toFixed(2)}%)`
          );
        }
      }

      lastPrices[id] = { price, change, time: Date.now() };
    }

    console.log(`[체크] ${new Date().toLocaleTimeString()} | BTC: $${data.bitcoin?.usd} | 구독자: ${subscriptions.length}명`);
  } catch (err) {
    console.error('[에러]', err.message);
  }
}

setInterval(checkPrices, 60000);
checkPrices();

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`[서버] LiveCoinTrack 서버 시작 - 포트 ${PORT}`);
});
