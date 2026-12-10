# Motor de Reservas de Alta Concurrencia

Backend transaccional (NestJS + Prisma + PostgreSQL 16) y frontend en tiempo (casi) real (React + Vite + Tailwind)
para vender asientos/cupos limitados **sin overbooking**, incluso con cientos de peticiones simultáneas por el mismo
asiento. Sin login: cada sesión se identifica con un UUID v4 enviado en el header `X-Client-Id`.

## 1. Stack

| Capa | Tecnología |
|------|------------|
| API | NestJS 11, TypeScript estricto, class-validator/transformer, @nestjs/schedule |
| Datos | PostgreSQL 16, Prisma 6 (SQL crudo donde se necesitan `FOR UPDATE` / `SKIP LOCKED`) |
| UI | React 18, Vite 6, Tailwind 3.4, lucide-react |

## 2. Arquitectura

```
backend/src
├── common/        filtro global de excepciones, interceptor de logging, pipe de validación, @ClientId()
├── events/        listado, mapa de asientos, seeder automático, reset de demo
├── reservations/  lock / confirm / release + worker de expiración (cron 15 s)
└── prisma/        PrismaService (módulo global)
```

Modelo: `Event 1─N Seat`, `Event 1─N Reservation`, `Reservation 1─N Seat`.

| Índice | Para qué |
|--------|----------|
| `seats (event_id, label)` UNIQUE | Etiqueta única por evento (A1, A2…) |
| `seats (event_id, status)` | Mapa de asientos y conteo por estado |
| `seats (reservation_id)` | Liberar/confirmar todos los asientos de una reserva |
| `reservations (status, expires_at)` | Barrido del worker de expiración |
| `reservations (client_id, event_id, status)` | Reserva activa de un cliente |

Restricciones `CHECK` (última defensa, en la migración): un asiento `AVAILABLE` no tiene reserva; uno
`LOCKED`/`CONFIRMED` siempre la tiene; precios y totales no negativos.

## 3. Flujo de bloqueo y confirmación

```mermaid
sequenceDiagram
    autonumber
    participant UI as React UI
    participant API as NestJS
    participant DB as PostgreSQL
    participant W as Worker (cron 15 s)

    UI->>API: POST /reservations/lock {eventId, seatIds} + X-Client-Id
    API->>DB: BEGIN; SET LOCAL lock_timeout
    API->>DB: pg_advisory_xact_lock(client:event)
    API->>DB: SELECT ... FROM seats WHERE id = ANY(...) ORDER BY id FOR UPDATE
    alt todos AVAILABLE
        API->>DB: INSERT reservation (expires_at = now() + 5 min)
        API->>DB: UPDATE seats SET status = 'LOCKED'
        API->>DB: COMMIT
        API-->>UI: 201 {reserva, remainingMs}
    else algún asiento no disponible
        API->>DB: ROLLBACK
        API-->>UI: 409 SEATS_UNAVAILABLE
    end

    UI->>API: POST /reservations/:id/confirm
    API->>DB: SELECT ... FROM reservations WHERE id = $1 FOR UPDATE
    alt PENDING, del cliente y no expirada
        API->>DB: UPDATE seats SET status = 'CONFIRMED'; UPDATE reservation
        API-->>UI: 200
    else expirada / ajena / cancelada
        API-->>UI: 410 / 403 / 409
    end

    loop cada 15 s
        W->>DB: SELECT id FROM reservations WHERE status='PENDING' AND expires_at <= now() FOR UPDATE SKIP LOCKED
        W->>DB: UPDATE seats -> AVAILABLE; reservations -> EXPIRED
    end
```

## 4. Estrategia contra condiciones de carrera

**Por qué bloqueo pesimista.** El recurso en disputa es pequeño y de alta contención (el último asiento). Con
bloqueo optimista, 99 de 100 peticiones fallarían en el `UPDATE ... WHERE version = x` y habría que reintentar.
Con `SELECT ... FOR UPDATE` se serializa el acceso a la fila y los perdedores reciben un `409` determinista.

**Qué ocurre con 100 peticiones simultáneas por el último asiento**
1. Cada petición abre su transacción (READ COMMITTED) y ejecuta `SELECT ... FOR UPDATE` sobre la fila del asiento.
2. PostgreSQL concede el lock a una; las otras 99 esperan en cola.
3. La ganadora ve `AVAILABLE`, crea la reserva, marca `LOCKED` y hace `COMMIT`.
4. Al liberarse el lock, cada una de las siguientes relee la **versión ya actualizada** de la fila (comportamiento de
   READ COMMITTED), ve `LOCKED`, aborta con `409` y libera el lock para la siguiente.

