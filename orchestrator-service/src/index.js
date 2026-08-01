const express = require('express');
const crypto = require('crypto');
const { Pool } = require('pg');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgresql://saga_user:saga_password@db:5432/saga_db',
});

const FLIGHT_SERVICE_URL = process.env.FLIGHT_SERVICE_URL || 'http://flight_service:3000';
const HOTEL_SERVICE_URL = process.env.HOTEL_SERVICE_URL || 'http://hotel_service:3000';
const CAR_SERVICE_URL = process.env.CAR_SERVICE_URL || 'http://car_service:3000';
const PAYMENT_SERVICE_URL = process.env.PAYMENT_SERVICE_URL || 'http://payment_service:3000';

const REQUEST_TIMEOUT_MS = 30000;

async function logSagaStep(sagaId, stepName, status, details = null) {
  try {
    await pool.query(
      `INSERT INTO saga_logs (saga_id, step_name, status, details, created_at)
       VALUES ($1, $2, $3, $4, NOW())`,
      [sagaId, stepName, status, details]
    );
  } catch (err) {
    console.error(`[Orchestrator] Error writing log entry for ${sagaId} / ${stepName}:`, err.message);
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    return response;
  } finally {
    clearTimeout(timeoutId);
  }
}

app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.status(200).json({ status: 'healthy', service: 'orchestrator-service', database: 'connected' });
  } catch (err) {
    res.status(500).json({ status: 'unhealthy', error: err.message });
  }
});

