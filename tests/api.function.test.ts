import test from 'node:test';
import assert from 'node:assert/strict';
import apiHandler from '../netlify/functions/api';

test('Netlify Serverless Function handles /api/bridge/state, server-side PIN 123456 login, protected routes, ESP32 ingest, and PRD download', async () => {
  // 1. Public state returns serverless mode
  const stateRes = await apiHandler(new Request('https://example.netlify.app/api/bridge/state'));
  assert.equal(stateRes.status, 200);
  const stateJson = (await stateRes.json()) as { ok: boolean; mode: string; data: { status: string } };
  assert.equal(stateJson.ok, true);
  assert.equal(stateJson.mode, 'serverless');
  assert.equal(stateJson.data.status, 'AMAN');

  // 2. Protected operator route rejects missing Bearer token with 401
  const unauthRes = await apiHandler(
    new Request('https://example.netlify.app/api/operator/emergency', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Unauthorized attempt' }),
    })
  );
  assert.equal(unauthRes.status, 401);

  // 3. Sensor ingest rejects missing/invalid x-api-key with 401
  const badKeyRes = await apiHandler(
    new Request('https://example.netlify.app/api/sensor/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': 'wrong-key' },
      body: JSON.stringify({ device_id: 'ESP32-02', deflection_mm: 12.4, vibration_g: 0.07 }),
    })
  );
  assert.equal(badKeyRes.status, 401);

  // 4. Operator login rejects wrong PIN (401) and accepts dummy PIN 123456 with HMAC token
  const wrongPinRes = await apiHandler(
    new Request('https://example.netlify.app/api/operator/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '000000', initials: 'AR' }),
    })
  );
  assert.equal(wrongPinRes.status, 401);

  const loginRes = await apiHandler(
    new Request('https://example.netlify.app/api/operator/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '123456', initials: 'AR' }),
    })
  );
  assert.equal(loginRes.status, 200);
  const loginJson = (await loginRes.json()) as { ok: boolean; token: string; initials: string };
  assert.equal(loginJson.ok, true);
  assert.equal(loginJson.initials, 'AR');
  assert.ok(loginJson.token.includes('.'));

  // 5. Authenticated operator can fetch ESP32 guide and use activeApiKey to ingest sensor reading
  const guideRes = await apiHandler(
    new Request('https://example.netlify.app/api/operator/esp32-guide', {
      headers: { Authorization: `Bearer ${loginJson.token}` },
    })
  );
  assert.equal(guideRes.status, 200);
  const guideJson = (await guideRes.json()) as { ok: boolean; activeApiKey: string };
  assert.ok(guideJson.activeApiKey.length >= 16);

  const ingestRes = await apiHandler(
    new Request('https://example.netlify.app/api/sensor/ingest', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': guideJson.activeApiKey,
      },
      body: JSON.stringify({
        device_id: 'ESP32-02',
        timestamp: new Date().toISOString(),
        deflection_mm: 12.4,
        vibration_g: 0.07,
        natural_freq_hz: 3.45,
        fft: [{ freq: 3.45, amp: 0.052 }],
      }),
    })
  );
  assert.equal(ingestRes.status, 200);
  const ingestJson = (await ingestRes.json()) as { ok: boolean; status: string };
  assert.equal(ingestJson.ok, true);
  assert.equal(ingestJson.status, 'AMAN');

  // 6. PRD download works serverlessly
  const prdRes = await apiHandler(
    new Request('https://example.netlify.app/api/prd/download?format=md')
  );
  assert.equal(prdRes.status, 200);
  const prdText = await prdRes.text();
  assert.ok(prdText.includes('Smart Bridge Monitoring'));
});
