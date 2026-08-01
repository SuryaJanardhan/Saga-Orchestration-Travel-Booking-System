const express = require('express');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

const reservations = new Map();

app.get('/health', (req, res) => {
  res.status(200).json({ status: 'healthy', service: 'hotel-service' });
});

app.post('/reservations', async (req, res) => {
  const { failAt, delayAt } = req.body || {};

  if (delayAt && String(delayAt).toLowerCase() === 'hotel') {
    console.log('[Hotel Service] Simulating delay of 35 seconds...');
    await new Promise((resolve) => setTimeout(resolve, 35000));
  }

  if (failAt && String(failAt).toLowerCase() === 'hotel') {
    console.log('[Hotel Service] Simulating failure as requested');
    return res.status(500).json({ error: 'Simulated hotel failure' });
  }

  const reservationId = crypto.randomUUID();
  reservations.set(reservationId, {
    status: 'CONFIRMED',
    details: req.body,
    createdAt: new Date().toISOString(),
  });

  console.log(`[Hotel Service] Reservation created: ${reservationId}`);
  return res.status(201).json({ reservationId });
});

app.delete('/reservations/:reservationId', (req, res) => {
  const { reservationId } = req.params;
  if (reservations.has(reservationId)) {
    reservations.delete(reservationId);
    console.log(`[Hotel Service] Reservation cancelled/compensated: ${reservationId}`);
  } else {
    console.log(`[Hotel Service] Reservation to compensate not found (or already deleted): ${reservationId}`);
  }
  return res.status(204).send();
});

app.listen(PORT, () => {
  console.log(`Hotel Service running on port ${PORT}`);
});
