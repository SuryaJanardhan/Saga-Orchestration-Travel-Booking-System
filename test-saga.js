const http = require('http');

const ORCHESTRATOR_URL = 'http://localhost:3000';
const FLIGHT_URL = 'http://localhost:3001';
const HOTEL_URL = 'http://localhost:3002';
const CAR_URL = 'http://localhost:3003';
const PAYMENT_URL = 'http://localhost:3004';

function request(url, options = {}, body = null) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(url);
    const reqOptions = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port,
      path: parsedUrl.pathname + parsedUrl.search,
      method: options.method || 'GET',
      headers: options.headers || {},
      timeout: options.timeout || 40000,
    };

    const req = http.request(reqOptions, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        let json = null;
        try {
          if (data) json = JSON.parse(data);
        } catch (e) {
          json = data;
        }
        resolve({ status: res.statusCode, headers: res.headers, body: json });
      });
    });

    req.on('error', (err) => reject(err));
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Request timed out'));
    });

    if (body) {
      req.write(typeof body === 'object' ? JSON.stringify(body) : body);
    }
    req.end();
  });
}

async function runTests() {
  console.log('====================================================');
  console.log(' SAGA ORCHESTRATOR COMPREHENSIVE INTEGRATION SUITE ');
  console.log('====================================================\n');

  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      console.log(`[TEST] ${name}...`);
      await fn();
      console.log(`  └─ STATUS: PASS ✅\n`);
      passed++;
    } catch (err) {
      console.error(`  └─ STATUS: FAIL ❌ (${err.message})\n`);
      failed++;
    }
  }

  // 1. Health Checks
  await test('Requirement 1 & Health Checks for all 6 Services', async () => {
    const orchHealth = await request(`${ORCHESTRATOR_URL}/health`);
    if (orchHealth.status !== 200 || orchHealth.body.status !== 'healthy') throw new Error('Orchestrator unhealthy');

    const flightHealth = await request(`${FLIGHT_URL}/health`);
    if (flightHealth.status !== 200) throw new Error('Flight service unhealthy');

    const hotelHealth = await request(`${HOTEL_URL}/health`);
    if (hotelHealth.status !== 200) throw new Error('Hotel service unhealthy');

    const carHealth = await request(`${CAR_URL}/health`);
    if (carHealth.status !== 200) throw new Error('Car service unhealthy');

    const paymentHealth = await request(`${PAYMENT_URL}/health`);
    if (paymentHealth.status !== 200) throw new Error('Payment service unhealthy');
  });

  // 2. Participant APIs
  await test('Requirement 4: Participant Service REST Contracts', async () => {
    // Flight POST /reservations
    const flightRes = await request(`${FLIGHT_URL}/reservations`, { method: 'POST', headers: { 'Content-Type': 'application/json' } }, {});
    if (flightRes.status !== 201 || !flightRes.body.reservationId) throw new Error('Flight POST failed');

    // Flight DELETE /reservations/:id
    const flightDel = await request(`${FLIGHT_URL}/reservations/${flightRes.body.reservationId}`, { method: 'DELETE' });
    if (flightDel.status !== 204) throw new Error('Flight DELETE failed');

    // Payment POST /payments
    const payRes = await request(`${PAYMENT_URL}/payments`, { method: 'POST', headers: { 'Content-Type': 'application/json' } }, {});
    if (payRes.status !== 201 || !payRes.body.paymentId) throw new Error('Payment POST failed');

    // Payment POST /refunds
    const payRefund = await request(`${PAYMENT_URL}/refunds`, { method: 'POST', headers: { 'Content-Type': 'application/json' } }, { paymentId: payRes.body.paymentId });
    if (payRefund.status !== 201) throw new Error('Payment POST /refunds failed');
  });

  // 3. Successful Booking Saga
  let successfulSagaId = null;
  await test('Requirement 5: Successful Booking Saga (POST /bookings)', async () => {
    const res = await request(`${ORCHESTRATOR_URL}/bookings`, { method: 'POST', headers: { 'Content-Type': 'application/json' } }, { userId: 'user-integration-1' });
    if (res.status !== 201 || !res.body.sagaId || res.body.status !== 'STARTED') throw new Error('POST /bookings failure');
    successfulSagaId = res.body.sagaId;
  });

  // 4. Saga Status Retrieval
  await test('Requirement 7: Get Saga Status (GET /bookings/:sagaId)', async () => {
    if (!successfulSagaId) throw new Error('No sagaId to query');
    const res = await request(`${ORCHESTRATOR_URL}/bookings/${successfulSagaId}`);
    if (res.status !== 200 || res.body.status !== 'COMPLETED') throw new Error('Saga status not COMPLETED');
    const { steps } = res.body;
    if (!steps.flightReservationId || !steps.hotelReservationId || !steps.carReservationId || !steps.paymentId) {
      throw new Error('Missing reservation IDs in steps response');
    }
  });

  // 5. Audit Log Retrieval
  await test('Requirement 8: View Saga Audit Log (GET /sagas/:sagaId/log)', async () => {
    if (!successfulSagaId) throw new Error('No sagaId to query');
    const res = await request(`${ORCHESTRATOR_URL}/sagas/${successfulSagaId}/log`);
    if (res.status !== 200 || !Array.isArray(res.body.logs)) throw new Error('Failed to retrieve logs');
    if (res.body.logs.length !== 8) throw new Error(`Expected 8 log steps, got ${res.body.logs.length}`);
  });

  // 6. Failure Handling & Reverse Compensation
  let failedSagaId = null;
  await test('Requirement 6: Failure & Compensation Rollback (failAt: hotel)', async () => {
    const res = await request(`${ORCHESTRATOR_URL}/bookings`, { method: 'POST', headers: { 'Content-Type': 'application/json' } }, { userId: 'user-integration-2', failAt: 'hotel' });
    if (res.status !== 500 || res.body.status !== 'FAILED') throw new Error('Expected 500 FAILED status');
    failedSagaId = res.body.sagaId;

    const logRes = await request(`${ORCHESTRATOR_URL}/sagas/${failedSagaId}/log`);
    const logs = logRes.body.logs;
    const compensateFlight = logs.find((l) => l.stepName === 'COMPENSATE_FLIGHT' && l.status === 'COMPLETED');
    if (!compensateFlight) throw new Error('Flight compensation step missing in log');
  });

  // 7. Timeout Handling & Compensation
  await test('Requirement 9: Network Timeout & Rollback (delayAt: car)', async () => {
    const startTime = Date.now();
    const res = await request(`${ORCHESTRATOR_URL}/bookings`, { method: 'POST', headers: { 'Content-Type': 'application/json' } }, { userId: 'user-integration-3', delayAt: 'car' });
    const durationSec = (Date.now() - startTime) / 1000;

    if (res.status !== 500 || res.body.status !== 'FAILED') throw new Error('Expected 500 FAILED response on timeout');
    if (durationSec < 28 || durationSec > 34) throw new Error(`Expected duration ~30s, got ${durationSec}s`);

    const logRes = await request(`${ORCHESTRATOR_URL}/sagas/${res.body.sagaId}/log`);
    const logs = logRes.body.logs;
    const compHotel = logs.find((l) => l.stepName === 'COMPENSATE_HOTEL' && l.status === 'COMPLETED');
    const compFlight = logs.find((l) => l.stepName === 'COMPENSATE_FLIGHT' && l.status === 'COMPLETED');
    if (!compHotel || !compFlight) throw new Error('Missing compensations for Hotel/Flight after timeout');
  });

  console.log('====================================================');
  console.log(` SUMMARY: ${passed} Passed, ${failed} Failed`);
  console.log('====================================================');

  if (failed > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error('Unhandled test execution error:', err);
  process.exit(1);
});
