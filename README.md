# Saga Orchestration Travel Booking System

A distributed multi-service travel booking ecosystem implementing the **Saga Pattern (Orchestration-based)** with Node.js, Express, PostgreSQL, and Docker Compose.

## Architecture

The system consists of 6 containerized services:
1. **`db`**: PostgreSQL 15 database storing `sagas` and `saga_logs`.
2. **`orchestrator`**: Central transaction coordinator managing Saga state machine and compensations.
3. **`flight_service`**: Manages flight reservations (`POST /reservations`, `DELETE /reservations/:id`).
4. **`hotel_service`**: Manages hotel reservations (`POST /reservations`, `DELETE /reservations/:id`).
5. **`car_service`**: Manages car rental reservations (`POST /reservations`, `DELETE /reservations/:id`).
6. **`payment_service`**: Processes payments (`POST /payments`, `POST /refunds`).

---

## Getting Started

### Prerequisites
- Docker Engine & Docker Compose (v2+)

### Running the Ecosystem

To start all services with healthcheck ordering:

```bash
docker compose up --build -d
```

Check service status and health:

```bash
docker compose ps
```

To stop and remove containers:

```bash
docker compose down -v
```

---

## API Documentation

### Orchestrator Endpoints

#### 1. Initiate Booking Saga
- **`POST /bookings`**
- **Payload**:
  ```json
  {
    "userId": "user-123",
    "flightDetails": { "from": "NYC", "to": "LON" },
    "hotelDetails": { "room": "deluxe" },
    "carDetails": { "model": "SUV" },
    "failAt": "hotel",  // Optional: "flight" | "hotel" | "car" | "payment"
    "delayAt": "car"    // Optional: "flight" | "hotel" | "car" | "payment"
  }
  ```
- **Success Response (201 Created)**:
  ```json
  {
    "sagaId": "a-unique-uuid",
    "status": "STARTED"
  }
  ```
- **Failure Response (500 Internal Server Error)**:
  ```json
  {
    "sagaId": "a-unique-uuid",
    "status": "FAILED",
    "error": "Failed at HOTEL_RESERVATION step"
  }
  ```

#### 2. Get Booking Status
- **`GET /bookings/:sagaId`**
- **Response (200 OK)**:
  ```json
  {
    "sagaId": "a-unique-uuid",
    "status": "COMPLETED",
    "createdAt": "2026-08-01T12:00:00.000Z",
    "steps": {
      "flightReservationId": "uuid-1",
      "hotelReservationId": "uuid-2",
      "carReservationId": "uuid-3",
      "paymentId": "uuid-4"
    }
  }
  ```

#### 3. View Saga Audit Log
- **`GET /sagas/:sagaId/log`**
- **Response (200 OK)**:
  ```json
  {
    "sagaId": "a-unique-uuid",
    "logs": [
      {
        "stepName": "RESERVE_FLIGHT",
        "status": "STARTED",
        "timestamp": "2026-08-01T12:00:00.000Z"
      },
      {
        "stepName": "RESERVE_FLIGHT",
        "status": "COMPLETED",
        "timestamp": "2026-08-01T12:00:01.000Z"
      }
    ]
  }
  ```

---

## Testing & Verification

1. **Successful Flow**:
   ```bash
   curl -X POST http://localhost:3000/bookings \
     -H "Content-Type: application/json" \
     -d '{"userId":"user-101"}'
   ```

2. **Simulated Failure & Rollback (Compensation)**:
   ```bash
   curl -X POST http://localhost:3000/bookings \
     -H "Content-Type: application/json" \
     -d '{"userId":"user-102","failAt":"hotel"}'
   ```

3. **Simulated Timeout Rollback**:
   ```bash
   curl -X POST http://localhost:3000/bookings \
     -H "Content-Type: application/json" \
     -d '{"userId":"user-103","delayAt":"car"}'
   ```
