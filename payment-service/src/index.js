const express = require('express');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

const payments = new Map();

app.get('/health', (req, res) => {
  res.status(200).json({ status: 'healthy', service: 'payment-service' });
});

app.post('/payments', async (req, res) => {
  const { failAt, delayAt } = req.body || {};

  if (delayAt && String(delayAt).toLowerCase() === 'payment') {
    console.log('[Payment Service] Simulating delay of 35 seconds...');
    await new Promise((resolve) => setTimeout(resolve, 35000));
  }

  if (failAt && String(failAt).toLowerCase() === 'payment') {
    console.log('[Payment Service] Simulating failure as requested');
    return res.status(500).json({ error: 'Simulated payment failure' });
  }

  const paymentId = crypto.randomUUID();
  payments.set(paymentId, {
    status: 'COMPLETED',
    details: req.body,
    createdAt: new Date().toISOString(),
  });

  console.log(`[Payment Service] Payment processed: ${paymentId}`);
  return res.status(201).json({ paymentId });
});

app.post('/refunds', (req, res) => {
  const { paymentId } = req.body || {};
  if (paymentId && payments.has(paymentId)) {
    payments.delete(paymentId);
    console.log(`[Payment Service] Refund issued for payment: ${paymentId}`);
  } else {
    console.log(`[Payment Service] Refund requested for unknown or already refunded payment: ${paymentId}`);
  }
  return res.status(201).json({ status: 'REFUNDED', paymentId });
});

app.listen(PORT, () => {
  console.log(`Payment Service running on port ${PORT}`);
});
