-- =====================================================================
-- Gigssy — Postgres 16 + PostGIS schema (v1)
-- One schema per module (doc 2). UUIDv7 ids are generated in Python.
-- Money in paise (integer). Times in UTC (timestamptz).
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE SCHEMA IF NOT EXISTS kernel;
CREATE SCHEMA IF NOT EXISTS identity;
CREATE SCHEMA IF NOT EXISTS trust;
CREATE SCHEMA IF NOT EXISTS media;
CREATE SCHEMA IF NOT EXISTS jobs;
CREATE SCHEMA IF NOT EXISTS payments;
CREATE SCHEMA IF NOT EXISTS chat;
CREATE SCHEMA IF NOT EXISTS reviews;
CREATE SCHEMA IF NOT EXISTS safety;
CREATE SCHEMA IF NOT EXISTS notify;
CREATE SCHEMA IF NOT EXISTS ops;

-- shared trigger: keep updated_at fresh
CREATE OR REPLACE FUNCTION kernel.touch_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------
-- kernel: reference data shared read-only by all modules
-- ---------------------------------------------------------------------
CREATE TABLE kernel.cities (
  code        text PRIMARY KEY CHECK (code ~ '^[A-Z]{3}$'),   -- 'BLR'
  name        text NOT NULL,
  state       text NOT NULL,
  timezone    text NOT NULL DEFAULT 'Asia/Kolkata',
  is_live     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE kernel.categories (
  code                   text PRIMARY KEY CHECK (code ~ '^[a-z_]{2,32}$'),  -- 'tuition'
  name                   text NOT NULL,
  requires_police_check  boolean NOT NULL DEFAULT false,
  is_active              boolean NOT NULL DEFAULT true,
  sort_order             smallint NOT NULL DEFAULT 100,
  created_at             timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- identity: users, roles, sessions, devices, consent
-- ---------------------------------------------------------------------
CREATE TABLE identity.users (
  id             uuid PRIMARY KEY,
  phone_hash     bytea NOT NULL UNIQUE,          -- HMAC-SHA256(phone, pepper) for lookup
  phone_enc      bytea NOT NULL,                 -- pgp_sym_encrypt / app-side AES-GCM
  display_name   text  NOT NULL CHECK (length(display_name) BETWEEN 2 AND 80),
  avatar_media_id uuid,
  home_city_code text  REFERENCES kernel.cities(code),
  bio            text  CHECK (length(bio) <= 500),
  status         text  NOT NULL DEFAULT 'active'
                 CHECK (status IN ('active','suspended','deletion_pending','deleted')),
  -- badge state: written ONLY by the identity module reacting to trust events
  kyc_status     text  NOT NULL DEFAULT 'none'
                 CHECK (kyc_status IN ('none','in_review','verified','rejected')),
  police_status  text  NOT NULL DEFAULT 'none'
                 CHECK (police_status IN ('none','in_review','cleared','rejected','expired')),
  -- denormalised read fields, recomputed by workers
  rating_avg     numeric(3,2) CHECK (rating_avg BETWEEN 1 AND 5),
  rating_count   integer NOT NULL DEFAULT 0 CHECK (rating_count >= 0),
  jobs_done      integer NOT NULL DEFAULT 0 CHECK (jobs_done >= 0),
  version        integer NOT NULL DEFAULT 1,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER users_touch BEFORE UPDATE ON identity.users
  FOR EACH ROW EXECUTE FUNCTION kernel.touch_updated_at();

CREATE TABLE identity.user_roles (
  user_id    uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('freelancer','client','reviewer','admin')),
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role)
);

CREATE TABLE identity.user_skills (
  user_id       uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  category_code text NOT NULL REFERENCES kernel.categories(code),
  PRIMARY KEY (user_id, category_code)
);

CREATE TABLE identity.otp_challenges (
  id           uuid PRIMARY KEY,
  phone_hash   bytea NOT NULL,
  code_hash    bytea NOT NULL,                  -- never store the OTP itself
  attempts     smallint NOT NULL DEFAULT 0 CHECK (attempts <= 5),
  expires_at   timestamptz NOT NULL,
  consumed_at  timestamptz,
  request_ip   inet,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_phone_recent ON identity.otp_challenges (phone_hash, created_at DESC);

CREATE TABLE identity.sessions (
  id                  uuid PRIMARY KEY,
  user_id             uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  family_id           uuid NOT NULL,             -- rotation family; reuse => revoke family
  refresh_token_hash  bytea NOT NULL UNIQUE,
  device_id           uuid,
  expires_at          timestamptz NOT NULL,
  revoked_at          timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user ON identity.sessions (user_id) WHERE revoked_at IS NULL;
CREATE INDEX sessions_family ON identity.sessions (family_id);

CREATE TABLE identity.devices (
  id           uuid PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  platform     text NOT NULL CHECK (platform IN ('android','ios')),
  push_token   text UNIQUE,
  app_version  text,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX devices_user ON identity.devices (user_id);

CREATE TABLE identity.consents (
  id           uuid PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  purpose      text NOT NULL CHECK (purpose IN ('terms','privacy','kyc_processing','location','marketing')),
  version      text NOT NULL,                   -- notice version shown
  granted_at   timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz
);
CREATE UNIQUE INDEX consents_active ON identity.consents (user_id, purpose) WHERE withdrawn_at IS NULL;

CREATE TABLE identity.deletion_requests (
  id           uuid PRIMARY KEY,
  user_id      uuid NOT NULL,                   -- no FK: survives the user row
  status       text NOT NULL DEFAULT 'requested'
               CHECK (status IN ('requested','in_progress','completed','rejected')),
  reason       text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

-- public read model consumed by jobs/chat (doc 2 rule 3): never exposes phone
CREATE VIEW identity.public_profiles AS
SELECT id, display_name, avatar_media_id, home_city_code,
       (kyc_status = 'verified')     AS id_verified,
       (police_status = 'cleared')   AS police_cleared,
       rating_avg, rating_count, jobs_done
FROM identity.users
WHERE status = 'active';

-- ---------------------------------------------------------------------
-- media: metadata for objects in Cloud Storage
-- ---------------------------------------------------------------------
CREATE TABLE media.files (
  id           uuid PRIMARY KEY,
  owner_id     uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  bucket       text NOT NULL CHECK (bucket IN ('kyc-private','jobs-media','avatars')),
  object_key   text NOT NULL,
  purpose      text NOT NULL CHECK (purpose IN
               ('kyc_id_front','kyc_id_back','kyc_selfie','business_proof',
                'police_certificate','job_360','avatar')),
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg','image/png','image/webp','application/pdf')),
  size_bytes   integer CHECK (size_bytes BETWEEN 1 AND 8388608),   -- 8 MB cap
  status       text NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending','ready','rejected','deleted')),
  delete_after timestamptz,                     -- retention (KYC: decision + 30 days)
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bucket, object_key)
);
CREATE INDEX files_owner ON media.files (owner_id, purpose);
CREATE INDEX files_retention ON media.files (delete_after) WHERE status <> 'deleted' AND delete_after IS NOT NULL;

ALTER TABLE identity.users
  ADD CONSTRAINT users_avatar_fk FOREIGN KEY (avatar_media_id) REFERENCES media.files(id) ON DELETE SET NULL;

-- ---------------------------------------------------------------------
-- trust: KYC and police verification
-- ---------------------------------------------------------------------
CREATE TABLE trust.kyc_submissions (
  id                 uuid PRIMARY KEY,
  user_id            uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  id_type            text NOT NULL CHECK (id_type IN ('aadhaar','pan','driving_licence','voter_id')),
  id_last4           char(4) CHECK (id_last4 ~ '^[0-9A-Z]{4}$'),   -- never the full number
  front_media_id     uuid NOT NULL REFERENCES media.files(id),
  back_media_id      uuid REFERENCES media.files(id),
  selfie_media_id    uuid NOT NULL REFERENCES media.files(id),
  business_proof_media_id uuid REFERENCES media.files(id),
  status             text NOT NULL DEFAULT 'in_review'
                     CHECK (status IN ('in_review','approved','rejected','superseded')),
  reviewer_id        uuid REFERENCES identity.users(id),
  reject_reason      text CHECK (reject_reason IN
                     ('blurry','mismatch_face','mismatch_name','expired_id','tampered','other')),
  reviewer_note      text,
  submitted_at       timestamptz NOT NULL DEFAULT now(),
  decided_at         timestamptz,
  CHECK ((status IN ('approved','rejected')) = (decided_at IS NOT NULL)),
  CHECK (status <> 'rejected' OR reject_reason IS NOT NULL)
);
-- at most one open submission per user
CREATE UNIQUE INDEX kyc_one_open ON trust.kyc_submissions (user_id) WHERE status = 'in_review';
-- reviewer queue: oldest first
CREATE INDEX kyc_queue ON trust.kyc_submissions (submitted_at) WHERE status = 'in_review';

CREATE TABLE trust.police_checks (
  id                   uuid PRIMARY KEY,
  user_id              uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  status               text NOT NULL DEFAULT 'requested'
                       CHECK (status IN ('requested','in_review','cleared','rejected','expired')),
  certificate_media_id uuid REFERENCES media.files(id),
  issuing_authority    text,
  valid_until          date,
  reviewer_id          uuid REFERENCES identity.users(id),
  reviewer_note        text,
  requested_at         timestamptz NOT NULL DEFAULT now(),
  decided_at           timestamptz,
  CHECK (status <> 'cleared' OR valid_until IS NOT NULL)
);
CREATE UNIQUE INDEX police_one_open ON trust.police_checks (user_id) WHERE status IN ('requested','in_review');
CREATE INDEX police_expiry ON trust.police_checks (valid_until) WHERE status = 'cleared';

-- ---------------------------------------------------------------------
-- jobs: postings, applications, state machine
-- ---------------------------------------------------------------------
CREATE TABLE jobs.jobs (
  id               uuid PRIMARY KEY,
  client_id        uuid NOT NULL REFERENCES identity.users(id),
  category_code    text NOT NULL REFERENCES kernel.categories(code),
  city_code        text NOT NULL REFERENCES kernel.cities(code),
  title            text NOT NULL CHECK (length(title) BETWEEN 5 AND 120),
  description      text NOT NULL CHECK (length(description) BETWEEN 10 AND 2000),
  pay_amount_paise integer NOT NULL CHECK (pay_amount_paise BETWEEN 5000 AND 10000000), -- ₹50..₹1,00,000
  pay_unit         text NOT NULL CHECK (pay_unit IN ('hour','half_day','day','fixed')),
  pay_note         text CHECK (length(pay_note) <= 80),        -- '+ fuel'
  starts_at        timestamptz NOT NULL,
  ends_at          timestamptz NOT NULL,
  slots            smallint NOT NULL DEFAULT 1 CHECK (slots BETWEEN 1 AND 20),
  filled_slots     smallint NOT NULL DEFAULT 0,
  status           text NOT NULL DEFAULT 'open'
                   CHECK (status IN ('open','filled','in_progress','completed','cancelled','expired')),
  urgency          text NOT NULL DEFAULT 'normal' CHECK (urgency IN ('normal','today','urgent')),
  boosted_until    timestamptz,
  location         geography(Point, 4326) NOT NULL,           -- exact pin
  area_label       text NOT NULL CHECK (length(area_label) <= 60),  -- public: 'Indiranagar'
  address_enc      bytea NOT NULL,                             -- exact address, revealed after unlock
  pano_media_id    uuid REFERENCES media.files(id),
  applications_count integer NOT NULL DEFAULT 0 CHECK (applications_count >= 0),
  version          integer NOT NULL DEFAULT 1,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  cancelled_at     timestamptz,
  completed_at     timestamptz,
  CHECK (ends_at > starts_at),
  CHECK (filled_slots BETWEEN 0 AND slots),
  CHECK ((status = 'filled') <= (filled_slots = slots)),      -- filled ⇒ all slots taken
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);
CREATE TRIGGER jobs_touch BEFORE UPDATE ON jobs.jobs
  FOR EACH ROW EXECUTE FUNCTION kernel.touch_updated_at();

-- defence in depth: legal state transitions only (the domain layer checks first)
CREATE OR REPLACE FUNCTION jobs.enforce_job_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF (OLD.status, NEW.status) IN (
       ('open','filled'), ('open','cancelled'), ('open','expired'), ('open','in_progress'),
       ('filled','open'), ('filled','in_progress'), ('filled','cancelled'),
       ('in_progress','completed'), ('in_progress','cancelled')) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'illegal job transition % -> %', OLD.status, NEW.status
    USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER jobs_transition BEFORE UPDATE OF status ON jobs.jobs
  FOR EACH ROW EXECUTE FUNCTION jobs.enforce_job_transition();

-- nearby feed: spatial index on open jobs only
CREATE INDEX jobs_open_geo    ON jobs.jobs USING gist (location) WHERE status = 'open';
CREATE INDEX jobs_city_feed   ON jobs.jobs (city_code, category_code, starts_at) WHERE status = 'open';
CREATE INDEX jobs_client      ON jobs.jobs (client_id, created_at DESC);
CREATE INDEX jobs_expiry      ON jobs.jobs (ends_at) WHERE status IN ('open','filled');

CREATE TABLE jobs.applications (
  id             uuid PRIMARY KEY,
  job_id         uuid NOT NULL REFERENCES jobs.jobs(id) ON DELETE CASCADE,
  freelancer_id  uuid NOT NULL REFERENCES identity.users(id),
  status         text NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','accepted','declined','withdrawn',
                                   'unlocked','completed','no_show','cancelled')),
  note           text CHECK (length(note) <= 300),
  created_at     timestamptz NOT NULL DEFAULT now(),
  decided_at     timestamptz,
  unlocked_at    timestamptz,
  UNIQUE (job_id, freelancer_id)                 -- one application per freelancer per job
);
CREATE INDEX applications_by_freelancer ON jobs.applications (freelancer_id, created_at DESC);
CREATE INDEX applications_by_job        ON jobs.applications (job_id, status);

-- ---------------------------------------------------------------------
-- payments: orders, gateway payments, unlocks, boosts, refunds, ledger
-- ---------------------------------------------------------------------
CREATE TABLE payments.price_book (
  kind           text NOT NULL CHECK (kind IN ('unlock','boost_urgent','boost_wide')),
  category_code  text NOT NULL REFERENCES kernel.categories(code),
  amount_paise   integer NOT NULL CHECK (amount_paise BETWEEN 100 AND 100000),
  valid_from     timestamptz NOT NULL DEFAULT now(),
  valid_to       timestamptz,
  PRIMARY KEY (kind, category_code, valid_from),
  CHECK (valid_to IS NULL OR valid_to > valid_from)
);
-- no two overlapping prices for the same kind+category
ALTER TABLE payments.price_book ADD CONSTRAINT price_no_overlap
  EXCLUDE USING gist (kind WITH =, category_code WITH =,
                      tstzrange(valid_from, valid_to) WITH &&);

CREATE TABLE payments.orders (
  id                uuid PRIMARY KEY,
  user_id           uuid NOT NULL REFERENCES identity.users(id),
  kind              text NOT NULL CHECK (kind IN ('unlock','boost')),
  application_id    uuid,                        -- for unlocks (by ID, no cross-module FK)
  job_id            uuid,                        -- for boosts
  boost_tier        text CHECK (boost_tier IN ('urgent','wide')),
  amount_paise      integer NOT NULL CHECK (amount_paise > 0),
  currency          char(3) NOT NULL DEFAULT 'INR',
  gateway           text NOT NULL CHECK (gateway IN ('razorpay','cashfree')),
  gateway_order_id  text UNIQUE,
  status            text NOT NULL DEFAULT 'created'
                    CHECK (status IN ('created','paid','failed','expired','refunded','partially_refunded')),
  idempotency_key   text NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  paid_at           timestamptz,
  UNIQUE (user_id, idempotency_key),
  CHECK ((kind = 'unlock') = (application_id IS NOT NULL)),
  CHECK ((kind = 'boost')  = (job_id IS NOT NULL AND boost_tier IS NOT NULL))
);
CREATE INDEX orders_user ON payments.orders (user_id, created_at DESC);
-- only one live (unpaid or paid) unlock order per application
CREATE UNIQUE INDEX orders_one_live_unlock ON payments.orders (application_id)
  WHERE kind = 'unlock' AND status IN ('created','paid');

CREATE TABLE payments.payments (
  id                  uuid PRIMARY KEY,
  order_id            uuid NOT NULL REFERENCES payments.orders(id),
  gateway_payment_id  text NOT NULL UNIQUE,      -- idempotency anchor for webhooks
  amount_paise        integer NOT NULL CHECK (amount_paise > 0),
  method              text,                      -- upi, card, netbanking
  status              text NOT NULL CHECK (status IN ('captured','failed','refunded')),
  captured_at         timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_order ON payments.payments (order_id);

CREATE TABLE payments.unlocks (
  id              uuid PRIMARY KEY,
  application_id  uuid NOT NULL UNIQUE,          -- exactly one unlock per application
  order_id        uuid NOT NULL UNIQUE REFERENCES payments.orders(id),
  freelancer_id   uuid NOT NULL REFERENCES identity.users(id),
  job_id          uuid NOT NULL,
  granted_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX unlocks_freelancer ON payments.unlocks (freelancer_id, granted_at DESC);

CREATE TABLE payments.boosts (
  id         uuid PRIMARY KEY,
  job_id     uuid NOT NULL,
  order_id   uuid NOT NULL UNIQUE REFERENCES payments.orders(id),
  tier       text NOT NULL CHECK (tier IN ('urgent','wide')),
  starts_at  timestamptz NOT NULL,
  ends_at    timestamptz NOT NULL,
  CHECK (ends_at > starts_at)
);
CREATE INDEX boosts_job ON payments.boosts (job_id, ends_at DESC);

CREATE TABLE payments.refunds (
  id                 uuid PRIMARY KEY,
  payment_id         uuid NOT NULL REFERENCES payments.payments(id),
  amount_paise       integer NOT NULL CHECK (amount_paise > 0),
  reason             text NOT NULL CHECK (reason IN ('client_cancelled','no_show','duplicate','goodwill','other')),
  status             text NOT NULL DEFAULT 'requested'
                     CHECK (status IN ('requested','approved','processed','failed','rejected')),
  gateway_refund_id  text UNIQUE,
  requested_by       uuid NOT NULL REFERENCES identity.users(id),
  approved_by        uuid REFERENCES identity.users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  processed_at       timestamptz,
  CHECK (approved_by IS NULL OR approved_by <> requested_by)   -- two-person rule
);

-- double-entry ledger: every paid order and refund posts balanced lines
CREATE TABLE payments.ledger_entries (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  txn_id        uuid NOT NULL,                  -- groups the balanced lines
  order_id      uuid REFERENCES payments.orders(id),
  account       text NOT NULL CHECK (account IN
                ('gateway_clearing','revenue_unlock','revenue_boost','refunds','gst_payable','gateway_fees')),
  direction     char(1) NOT NULL CHECK (direction IN ('D','C')),
  amount_paise  integer NOT NULL CHECK (amount_paise > 0),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ledger_txn ON payments.ledger_entries (txn_id);

CREATE TABLE payments.webhook_events (
  id            uuid PRIMARY KEY,
  gateway       text NOT NULL,
  event_id      text NOT NULL,
  event_type    text NOT NULL,
  signature_ok  boolean NOT NULL,
  payload       jsonb NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT now(),
  processed_at  timestamptz,
  error         text,
  UNIQUE (gateway, event_id)                      -- replay / duplicate guard
);
CREATE INDEX webhooks_unprocessed ON payments.webhook_events (received_at) WHERE processed_at IS NULL;

-- ---------------------------------------------------------------------
-- chat: conversations and messages (messages partitioned by month)
-- ---------------------------------------------------------------------
CREATE TABLE chat.conversations (
  id               uuid PRIMARY KEY,
  job_id           uuid NOT NULL,
  application_id   uuid NOT NULL UNIQUE,         -- one conversation per accepted match
  last_message_at  timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE chat.participants (
  conversation_id      uuid NOT NULL REFERENCES chat.conversations(id) ON DELETE CASCADE,
  user_id              uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  role                 text NOT NULL CHECK (role IN ('client','freelancer')),
  last_read_at         timestamptz,
  muted                boolean NOT NULL DEFAULT false,
  PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX participants_user ON chat.participants (user_id);

CREATE TABLE chat.messages (
  id               uuid NOT NULL,
  conversation_id  uuid NOT NULL,
  sender_id        uuid,                         -- NULL for system messages / erased users
  client_msg_id    uuid,                         -- dedupe of app retries
  kind             text NOT NULL DEFAULT 'text' CHECK (kind IN ('text','system')),
  body             text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);
-- dedupe within a partition (handles NULL sender_id for system/erased messages)
CREATE UNIQUE INDEX messages_dedupe
  ON chat.messages (
    conversation_id,
    COALESCE(sender_id, '00000000-0000-0000-0000-000000000000'::uuid),
    client_msg_id,
    created_at
  )
  WHERE client_msg_id IS NOT NULL;
CREATE INDEX messages_history ON chat.messages (conversation_id, created_at DESC);

CREATE TABLE chat.messages_2026_12 PARTITION OF chat.messages
  FOR VALUES FROM ('2026-12-01') TO ('2027-01-01');
CREATE TABLE chat.messages_2027_01 PARTITION OF chat.messages
  FOR VALUES FROM ('2027-01-01') TO ('2027-02-01');
CREATE TABLE chat.messages_default PARTITION OF chat.messages DEFAULT;

-- ---------------------------------------------------------------------
-- reviews
-- ---------------------------------------------------------------------
CREATE TABLE reviews.ratings (
  id          uuid PRIMARY KEY,
  job_id      uuid NOT NULL,
  rater_id    uuid NOT NULL REFERENCES identity.users(id),
  ratee_id    uuid NOT NULL REFERENCES identity.users(id),
  stars       smallint NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment     text CHECK (length(comment) <= 500),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, rater_id, ratee_id),
  CHECK (rater_id <> ratee_id)
);
CREATE INDEX ratings_ratee ON reviews.ratings (ratee_id, created_at DESC);

-- ---------------------------------------------------------------------
-- safety
-- ---------------------------------------------------------------------
CREATE TABLE safety.reports (
  id                uuid PRIMARY KEY,
  reporter_id       uuid NOT NULL REFERENCES identity.users(id),
  reported_user_id  uuid NOT NULL REFERENCES identity.users(id),
  job_id            uuid,
  reason            text NOT NULL CHECK (reason IN
                    ('no_show','harassment','fraud','unsafe','fake_profile','fee_bypass','other')),
  details           text CHECK (length(details) <= 1000),
  status            text NOT NULL DEFAULT 'open' CHECK (status IN ('open','actioned','dismissed')),
  resolved_by       uuid REFERENCES identity.users(id),
  resolved_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (reporter_id <> reported_user_id)
);
CREATE INDEX reports_open ON safety.reports (created_at) WHERE status = 'open';
CREATE INDEX reports_target ON safety.reports (reported_user_id, created_at DESC);

CREATE TABLE safety.blocks (
  blocker_id  uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  blocked_id  uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
CREATE INDEX blocks_reverse ON safety.blocks (blocked_id);

CREATE TABLE safety.suspensions (
  id          uuid PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  reason      text NOT NULL,
  starts_at   timestamptz NOT NULL DEFAULT now(),
  ends_at     timestamptz,                       -- NULL = indefinite
  created_by  uuid NOT NULL REFERENCES identity.users(id),
  lifted_at   timestamptz
);
CREATE INDEX suspensions_active ON safety.suspensions (user_id) WHERE lifted_at IS NULL;

-- ---------------------------------------------------------------------
-- notify: in-app inbox (source of truth for alerts) + preferences
-- ---------------------------------------------------------------------
CREATE TABLE notify.inbox (
  id          uuid PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  type        text NOT NULL,                    -- 'job_nearby','application_new','unlock_granted', ...
  title       text NOT NULL,
  body        text NOT NULL,
  data        jsonb NOT NULL DEFAULT '{}',
  source_event_id uuid,                          -- dedupe per triggering event
  read_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, source_event_id)
);
CREATE INDEX inbox_user_recent ON notify.inbox (user_id, created_at DESC);
CREATE INDEX inbox_unread ON notify.inbox (user_id) WHERE read_at IS NULL;

CREATE TABLE notify.preferences (
  user_id          uuid PRIMARY KEY REFERENCES identity.users(id) ON DELETE CASCADE,
  push_enabled     boolean NOT NULL DEFAULT true,
  job_alert_radius_km smallint NOT NULL DEFAULT 5 CHECK (job_alert_radius_km BETWEEN 1 AND 25),
  quiet_from       time,                        -- local time (IST)
  quiet_to         time,
  max_job_pushes_per_day smallint NOT NULL DEFAULT 20,
  updated_at       timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- ops: outbox, idempotency, consumer dedupe, dead letters, audit
-- ---------------------------------------------------------------------
CREATE TABLE ops.outbox (
  seq             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,  -- relay order
  event_id        uuid NOT NULL UNIQUE,
  event_type      text NOT NULL,                -- 'JobPosted'
  event_version   smallint NOT NULL DEFAULT 1,
  aggregate_type  text NOT NULL,                -- 'job'
  aggregate_id    uuid NOT NULL,
  payload         jsonb NOT NULL,
  occurred_at     timestamptz NOT NULL DEFAULT now(),
  published_at    timestamptz,
  attempts        smallint NOT NULL DEFAULT 0
);
CREATE INDEX outbox_unpublished ON ops.outbox (seq) WHERE published_at IS NULL;

CREATE TABLE ops.processed_events (
  handler       text NOT NULL,                  -- 'notifications.on_job_posted'
  event_id      uuid NOT NULL,
  processed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (handler, event_id)
);

CREATE TABLE ops.dead_letters (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  handler     text NOT NULL,
  event_id    uuid NOT NULL,
  payload     jsonb NOT NULL,
  error       text NOT NULL,
  attempts    smallint NOT NULL,
  failed_at   timestamptz NOT NULL DEFAULT now(),
  replayed_at timestamptz
);

CREATE TABLE ops.idempotency_keys (
  user_id        uuid NOT NULL,
  key            text NOT NULL CHECK (length(key) BETWEEN 8 AND 80),
  request_hash   bytea NOT NULL,                -- same key + different body => 422
  response_code  smallint,
  response_body  jsonb,
  locked_until   timestamptz,                   -- in-flight guard
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);
CREATE INDEX idem_expiry ON ops.idempotency_keys (created_at);

CREATE TABLE ops.audit_log (
  id           bigint GENERATED ALWAYS AS IDENTITY,
  actor_id     uuid,
  actor_kind   text NOT NULL CHECK (actor_kind IN ('user','staff','system')),
  action       text NOT NULL,                   -- 'kyc.approve','user.suspend','pii.view'
  entity_type  text NOT NULL,
  entity_id    uuid,
  data         jsonb NOT NULL DEFAULT '{}',
  ip           inet,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);
CREATE INDEX audit_entity ON ops.audit_log (entity_type, entity_id, created_at DESC);
CREATE TABLE ops.audit_log_2026_12 PARTITION OF ops.audit_log
  FOR VALUES FROM ('2026-12-01') TO ('2027-01-01');
CREATE TABLE ops.audit_log_2027_01 PARTITION OF ops.audit_log
  FOR VALUES FROM ('2027-01-01') TO ('2027-02-01');
CREATE TABLE ops.audit_log_default PARTITION OF ops.audit_log DEFAULT;

-- append-only: block UPDATE/DELETE on the audit log
CREATE OR REPLACE FUNCTION ops.audit_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only' USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER audit_no_update BEFORE UPDATE OR DELETE ON ops.audit_log
  FOR EACH ROW EXECUTE FUNCTION ops.audit_append_only();

-- ---------------------------------------------------------------------
-- seed reference data
-- ---------------------------------------------------------------------
INSERT INTO kernel.cities (code, name, state, is_live) VALUES
  ('BLR','Bengaluru','Karnataka', true);

INSERT INTO kernel.categories (code, name, requires_police_check, sort_order) VALUES
  ('driving','Driving', true, 10),
  ('tuition','Tuition', true, 20),
  ('event_staff','Event staff', false, 30),
  ('delivery','Delivery', false, 40),
  ('senior_tech','Senior tech mentorship', true, 50),
  ('dog_walking','Dog walking', false, 60),
  ('other','Other', false, 99);

INSERT INTO payments.price_book (kind, category_code, amount_paise, valid_from)
SELECT 'unlock', code, CASE WHEN requires_police_check THEN 4900 ELSE 2900 END, '2026-12-01'
FROM kernel.categories;
