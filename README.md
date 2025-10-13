# Nexus Express API Features

## Parcels
- **Create & Manage Parcels**
  - Create a new parcel with automatic tracking: `POST /nexus/api/parcels`
    - Automatically creates a tracking record with initial status "Processing".
    - Logs initial step: "Parcel Created" with timestamp and sender location.
  - Delete a parcel by ID: `DELETE /parcels/{id}`
  - Get parcel details: `GET /parcel/{id}`

- **Parcel Status & Assignment**
  - Assign a rider to a parcel: `PUT /parcels/assign/{id}`
    - Updates parcel with rider info and sets `delivery_status` to "Rider-assign".
    - Updates rider's current status to `in-delivery`.
    - Adds a step to tracking: "Rider Assigned".
  - Update delivery status of a parcel: `PUT /parcels/update-status/{id}`
    - Riders can mark parcel as "In-Transit" or "Delivered".
    - Adds a tracking step depending on status.
    - If delivered, automatically creates rider payment (30% of parcel amount).
  - Get parcel tracking information: `GET /parcels/tracking/{id}`
    - Returns all steps of the parcel including timestamps and locations.

- **Rider-specific Parcels**
  - Get pending deliveries for a rider: `GET /parcels/pending?rider_email={email}`
    - Returns parcels with status "In-Transit" or "Rider-assign".
  - Get completed deliveries for a rider: `GET /parcels/completed?rider_email={email}`
    - Combines parcel info with payment/cashout details.

- **User-specific Parcels**
  - Get parcels for a specific user: `GET /parcels?email={email}`
    - Requires Firebase authentication.
    - Supports filtering by payment and delivery status.

---

## Riders
- **Rider Management**
  - Submit rider application: `POST /nexus/api/riders`
  - Approve/Reject rider: `PATCH /nexus/api/riders/{id}`
    - Admin can accept or reject riders.
    - Updates user role to "rider" upon approval.
  - Get pending rider applications: `GET /nexus/api/riders/pending`
  - Get active riders: `GET /nexus/api/riders/active`
  - Get riders by district: `GET /riders?district={district}`
    - Returns riders who are active and available.
  - Update rider availability/status: `PUT /riders/update-status`
    - Riders can mark themselves as `available` or `in-delivery`.
  - Get pending cashout requests: `GET /riders/pending-payments?rider_email={email}`
  - Process a rider cashout: `PUT /riders/cashout`
    - Updates the payment status to "paid" and logs the cashout timestamp.

- **Rider Analytics**
  - Rider dashboard statistics: `GET /rider/stats/{email}`
    - Shows parcel counts by status, total earnings, and daily earnings.
  - Rider earnings analysis: `GET /riders/earnings-analysis?rider_email={email}`
    - Calculates today, week, month, and total earnings.
    - Tracks pending cashouts, completed and pending deliveries.
    - Provides last 7-day earnings trend and recent cashouts.

---

## Users
- **User Management**
  - Create a new user: `POST /nexus/users`
    - Supports upsert: updates last login if user exists.
  - Get the role of a user: `GET /nexus/api/users/role?email={email}`
    - Returns `user` by default if no role is set.
  - Search users by email: `GET /nexus/api/users/search?email={email}`
    - Admin only; returns basic info (name, email, role).
  - Update the role of a user: `PATCH /nexus/api/users/{id}/role`
    - Admin can make or remove admin privileges.

---

## Payments
- **Payment Processing**
  - Create a Stripe payment intent: `POST /create-payment-intent`
    - Accepts user info and parcel ID for metadata.
  - Save a payment record: `POST /payments`
    - Updates parcel's `payment_status` to "paid".
    - Logs "Payment Completed" in tracking.
  - Get payment history for a user: `GET /paymentHistory?email={email}`
    - Returns all payments for a user sorted by date.

---

## Analytics
- **Admin Dashboard**
  - Get admin dashboard statistics: `GET /admin/stats`
    - Parcel summary by status (Pending, Assigned, Delivered, etc.).
    - Total earnings and total transactions.
    - Top 5 sender regions.
    - Rider performance (top 10 delivered parcels).
    - Pending/Assigned/Accepted parcel summary.