**Capas de defensa**
- `FOR UPDATE` sobre los asientos pedidos, siempre `ORDER BY id`: orden global de adquisición, sin deadlocks entre
  peticiones que se solapan ([A,B] vs [B,A]).
- `UPDATE ... WHERE status = 'AVAILABLE'` y verificación de filas afectadas (defensa en profundidad).
- `CHECK` de consistencia estado ↔ reserva en la BD.
- Columna `version` incrementada en cada transición (auditoría y base para bloqueo optimista futuro).
- `pg_advisory_xact_lock(client:evento)`: un doble clic del mismo cliente no puede crear dos reservas activas.
- `expires_at` y las comparaciones de expiración usan `now()` de PostgreSQL: una sola fuente de tiempo aunque haya
  varias instancias de API con relojes distintos.
- `SET LOCAL lock_timeout`: la espera por un lock está acotada; al vencer se responde `409 LOCK_CONTENTION`.
- Transacciones cortas y pool dimensionado (`connection_limit`) con `maxWait`/`timeout` explícitos. Si el pool se
  satura, la API responde `503` en lugar de colgarse.

**Confirmar vs. expirar vs. cancelar.** `confirm`, `release` y el worker bloquean primero la fila de la **reserva** y
después los asientos. `lock` bloquea asientos y luego inserta una reserva nueva (nadie más puede esperar por ella):
no existen ciclos de espera. El worker usa `FOR UPDATE SKIP LOCKED`, así que es seguro con varias instancias y no
interfiere con un `confirm` en curso: gana quien tome primero el lock de la reserva.

**Trade-offs conocidos**
- Tras expirar, un asiento sigue `LOCKED` hasta 15 s (próximo ciclo del cron). Para eliminar esa ventana se podría
  tratar como libre un asiento cuya reserva ya venció, a costa de un `JOIN` en la ruta caliente.
- Polling cada 3 s en lugar de WebSockets/SSE: simple y suficiente para la demo. Con mucho tráfico se reemplaza por
  `LISTEN/NOTIFY` + SSE.
- Un índice parcial `ON reservations(expires_at) WHERE status = 'PENDING'` sería más pequeño, pero Prisma no lo
  modela y generaría drift en `migrate dev`; se dejó el índice compuesto estándar.

## 5. API (`/api/v1`, todas requieren `X-Client-Id: <uuid v4>`)

| Método y ruta | Descripción | Respuestas |
|---|---|---|
| `GET /events` | Lista de eventos | 200 |
| `GET /events/:id` | Mapa de asientos, resumen y reserva activa del cliente (con `remainingMs`) | 200, 404 |
| `POST /events/:id/reset` | Reinicia la demo (requiere `ALLOW_DEMO_RESET=true`) | 200, 403, 404 |
| `POST /reservations/lock` `{eventId, seatIds[]}` | Bloquea asientos 5 min | 201, 400, 404, 409, 422 |
| `POST /reservations/:id/confirm` | Simula el pago: `LOCKED` → `CONFIRMED` | 200, 403, 404, 409, 410 |
| `DELETE /reservations/:id` | Libera los asientos antes de tiempo | 204, 403, 404, 409 |

`confirm` y `DELETE` son idempotentes (confirmar dos veces devuelve 200; cancelar algo ya cancelado/expirado, 204).

## 6. Manejo de errores HTTP

Formato único para todos los errores:

```json
{
  "statusCode": 409,
  "code": "SEATS_UNAVAILABLE",
  "message": "Uno o más asientos ya no están disponibles",
  "details": { "unavailableSeatIds": ["..."] },
  "path": "/api/v1/reservations/lock",
  "timestamp": "2027-01-01T12:00:00.000Z",
  "requestId": "..."
}
```