app.post('/bookings', async (req, res) => {
  const sagaId = crypto.randomUUID();
  const bookingData = req.body || {};

  let flightReservationId = null;
  let hotelReservationId = null;
  let carReservationId = null;
  let paymentId = null;

  try {
    await pool.query(
      `INSERT INTO sagas (saga_id, status, current_step, created_at, updated_at)
       VALUES ($1, 'STARTED', 'STARTED', NOW(), NOW())`,
      [sagaId]
    );

    // Step 1: Flight Reservation
    await logSagaStep(sagaId, 'RESERVE_FLIGHT', 'STARTED');
    let flightRes;
    try {
      flightRes = await fetchWithTimeout(`${FLIGHT_SERVICE_URL}/reservations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bookingData),
      });
    } catch (err) {
      throw { step: 'FLIGHT', error: err.name === 'AbortError' ? 'Flight service request timed out' : err.message };
    }

    if (!flightRes.ok) {
      const errBody = await flightRes.json().catch(() => ({}));
      throw { step: 'FLIGHT', error: errBody.error || `Flight service returned HTTP ${flightRes.status}` };
    }

    const flightData = await flightRes.json();
    flightReservationId = flightData.reservationId;
    await logSagaStep(sagaId, 'RESERVE_FLIGHT', 'COMPLETED');
    await pool.query(
      `UPDATE sagas SET current_step = 'RESERVE_FLIGHT', flight_reservation_id = $2, updated_at = NOW() WHERE saga_id = $1`,
      [sagaId, flightReservationId]
    );

    // Step 2: Hotel Reservation
    await logSagaStep(sagaId, 'RESERVE_HOTEL', 'STARTED');
    let hotelRes;
    try {
      hotelRes = await fetchWithTimeout(`${HOTEL_SERVICE_URL}/reservations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bookingData),
      });
    } catch (err) {
      throw { step: 'HOTEL', error: err.name === 'AbortError' ? 'Hotel service request timed out' : err.message };
    }

    if (!hotelRes.ok) {
      const errBody = await hotelRes.json().catch(() => ({}));
      throw { step: 'HOTEL', error: errBody.error || `Hotel service returned HTTP ${hotelRes.status}` };
    }

    const hotelData = await hotelRes.json();
    hotelReservationId = hotelData.reservationId;
    await logSagaStep(sagaId, 'RESERVE_HOTEL', 'COMPLETED');
    await pool.query(
      `UPDATE sagas SET current_step = 'RESERVE_HOTEL', hotel_reservation_id = $2, updated_at = NOW() WHERE saga_id = $1`,
      [sagaId, hotelReservationId]
    );

    // Step 3: Car Reservation
    await logSagaStep(sagaId, 'RESERVE_CAR', 'STARTED');
    let carRes;
    try {
      carRes = await fetchWithTimeout(`${CAR_SERVICE_URL}/reservations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bookingData),
      });
    } catch (err) {
      throw { step: 'CAR', error: err.name === 'AbortError' ? 'Car service request timed out' : err.message };
    }

    if (!carRes.ok) {
      const errBody = await carRes.json().catch(() => ({}));
      throw { step: 'CAR', error: errBody.error || `Car service returned HTTP ${carRes.status}` };
    }

    const carData = await carRes.json();
    carReservationId = carData.reservationId;
    await logSagaStep(sagaId, 'RESERVE_CAR', 'COMPLETED');
    await pool.query(
      `UPDATE sagas SET current_step = 'RESERVE_CAR', car_reservation_id = $2, updated_at = NOW() WHERE saga_id = $1`,
      [sagaId, carReservationId]
    );

    // Step 4: Payment Processing
    await logSagaStep(sagaId, 'PROCESS_PAYMENT', 'STARTED');
    let paymentRes;
    try {
      paymentRes = await fetchWithTimeout(`${PAYMENT_SERVICE_URL}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bookingData),
      });
    } catch (err) {
      throw { step: 'PAYMENT', error: err.name === 'AbortError' ? 'Payment service request timed out' : err.message };
    }

    if (!paymentRes.ok) {
      const errBody = await paymentRes.json().catch(() => ({}));
      throw { step: 'PAYMENT', error: errBody.error || `Payment service returned HTTP ${paymentRes.status}` };
    }

    const paymentData = await paymentRes.json();
    paymentId = paymentData.paymentId;
    await logSagaStep(sagaId, 'PROCESS_PAYMENT', 'COMPLETED');
    await pool.query(
      `UPDATE sagas SET status = 'COMPLETED', current_step = 'PROCESS_PAYMENT', payment_id = $2, updated_at = NOW() WHERE saga_id = $1`,
      [sagaId, paymentId]
    );

    return res.status(201).json({
      sagaId,
      status: 'STARTED',
    });

  } catch (failure) {
    const failedStep = failure.step || 'UNKNOWN';
    const errorMessage = failure.error || 'Unknown saga execution failure';
    console.error(`[Orchestrator] Saga ${sagaId} failed at ${failedStep}:`, errorMessage);

    const stepLogName = failedStep === 'FLIGHT' ? 'RESERVE_FLIGHT' :
                        failedStep === 'HOTEL' ? 'RESERVE_HOTEL' :
                        failedStep === 'CAR' ? 'RESERVE_CAR' : 'PROCESS_PAYMENT';

    await logSagaStep(sagaId, stepLogName, 'FAILED', errorMessage);

    // Execute Compensations in strict reverse order of completion
    if (carReservationId) {
      await logSagaStep(sagaId, 'COMPENSATE_CAR', 'STARTED');
      try {
        await fetchWithTimeout(`${CAR_SERVICE_URL}/reservations/${carReservationId}`, { method: 'DELETE' });
        await logSagaStep(sagaId, 'COMPENSATE_CAR', 'COMPLETED');
      } catch (err) {
        await logSagaStep(sagaId, 'COMPENSATE_CAR', 'FAILED', err.message);
      }
    }

    if (hotelReservationId) {
      await logSagaStep(sagaId, 'COMPENSATE_HOTEL', 'STARTED');
      try {
        await fetchWithTimeout(`${HOTEL_SERVICE_URL}/reservations/${hotelReservationId}`, { method: 'DELETE' });
        await logSagaStep(sagaId, 'COMPENSATE_HOTEL', 'COMPLETED');
      } catch (err) {
        await logSagaStep(sagaId, 'COMPENSATE_HOTEL', 'FAILED', err.message);
      }
    }

    if (flightReservationId) {
      await logSagaStep(sagaId, 'COMPENSATE_FLIGHT', 'STARTED');
      try {
        await fetchWithTimeout(`${FLIGHT_SERVICE_URL}/reservations/${flightReservationId}`, { method: 'DELETE' });
        await logSagaStep(sagaId, 'COMPENSATE_FLIGHT', 'COMPLETED');
      } catch (err) {
        await logSagaStep(sagaId, 'COMPENSATE_FLIGHT', 'FAILED', err.message);
      }
    }

    await pool.query(
      `UPDATE sagas SET status = 'FAILED', current_step = $2, error_message = $3, updated_at = NOW() WHERE saga_id = $1`,
      [sagaId, stepLogName, errorMessage]
    );

    const formattedStepName = failedStep === 'FLIGHT' ? 'FLIGHT_RESERVATION' :
                              failedStep === 'HOTEL' ? 'HOTEL_RESERVATION' :
                              failedStep === 'CAR' ? 'CAR_RESERVATION' : 'PROCESS_PAYMENT';

    return res.status(500).json({
      sagaId,
      status: 'FAILED',
      error: `Failed at ${formattedStepName} step`,
    });
  }
});

app.get('/bookings/:sagaId', async (req, res) => {
  const { sagaId } = req.params;
  try {
    const result = await pool.query('SELECT * FROM sagas WHERE saga_id = $1', [sagaId]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Saga instance not found' });
    }

    const row = result.rows[0];
    return res.status(200).json({
      sagaId: row.saga_id,
      status: row.status,
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
      steps: {
        flightReservationId: row.flight_reservation_id || null,
        hotelReservationId: row.hotel_reservation_id || null,
        carReservationId: row.car_reservation_id || null,
        paymentId: row.payment_id || null,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/sagas/:sagaId/log', async (req, res) => {
  const { sagaId } = req.params;
  try {
    const result = await pool.query(
      'SELECT step_name, status, created_at FROM saga_logs WHERE saga_id = $1 ORDER BY log_id ASC',
      [sagaId]
    );

    return res.status(200).json({
      sagaId,
      logs: result.rows.map((row) => ({
        stepName: row.step_name,
        status: row.status,
        timestamp: new Date(row.created_at).toISOString(),
      })),
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`Booking Orchestrator Service running on port ${PORT}`);
});