| HTTP | `code` | Cuándo |
|---|---|---|
| 400 | `INVALID_CLIENT_ID`, `VALIDATION_ERROR` | Header ausente o inválido; body no cumple el DTO (`details` lista los campos) |
| 403 | `NOT_RESERVATION_OWNER`, `RESET_DISABLED` | Reserva de otro cliente; reset deshabilitado |
| 404 | `EVENT_NOT_FOUND`, `SEATS_NOT_FOUND`, `RESERVATION_NOT_FOUND` | Recurso inexistente |
| 409 | `SEATS_UNAVAILABLE` | Asiento ya bloqueado o confirmado (el perdedor de la carrera) |
| 409 | `ACTIVE_RESERVATION_EXISTS` | El cliente ya tiene una reserva activa en el evento |
| 409 | `RESERVATION_NOT_ACTIVE`, `RESERVATION_ALREADY_CONFIRMED`, `RESERVATION_INCONSISTENT` | Transición de estado inválida |
| 409 | `LOCK_CONTENTION`, `TRANSACTION_CONFLICT` | Lock timeout, deadlock o conflicto de serialización: reintentar |
| 410 | `RESERVATION_EXPIRED` | Confirmación fuera de plazo |
| 422 | `TOO_MANY_SEATS` | Más de `MAX_SEATS_PER_RESERVATION` asientos |
| 503 | `TRANSACTION_TIMEOUT`, `DATABASE_UNAVAILABLE` | Pool saturado o BD caída |
| 500 | `INTERNAL_ERROR`, `DATABASE_ERROR` | Error no controlado (se registra con stack trace) |

## 7. Puesta en marcha

Requisitos: Node 20+ y PostgreSQL 16.

```bash
# 1) Base de datos
psql -U postgres -c "CREATE USER booking WITH PASSWORD 'booking' CREATEDB;"
psql -U postgres -c "CREATE DATABASE booking_engine OWNER booking;"

# 2) Backend
cd backend
cp .env.example .env
npm install
npm run prisma:migrate     # aplica la migración (tablas, índices, CHECKs)
npm run start:dev          # el seeder crea el evento con 50 asientos al arrancar

# 3) Frontend
cd ../frontend
cp .env.example .env
npm install
npm run dev                # http://localhost:5173
```

Seeder manual: `npm run seed` (idempotente). Evento de ejemplo: 5 filas × 10 asientos. Fila A: VIP $150; B-C: Premium
$90; D-E: General $45.

## 8. Guía de pruebas

**Prueba automática de carrera (recomendada)**
```bash
cd backend
npm run test:race                  # 100 peticiones; CONCURRENCY=200 para más presión
```
Verifica que haya exactamente un `201` por asiento, el resto `409`, ningún `5xx` con orden de locks inverso y el
estado final consistente. Sale con código 1 si algo falla. Si no quedan asientos libres: `POST /events/:id/reset`.

**Prueba visual.** En la UI, selecciona un asiento y pulsa *Simular tráfico concurrente*: verás 1 punto verde y el
resto rojo. Nota: un navegador sobre HTTP/1.1 abre ~6 conexiones por host, así que las peticiones salen en tandas; la
serialización real ocurre en el lock de fila. Para concurrencia pura usa `npm run test:race`.

**Varios usuarios.** Abre dos pestañas (cada una tiene su `X-Client-Id`): bloquea en una y observa "Bloqueado por
otro" en la otra en ≤ 3 s.

**Expiración.** Arranca con `LOCK_TTL_SECONDS=20`, bloquea asientos, espera: el temporizador llega a 00:00 y en ≤ 15 s
el worker los devuelve a `AVAILABLE` (verás `Liberadas N reservas expiradas` en el log).

**Manual con curl**
```bash
CID=$(uuidgen | tr 'A-Z' 'a-z')
curl -s localhost:3000/api/v1/events -H "X-Client-Id: $CID"
curl -s -X POST localhost:3000/api/v1/reservations/lock -H "X-Client-Id: $CID" \
  -H 'Content-Type: application/json' -d '{"eventId":"<EVENT_ID>","seatIds":["<SEAT_ID>"]}'
```

**Invariantes en SQL (deben devolver 0 filas)**
```sql
SELECT id FROM seats WHERE (status = 'AVAILABLE') <> (reservation_id IS NULL);
SELECT s.id FROM seats s JOIN reservations r ON r.id = s.reservation_id
 WHERE s.status = 'LOCKED' AND r.status <> 'PENDING';
SELECT r.id FROM reservations r JOIN seats s ON s.reservation_id = r.id
 WHERE r.status = 'CONFIRMED' AND s.status <> 'CONFIRMED';
```

## 9. Despliegue y siguientes pasos

- Dimensiona `connection_limit` según RAM/CPU de la instancia (en una instancia pequeña, 10-20 conexiones bastan).
- Pon `ALLOW_DEMO_RESET=false` y restringe `CORS_ORIGIN` en producción.
- Mejoras: SSE + `LISTEN/NOTIFY`, rate limiting, métricas (Prometheus), tests e2e con Testcontainers, outbox para
  notificaciones de pago.
