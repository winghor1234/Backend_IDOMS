-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "OrganizationStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "MemberStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "PolicyEffect" AS ENUM ('ALLOW', 'DENY');

-- CreateEnum
CREATE TYPE "AuditActorType" AS ENUM ('USER', 'STAFF', 'SYSTEM', 'API_KEY', 'GUEST');

-- CreateEnum
CREATE TYPE "AuditAction" AS ENUM ('CREATE', 'UPDATE', 'DELETE', 'RESTORE', 'ARCHIVE', 'LOGIN', 'LOGOUT', 'LOGIN_FAILED', 'PERMISSION_GRANT', 'PERMISSION_REVOKE', 'VOID', 'CANCEL', 'REFUND', 'EXPORT', 'IMPORT', 'SETTING_CHANGE');

-- CreateEnum
CREATE TYPE "AuditSeverity" AS ENUM ('INFO', 'NOTICE', 'WARNING', 'CRITICAL');

-- CreateEnum
CREATE TYPE "ProgramReleaseStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ProgramReleaseChannel" AS ENUM ('STABLE', 'BETA');

-- CreateEnum
CREATE TYPE "ProgramPlatform" AS ENUM ('WINDOWS', 'MACOS', 'LINUX');

-- CreateEnum
CREATE TYPE "ProgramAssetArch" AS ENUM ('X64', 'ARM64', 'UNIVERSAL');

-- CreateEnum
CREATE TYPE "ProgramAssetKind" AS ENUM ('INSTALLER', 'PORTABLE', 'DISK_IMAGE', 'ARCHIVE');

-- CreateEnum
CREATE TYPE "UsageMetricType" AS ENUM ('STORAGE', 'EMAIL', 'API');

-- CreateTable
CREATE TABLE "user" (
    "id" BIGSERIAL NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT,
    "name" TEXT,
    "avatar_url" TEXT,
    "phone" TEXT,
    "bio" TEXT,
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "email_verified_at" TIMESTAMP(3),
    "pending_email" TEXT,
    "pending_email_token_hash" TEXT,
    "pending_email_expires_at" TIMESTAMP(3),
    "password_reset_token_hash" TEXT,
    "password_reset_expires_at" TIMESTAMP(3),
    "last_login_at" TIMESTAMP(3),
    "mfa_enabled" BOOLEAN NOT NULL DEFAULT false,
    "mfa_secret" TEXT,
    "mfa_verified_at" TIMESTAMP(3),
    "mfa_last_used_at" TIMESTAMP(3),
    "is_platform_staff" BOOLEAN NOT NULL DEFAULT false,
    "platform_staff_role" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mfa_recovery_code" (
    "id" BIGSERIAL NOT NULL,
    "user_id" BIGINT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mfa_recovery_code_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webauthn_credential" (
    "id" BIGSERIAL NOT NULL,
    "user_id" BIGINT NOT NULL,
    "credential_id" TEXT NOT NULL,
    "public_key" TEXT NOT NULL,
    "counter" INTEGER NOT NULL DEFAULT 0,
    "transports" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "device_name" VARCHAR(64) NOT NULL,
    "backed_up" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMP(3),

    CONSTRAINT "webauthn_credential_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webauthn_challenge" (
    "id" BIGSERIAL NOT NULL,
    "challenge_hash" TEXT NOT NULL,
    "purpose" VARCHAR(16) NOT NULL,
    "user_id" BIGINT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webauthn_challenge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session" (
    "id" BIGSERIAL NOT NULL,
    "user_id" BIGINT NOT NULL,
    "organization_id" BIGINT,
    "refresh_token_hash" TEXT,
    "expires_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "revoked_reason" VARCHAR(32),
    "device_info" TEXT,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "device_fingerprint" TEXT,
    "is_suspicious" BOOLEAN NOT NULL DEFAULT false,
    "last_active_at" TIMESTAMP(3),
    "browser_name" VARCHAR(48),
    "browser_version" VARCHAR(32),
    "os_name" VARCHAR(48),
    "os_version" VARCHAR(32),
    "engine_name" VARCHAR(32),
    "device_type" VARCHAR(16),
    "device_model" VARCHAR(64),
    "ip_version" VARCHAR(8),
    "network_type" VARCHAR(16),
    "country_code" VARCHAR(2),
    "region" VARCHAR(96),
    "city" VARCHAR(96),
    "last_ip_address" TEXT,
    "last_user_agent" TEXT,
    "login_method" VARCHAR(24),
    "client_app" VARCHAR(48),
    "client_version" VARCHAR(32),
    "client_locale" VARCHAR(16),
    "client_tz" VARCHAR(64),
    "client_screen" VARCHAR(24),
    "client_info" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization" (
    "id" BIGSERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "logo_url" TEXT,
    "brand_color" TEXT,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "locale" VARCHAR(10) NOT NULL DEFAULT 'en-US',
    "content_base_locale" VARCHAR(8) NOT NULL DEFAULT 'lo',
    "currency_code" VARCHAR(3) NOT NULL DEFAULT 'USD',
    "vat_rate_bps" INTEGER NOT NULL DEFAULT 0,
    "prices_include_vat" BOOLEAN NOT NULL DEFAULT true,
    "business_legal_name" TEXT,
    "vat_id" TEXT,
    "billing_email" TEXT,
    "support_tier" TEXT,
    "billing_address" TEXT,
    "status" "OrganizationStatus" NOT NULL DEFAULT 'ACTIVE',
    "status_reason" TEXT,
    "status_changed_at" TIMESTAMP(3),
    "status_changed_by_id" BIGINT,
    "deletion_scheduled_at" TIMESTAMP(3),
    "settings" JSONB DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "organization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_member" (
    "id" BIGSERIAL NOT NULL,
    "user_id" BIGINT NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "role_id" BIGINT,
    "is_owner" BOOLEAN NOT NULL DEFAULT false,
    "invited_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "invited_by_id" BIGINT,
    "invitation_expires_at" TIMESTAMP(3),
    "invitation_token_hash" TEXT,
    "accepted_at" TIMESTAMP(3),
    "last_active_at" TIMESTAMP(3),
    "default_branch_id" BIGINT,
    "department_id" BIGINT,
    "staff_id" TEXT,
    "staff_title" TEXT,
    "staff_note" TEXT,
    "barcode" TEXT,
    "badge_token" TEXT,
    "badge_expiry_mode" TEXT NOT NULL DEFAULT 'NONE',
    "badge_expires_at" TIMESTAMP(3),
    "badge_generated_at" TIMESTAMP(3),
    "status" "MemberStatus" NOT NULL DEFAULT 'ACTIVE',
    "status_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "organization_member_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_branch_access" (
    "member_id" BIGINT NOT NULL,
    "branch_id" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "member_branch_access_pkey" PRIMARY KEY ("member_id","branch_id")
);

-- CreateTable
CREATE TABLE "permission" (
    "id" BIGSERIAL NOT NULL,
    "code" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "description" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "permission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "role_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permission" (
    "role_id" BIGINT NOT NULL,
    "permission_id" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "role_permission_pkey" PRIMARY KEY ("role_id","permission_id")
);

-- CreateTable
CREATE TABLE "policy" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "role_id" BIGINT,
    "effect" "PolicyEffect" NOT NULL,
    "action" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "conditions" JSONB,
    "description" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "policy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "branch" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "slug" TEXT,
    "address" TEXT,
    "type" TEXT,
    "vertical" TEXT,
    "settings" JSONB DEFAULT '{}',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_main" BOOLEAN NOT NULL DEFAULT false,
    "phone" TEXT,
    "email" TEXT,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "currency_code" VARCHAR(3) NOT NULL DEFAULT 'USD',
    "locale" VARCHAR(10) NOT NULL DEFAULT 'en-US',
    "service_fee_bps" INTEGER NOT NULL DEFAULT 0,
    "barcode" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "branch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_department" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "color" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_department_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "entitlement_override" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "kind" TEXT,
    "code" TEXT,
    "enabled" BOOLEAN,
    "limit_value" INTEGER,
    "reason" TEXT,
    "granted_by_id" BIGINT,
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "entitlement_override_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "file" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "bucket" TEXT,
    "key" TEXT,
    "filename" TEXT,
    "content_type" TEXT,
    "size_bytes" INTEGER,
    "uploaded_by_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "file_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "program" (
    "id" BIGSERIAL NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_lo" TEXT,
    "description" TEXT,
    "homepage_url" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "program_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "program_release" (
    "id" BIGSERIAL NOT NULL,
    "program_id" BIGINT NOT NULL,
    "version" TEXT NOT NULL,
    "channel" "ProgramReleaseChannel" NOT NULL DEFAULT 'STABLE',
    "status" "ProgramReleaseStatus" NOT NULL DEFAULT 'DRAFT',
    "published_at" TIMESTAMP(3),
    "release_notes" TEXT,
    "release_notes_lo" TEXT,
    "published_by_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "program_release_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "program_release_asset" (
    "id" BIGSERIAL NOT NULL,
    "release_id" BIGINT NOT NULL,
    "platform" "ProgramPlatform" NOT NULL,
    "arch" "ProgramAssetArch" NOT NULL,
    "kind" "ProgramAssetKind" NOT NULL,
    "filename" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" TEXT,
    "content_type" TEXT NOT NULL DEFAULT 'application/octet-stream',
    "storage_key" TEXT,
    "external_url" TEXT,
    "uploaded_by_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "program_release_asset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "category" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "name" TEXT,
    "parent_id" BIGINT,
    "icon" TEXT,
    "color" TEXT,
    "description" TEXT,
    "barcode" TEXT,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "all_branches" BOOLEAN NOT NULL DEFAULT false,
    "branch_ids" BIGINT[] DEFAULT ARRAY[]::BIGINT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "name" TEXT,
    "legal_name" TEXT,
    "status" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "website" TEXT,
    "address" TEXT,
    "payment_terms" TEXT,
    "lead_time_days" INTEGER,
    "contract_start_date" TIMESTAMP(3),
    "materials" TEXT[],
    "rating" DOUBLE PRECISION,
    "avatar_hue" TEXT,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "supplier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_media" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "supplier_id" BIGINT,
    "file_id" BIGINT,
    "is_cover" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "supplier_media_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_currency" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "supplier_id" BIGINT NOT NULL,
    "currency_code" VARCHAR(3) NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "supplier_currency_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "name" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "birthday" TIMESTAMP(3),
    "gender" TEXT,
    "language" TEXT,
    "address_line" TEXT,
    "district" TEXT,
    "province" TEXT,
    "postal_code" TEXT,
    "country" TEXT,
    "company_name" TEXT,
    "vat_id" TEXT,
    "consent_sms" BOOLEAN NOT NULL DEFAULT false,
    "consent_sms_at" TIMESTAMP(3),
    "consent_email" BOOLEAN NOT NULL DEFAULT false,
    "consent_email_at" TIMESTAMP(3),
    "consent_chat" BOOLEAN NOT NULL DEFAULT false,
    "consent_chat_at" TIMESTAMP(3),
    "preferred_channel" TEXT NOT NULL DEFAULT 'NONE',
    "line_user_id" TEXT,
    "whatsapp_number" TEXT,
    "messenger_psid" TEXT,
    "loyalty_enrolled_at" TIMESTAMP(3),
    "acquisition_source" TEXT,
    "referrer_customer_id" BIGINT,
    "acquisition_campaign" TEXT,
    "acquisition_at" TIMESTAMP(3),
    "total_orders" INTEGER NOT NULL DEFAULT 0,
    "total_spent" INTEGER NOT NULL DEFAULT 0,
    "last_visit_at" TIMESTAMP(3),
    "first_visit_at" TIMESTAMP(3),
    "visit_count_30d" INTEGER NOT NULL DEFAULT 0,
    "visit_count_90d" INTEGER NOT NULL DEFAULT 0,
    "avg_order_value" INTEGER NOT NULL DEFAULT 0,
    "current_points_balance" INTEGER NOT NULL DEFAULT 0,
    "lifetime_points_earned" INTEGER NOT NULL DEFAULT 0,
    "lifetime_points_redeemed" INTEGER NOT NULL DEFAULT 0,
    "membership_tier_id" BIGINT,
    "tier_progress_value" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "merged_into_customer_id" BIGINT,
    "notes" TEXT,
    "erasure_requested_at" TIMESTAMP(3),
    "erasure_completed_at" TIMESTAMP(3),
    "erasure_requested_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "province" (
    "id" BIGSERIAL NOT NULL,
    "name_en" TEXT NOT NULL,
    "name_lao" TEXT,
    "country" TEXT NOT NULL DEFAULT 'LA',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "province_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "district" (
    "id" BIGSERIAL NOT NULL,
    "province_id" BIGINT NOT NULL,
    "name_en" TEXT NOT NULL,
    "name_lao" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "district_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_inventory" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "type" TEXT,
    "name" TEXT,
    "code" TEXT,
    "barcode" TEXT,
    "description" TEXT,
    "unit" TEXT,
    "category" TEXT,
    "branch_id" BIGINT,
    "supplier_id" BIGINT,
    "current_stock" INTEGER NOT NULL DEFAULT 0,
    "min_stock" INTEGER NOT NULL DEFAULT 0,
    "max_stock" INTEGER,
    "cost_per_unit" INTEGER,
    "status" TEXT,
    "batch_tracking" BOOLEAN NOT NULL DEFAULT false,
    "expiry_warn_days" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "modules_inventory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_inventory_media" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "modules_inventory_id" BIGINT,
    "file_id" BIGINT,
    "is_cover" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_inventory_media_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_inventory_damage" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "modules_inventory_id" BIGINT,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "reason_code" TEXT,
    "disposal_method" TEXT,
    "status" TEXT NOT NULL DEFAULT 'APPROVED',
    "photo_urls" JSONB NOT NULL DEFAULT '[]',
    "incident_date" TIMESTAMP(3),
    "cost_impact_cents" INTEGER NOT NULL DEFAULT 0,
    "reported_by" BIGINT,
    "approved_by" BIGINT,
    "approved_at" TIMESTAMP(3),
    "rejected_reason" TEXT,
    "stock_movement_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_inventory_damage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_stock_movement" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "modules_inventory_id" BIGINT,
    "qty" INTEGER,
    "type" TEXT,
    "reference" TEXT,
    "notes" TEXT,
    "created_by" BIGINT,
    "modules_inventory_batch_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_stock_movement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_stock_receipt" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "modules_inventory_id" BIGINT,
    "supplier_id" BIGINT,
    "quantity" INTEGER,
    "unit_cost_cents" INTEGER NOT NULL DEFAULT 0,
    "reference_no" TEXT,
    "batch_no" TEXT,
    "expiry_date" TIMESTAMP(3),
    "manufacturing_date" TIMESTAMP(3),
    "attachment_url" TEXT,
    "notes" TEXT,
    "stock_movement_id" BIGINT,
    "created_by" BIGINT,
    "modules_inventory_batch_id" BIGINT,
    "modules_purchase_order_receipt_line_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_stock_receipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_inventory_batch" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "modules_inventory_id" BIGINT,
    "batch_no" TEXT,
    "manufacturing_date" TIMESTAMP(3),
    "expiry_date" TIMESTAMP(3),
    "qty_received" INTEGER NOT NULL DEFAULT 0,
    "qty_remaining" INTEGER NOT NULL DEFAULT 0,
    "unit_cost" INTEGER NOT NULL DEFAULT 0,
    "supplier_id" BIGINT,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_inventory_batch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_inventory_settings" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "damage_approval_threshold_cents" INTEGER NOT NULL DEFAULT 0,
    "damage_default_disposal" TEXT NOT NULL DEFAULT 'DISPOSED',
    "receipt_default_supplier_id" BIGINT,
    "prefill_last_unit_cost" BOOLEAN NOT NULL DEFAULT true,
    "expiry_warn_days" INTEGER NOT NULL DEFAULT 7,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_inventory_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_measurement_unit" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "code" TEXT,
    "barcode" TEXT,
    "name" TEXT,
    "symbol" TEXT,
    "family" TEXT,
    "conversion_factor" DECIMAL(18,9),
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "modules_measurement_unit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_product" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "modules_inventory_id" BIGINT,
    "category_id" BIGINT,
    "name" TEXT,
    "sku" TEXT,
    "description" TEXT,
    "price_sale" INTEGER,
    "price_cost" INTEGER,
    "barcode" TEXT,
    "status" TEXT,
    "unit" TEXT,
    "low_stock_threshold" INTEGER,
    "on_sale" BOOLEAN NOT NULL DEFAULT true,
    "mark_as_new" BOOLEAN NOT NULL DEFAULT false,
    "mark_as_promotion" BOOLEAN NOT NULL DEFAULT false,
    "is_recommended" BOOLEAN NOT NULL DEFAULT false,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "tags" TEXT[],
    "branch_ids" BIGINT[] DEFAULT ARRAY[]::BIGINT[],
    "compare_at_price" INTEGER,
    "brand" TEXT,
    "batch_tracking" BOOLEAN NOT NULL DEFAULT false,
    "expiry_warn_days" INTEGER,
    "limit_selling_time" BOOLEAN NOT NULL DEFAULT false,
    "selling_windows" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "modules_product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_product_media" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "modules_product_id" BIGINT,
    "file_id" BIGINT,
    "is_cover" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modules_product_media_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_variant" (
    "id" BIGSERIAL NOT NULL,
    "modules_product_id" BIGINT,
    "organization_id" BIGINT,
    "name" TEXT,
    "options" JSONB NOT NULL DEFAULT '{}',
    "price_adjustment" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_variant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_product_stock_item" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "modules_product_id" BIGINT,
    "branch_id" BIGINT,
    "qty_on_hand" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_product_stock_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_variant_stock_item" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "modules_product_id" BIGINT,
    "modules_variant_id" BIGINT,
    "branch_id" BIGINT,
    "qty_on_hand" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_variant_stock_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_product_batch" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "modules_product_id" BIGINT,
    "modules_variant_id" BIGINT,
    "branch_id" BIGINT,
    "batch_no" TEXT,
    "manufacturing_date" TIMESTAMP(3),
    "expiry_date" TIMESTAMP(3),
    "qty_received" INTEGER NOT NULL DEFAULT 0,
    "qty_remaining" INTEGER NOT NULL DEFAULT 0,
    "unit_cost" INTEGER NOT NULL DEFAULT 0,
    "supplier_id" BIGINT,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_product_batch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_product_stock_movement" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "modules_product_id" BIGINT,
    "modules_variant_id" BIGINT,
    "branch_id" BIGINT,
    "qty" INTEGER,
    "type" TEXT,
    "reference" TEXT,
    "note" TEXT,
    "created_by" BIGINT,
    "modules_product_batch_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modules_product_stock_movement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_menu" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "category_id" BIGINT,
    "branch_ids" BIGINT[] DEFAULT ARRAY[]::BIGINT[],
    "name" TEXT,
    "description" TEXT,
    "barcode" TEXT,
    "image_url" TEXT,
    "gallery_urls" TEXT[],
    "on_sale" BOOLEAN NOT NULL DEFAULT true,
    "mark_as_new" BOOLEAN NOT NULL DEFAULT false,
    "mark_as_promotion" BOOLEAN NOT NULL DEFAULT false,
    "is_recommended" BOOLEAN NOT NULL DEFAULT false,
    "limit_selling_time" BOOLEAN NOT NULL DEFAULT false,
    "selling_windows" JSONB,
    "available_from" TEXT,
    "available_to" TEXT,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "tags" TEXT[],
    "modules_kitchen_ids" BIGINT[],
    "prep_minutes" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "modules_menu_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_menu_media" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "modules_menu_id" BIGINT,
    "file_id" BIGINT,
    "is_cover" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_menu_media_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_menu_modifier_group" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "name" TEXT,
    "description" TEXT,
    "type" TEXT,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "min_select" INTEGER NOT NULL DEFAULT 1,
    "max_select" INTEGER NOT NULL DEFAULT 1,
    "modules_menu_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_menu_modifier_group_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_menu_modifier_group_option" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "modules_menu_modifier_group_id" BIGINT,
    "name" TEXT,
    "price" INTEGER,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_menu_modifier_group_option_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_menu_modifier_group_option_cost_recipe" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "modules_menu_modifier_group_option_id" BIGINT,
    "modules_inventory_id" BIGINT,
    "quantity" INTEGER,
    "unit" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_menu_modifier_group_option_cost_recipe_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_menu_portion_set" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "branch_ids" BIGINT[] DEFAULT ARRAY[]::BIGINT[],
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "price_rule" TEXT NOT NULL DEFAULT 'MAX',
    "surcharge_minor" INTEGER NOT NULL DEFAULT 0,
    "multiplier_bps" INTEGER NOT NULL DEFAULT 10000,
    "extra_step_minor" INTEGER NOT NULL DEFAULT 0,
    "extra_step_bps" INTEGER NOT NULL DEFAULT 0,
    "category_ids" BIGINT[] DEFAULT ARRAY[]::BIGINT[],
    "rounding_step" INTEGER NOT NULL DEFAULT 0,
    "rounding_mode" TEXT NOT NULL DEFAULT 'UP',
    "max_portions" INTEGER NOT NULL DEFAULT 2,
    "allow_uneven" BOOLEAN NOT NULL DEFAULT false,
    "require_same_size" BOOLEAN NOT NULL DEFAULT true,
    "barcode" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "modules_menu_portion_set_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_menu_portion_set_size" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "portion_set_id" BIGINT NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "label" TEXT NOT NULL,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_menu_portion_set_size_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_menu_portion_set_member" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "portion_set_id" BIGINT NOT NULL,
    "modules_menu_id" BIGINT NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_menu_portion_set_member_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_inventory_fractional_residue" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "branch_id" BIGINT NOT NULL DEFAULT 0,
    "modules_inventory_id" BIGINT NOT NULL,
    "consumed_num" BIGINT NOT NULL DEFAULT 0,
    "den" INTEGER NOT NULL DEFAULT 12000,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modules_inventory_fractional_residue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_sales_channel" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'DELIVERY_PLATFORM',
    "color" TEXT,
    "icon" TEXT,
    "description" TEXT,
    "branch_ids" BIGINT[],
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "is_base" BOOLEAN NOT NULL DEFAULT false,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "markup_type" TEXT NOT NULL DEFAULT 'NONE',
    "markup_value" INTEGER NOT NULL DEFAULT 0,
    "rounding_step" INTEGER NOT NULL DEFAULT 0,
    "rounding_mode" TEXT NOT NULL DEFAULT 'UP',
    "commission_bps" INTEGER NOT NULL DEFAULT 0,
    "barcode" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "modules_sales_channel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_sales_channel_media" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "modules_sales_channel_id" BIGINT,
    "file_id" BIGINT,
    "is_cover" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_sales_channel_media_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_menu_channel_setting" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "modules_menu_id" BIGINT NOT NULL,
    "channel_id" BIGINT NOT NULL,
    "is_available" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_menu_channel_setting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_menu_option_channel_price" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "modules_menu_id" BIGINT NOT NULL,
    "modules_menu_modifier_group_option_id" BIGINT NOT NULL,
    "channel_id" BIGINT NOT NULL,
    "price" INTEGER,
    "is_available" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_menu_option_channel_price_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_product_channel_price" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "modules_product_id" BIGINT NOT NULL,
    "modules_variant_id" BIGINT,
    "channel_id" BIGINT NOT NULL,
    "price" INTEGER,
    "is_available" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modules_product_channel_price_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_order" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "branch_id" BIGINT,
    "subtotal" INTEGER NOT NULL DEFAULT 0,
    "discount" INTEGER NOT NULL DEFAULT 0,
    "vat" INTEGER NOT NULL DEFAULT 0,
    "total" INTEGER,
    "payment_method" TEXT,
    "status" TEXT,
    "order_number" TEXT NOT NULL,
    "terminal_ref" TEXT,
    "queue_number" INTEGER,
    "customer_name" TEXT,
    "table_id" BIGINT,
    "session_id" BIGINT,
    "order_type" TEXT,
    "pickup_at" TIMESTAMP(3),
    "accepted_at" TIMESTAMP(3),
    "note" TEXT,
    "tendered_cents" INTEGER,
    "change_cents" INTEGER,
    "tender_currency_code" VARCHAR(3),
    "tender_amount_minor" INTEGER,
    "exchange_rate" DECIMAL(18,9),
    "catalog_exchange_rate" DECIMAL(18,9),
    "payment_reference" TEXT,
    "external_local_id" TEXT,
    "vertical" TEXT,
    "idempotency_key" TEXT,
    "idempotency_hash" TEXT,
    "held_from_id" BIGINT,
    "pos_session_id" BIGINT,
    "channel_id" BIGINT,
    "channel_commission_bps" INTEGER NOT NULL DEFAULT 0,
    "guest_hold_until" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by" TEXT,
    "cancel_reason_code" TEXT,
    "cancel_reason_note" TEXT,
    "customer_id" BIGINT,
    "applied_coupon_id" BIGINT,
    "applied_coupon_code" TEXT,
    "applied_voucher_id" BIGINT,
    "points_earned" INTEGER NOT NULL DEFAULT 0,
    "points_redeemed" INTEGER NOT NULL DEFAULT 0,
    "tier_discount_bps" INTEGER NOT NULL DEFAULT 0,
    "created_by_user_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "sale_order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "guest_cancel_request" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "branch_id" BIGINT,
    "sale_order_id" BIGINT NOT NULL,
    "session_id" BIGINT,
    "scope" TEXT NOT NULL DEFAULT 'ORDER',
    "line_ids" JSONB NOT NULL DEFAULT '[]',
    "reason_code" TEXT,
    "reason_note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "decided_at" TIMESTAMP(3),
    "decided_by_user_id" BIGINT,
    "decision_note" TEXT,
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "guest_cancel_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_order_line" (
    "id" BIGSERIAL NOT NULL,
    "sale_order_id" BIGINT,
    "product_id" BIGINT,
    "variant_id" BIGINT,
    "product_name" TEXT,
    "quantity" INTEGER,
    "weight_g" INTEGER,
    "unit_price" INTEGER,
    "unit_price_per_kg" INTEGER,
    "discount" INTEGER NOT NULL DEFAULT 0,
    "line_total" INTEGER,
    "note" TEXT,
    "line_status" TEXT NOT NULL DEFAULT 'NEW',
    "kitchen_station_id" BIGINT,
    "kitchen_print_count" INTEGER NOT NULL DEFAULT 0,
    "kitchen_printed_at" TIMESTAMP(3),
    "fired_at" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "ready_at" TIMESTAMP(3),
    "ready_by" BIGINT,
    "served_at" TIMESTAMP(3),
    "served_by" BIGINT,
    "fired_by" BIGINT,
    "modifiers" JSONB NOT NULL DEFAULT '[]',
    "combo_id" BIGINT,
    "combo_group_id" VARCHAR(64),
    "combo_name" TEXT,
    "combo_slot_name" TEXT,
    "combo_slot_index" INTEGER,
    "combo_units" INTEGER,
    "combo_line_total" INTEGER,
    "combo_list_total" INTEGER,
    "combo_component_id" BIGINT,
    "combo_option_id" BIGINT,
    "combo_item_type" TEXT,
    "combo_extra_total" INTEGER,
    "portion_set_id" BIGINT,
    "portion_plate_id" VARCHAR(64),
    "portion_set_name" TEXT,
    "portion_size_code" VARCHAR(64),
    "portion_size_label" TEXT,
    "portion_index" INTEGER,
    "portion_num" INTEGER,
    "portion_den" INTEGER,
    "portion_rule" VARCHAR(16),
    "portion_surcharge_minor" INTEGER,
    "portion_multiplier_bps" INTEGER,
    "portion_extra_step_minor" INTEGER,
    "portion_extra_step_bps" INTEGER,
    "portion_line_total" INTEGER,
    "portion_list_total" INTEGER,
    "portion_extra_total" INTEGER,
    "portion_pricing_version" INTEGER,
    "external_line_local_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "sale_order_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_order_payment" (
    "id" BIGSERIAL NOT NULL,
    "sale_order_id" BIGINT,
    "method" TEXT,
    "provider" TEXT,
    "amount_cents" INTEGER,
    "reference" TEXT,
    "tendered_cents" INTEGER,
    "change_cents" INTEGER,
    "tender_currency_code" VARCHAR(3),
    "tender_amount_minor" INTEGER,
    "exchange_rate" DECIMAL(18,9),
    "catalog_exchange_rate" DECIMAL(18,9),
    "client_leg_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "sale_order_payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_order_line_modules_product" (
    "id" BIGSERIAL NOT NULL,
    "sale_order_line_id" BIGINT,
    "modules_product_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "sale_order_line_modules_product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_order_line_modules_menu" (
    "id" BIGSERIAL NOT NULL,
    "sale_order_line_id" BIGINT,
    "modules_menu_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "sale_order_line_modules_menu_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_sale_order_discount" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "sale_order_id" BIGINT NOT NULL,
    "sale_order_line_id" BIGINT,
    "scope" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "target_kind" TEXT,
    "target_id" BIGINT,
    "target_label" TEXT,
    "discount_type" TEXT NOT NULL,
    "discount_value" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "base_amount" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT,
    "reason_code" TEXT,
    "applied_by_user_id" BIGINT,
    "approved_by_user_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_sale_order_discount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_stock_transfer" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "reference" TEXT NOT NULL,
    "from_branch_id" BIGINT,
    "to_branch_id" BIGINT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "notes" TEXT,
    "requested_by_user_id" BIGINT,
    "approved_by_user_id" BIGINT,
    "received_by_user_id" BIGINT,
    "approved_at" TIMESTAMP(3),
    "in_transit_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "rejected_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_stock_transfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_stock_transfer_line" (
    "id" BIGSERIAL NOT NULL,
    "transfer_id" BIGINT,
    "source_inventory_id" BIGINT,
    "destination_inventory_id" BIGINT,
    "quantity" INTEGER,
    "unit" TEXT,
    "note" TEXT,
    "received_quantity" INTEGER,
    "damaged_quantity" INTEGER NOT NULL DEFAULT 0,
    "receive_note" TEXT,
    "receive_photo_url" TEXT,
    "received_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_stock_transfer_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_stock_request" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "reference" TEXT NOT NULL,
    "requesting_branch_id" BIGINT,
    "supplying_branch_id" BIGINT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "needed_by" TIMESTAMP(3),
    "note" TEXT,
    "reject_reason" TEXT,
    "close_reason" TEXT,
    "parent_request_id" BIGINT,
    "requested_by_user_id" BIGINT,
    "reviewed_by_user_id" BIGINT,
    "dispatched_by_user_id" BIGINT,
    "received_by_user_id" BIGINT,
    "submitted_at" TIMESTAMP(3),
    "reviewed_at" TIMESTAMP(3),
    "dispatched_at" TIMESTAMP(3),
    "received_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_stock_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_stock_request_line" (
    "id" BIGSERIAL NOT NULL,
    "request_id" BIGINT,
    "source_inventory_id" BIGINT,
    "destination_inventory_id" BIGINT,
    "item_name_snapshot" TEXT,
    "item_code_snapshot" TEXT,
    "unit" TEXT,
    "requested_quantity" INTEGER NOT NULL,
    "approved_quantity" INTEGER,
    "dispatched_quantity" INTEGER NOT NULL DEFAULT 0,
    "received_quantity" INTEGER NOT NULL DEFAULT 0,
    "damaged_quantity" INTEGER NOT NULL DEFAULT 0,
    "line_status" TEXT NOT NULL DEFAULT 'PENDING',
    "reject_reason" TEXT,
    "requester_note" TEXT,
    "approver_note" TEXT,
    "receive_note" TEXT,
    "receive_photo_url" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_stock_request_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_stock_request_event" (
    "id" BIGSERIAL NOT NULL,
    "request_id" BIGINT,
    "type" TEXT NOT NULL,
    "actor_user_id" BIGINT,
    "message" TEXT,
    "payload" JSONB,
    "client_action_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_stock_request_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_purchase_order" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "supplier_id" BIGINT,
    "ship_to_branch_id" BIGINT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "expected_date" TIMESTAMP(3),
    "subtotal" INTEGER NOT NULL DEFAULT 0,
    "vat" INTEGER NOT NULL DEFAULT 0,
    "freight" INTEGER NOT NULL DEFAULT 0,
    "total" INTEGER NOT NULL DEFAULT 0,
    "currency_code" VARCHAR(3),
    "exchange_rate" DECIMAL(18,9),
    "total_base" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "reference" TEXT NOT NULL,
    "created_by_user_id" BIGINT,
    "sent_at" TIMESTAMP(3),
    "received_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "payment_due_date" TIMESTAMP(3),
    "credit_limit" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_purchase_order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_purchase_order_line" (
    "id" BIGSERIAL NOT NULL,
    "purchase_order_id" BIGINT,
    "modules_inventory_id" BIGINT,
    "description" TEXT,
    "quantity_ordered" INTEGER,
    "quantity_received" INTEGER NOT NULL DEFAULT 0,
    "unit" TEXT,
    "unit_price" INTEGER NOT NULL DEFAULT 0,
    "line_total" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_purchase_order_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_purchase_order_receipt" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "purchase_order_id" BIGINT,
    "currency_code" VARCHAR(3),
    "exchange_rate" DECIMAL(18,9),
    "total_payment" INTEGER NOT NULL DEFAULT 0,
    "total_payment_base" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "received_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_purchase_order_receipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_purchase_order_receipt_line" (
    "id" BIGSERIAL NOT NULL,
    "receipt_id" BIGINT,
    "purchase_order_line_id" BIGINT,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "damaged_quantity" INTEGER NOT NULL DEFAULT 0,
    "unit" TEXT,
    "unit_price" INTEGER NOT NULL DEFAULT 0,
    "line_total" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_purchase_order_receipt_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_prep_item" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "output_inventory_id" BIGINT,
    "name" TEXT,
    "branch_id" BIGINT,
    "station_type" TEXT,
    "batch_yield_qty" INTEGER NOT NULL DEFAULT 1,
    "shelf_life_hours" INTEGER,
    "notes" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "barcode" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_prep_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_prep_item_line" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "prep_item_id" BIGINT,
    "modules_inventory_id" BIGINT,
    "quantity" INTEGER,
    "unit" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_prep_item_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_prep_batch" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "prep_item_id" BIGINT,
    "branch_id" BIGINT,
    "batches" INTEGER NOT NULL DEFAULT 1,
    "produced_qty" INTEGER NOT NULL DEFAULT 0,
    "produced_unit" TEXT,
    "batch_cost" INTEGER NOT NULL DEFAULT 0,
    "wasted_qty" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'COMPLETED',
    "expires_at" TIMESTAMP(3),
    "forced" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_prep_batch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_prep_batch_line" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "prep_batch_id" BIGINT,
    "modules_inventory_id" BIGINT,
    "name_snapshot" TEXT,
    "quantity_consumed" INTEGER NOT NULL DEFAULT 0,
    "unit" TEXT,
    "unit_cost" INTEGER NOT NULL DEFAULT 0,
    "line_cost" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_prep_batch_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_kitchen" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "branch_id" BIGINT,
    "name" TEXT,
    "station_type" TEXT NOT NULL DEFAULT 'GENERAL',
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "ticket_mode" TEXT NOT NULL DEFAULT 'PRINT',
    "printer_target" TEXT,
    "printer_ip" TEXT,
    "printer_port" INTEGER,
    "notes" TEXT,
    "barcode" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "modules_kitchen_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_table" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "branch_id" BIGINT,
    "name" TEXT,
    "code" TEXT,
    "barcode" TEXT,
    "capacity" INTEGER NOT NULL DEFAULT 2,
    "status" TEXT NOT NULL DEFAULT 'AVAILABLE',
    "position_x" INTEGER,
    "position_y" INTEGER,
    "zone" TEXT,
    "notes" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "qr_token" TEXT,
    "qr_expiry_mode" TEXT NOT NULL DEFAULT 'NONE',
    "qr_expires_at" TIMESTAMP(3),
    "qr_duration_minutes" INTEGER,
    "qr_generated_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "modules_table_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_table_media" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "modules_table_id" BIGINT,
    "file_id" BIGINT,
    "is_cover" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_table_media_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_reservation" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "reference" TEXT NOT NULL,
    "branch_id" BIGINT,
    "table_id" BIGINT,
    "customer_id" BIGINT,
    "guest_name" TEXT,
    "guest_phone" TEXT,
    "guest_email" TEXT,
    "party_size" INTEGER NOT NULL DEFAULT 2,
    "reserved_at" TIMESTAMP(3),
    "duration_minutes" INTEGER NOT NULL DEFAULT 90,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "cancelled_at" TIMESTAMP(3),
    "confirmed_at" TIMESTAMP(3),
    "seated_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "cancellation_reason" TEXT,
    "created_by_user_id" BIGINT,
    "deposit_required" BOOLEAN NOT NULL DEFAULT false,
    "deposit_amount" INTEGER,
    "deposit_paid" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "modules_reservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_reservation_media" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "modules_reservation_id" BIGINT,
    "file_id" BIGINT,
    "is_cover" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_reservation_media_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_table_session" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "branch_id" BIGINT,
    "table_id" BIGINT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "opened_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMP(3),
    "token_snapshot" TEXT,
    "reservation_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_table_session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_table_transfer" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "branch_id" BIGINT,
    "action" TEXT NOT NULL,
    "target_table_id" BIGINT,
    "target_session_id" BIGINT,
    "source_table_ids" BIGINT[],
    "source_session_ids" BIGINT[],
    "moved_order_ids" BIGINT[],
    "moved_line_ids" BIGINT[] DEFAULT ARRAY[]::BIGINT[],
    "performed_by_user_id" BIGINT,
    "reason" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_table_transfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_service_call" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "branch_id" BIGINT,
    "table_id" BIGINT,
    "session_id" BIGINT,
    "kind" TEXT NOT NULL DEFAULT 'GUEST_ASSISTANCE',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),
    "resolved_by" BIGINT,
    "sale_order_id" BIGINT,
    "sale_order_line_id" BIGINT,
    "kitchen_station_id" BIGINT,
    "item_name" TEXT,
    "item_quantity" INTEGER,
    "order_number" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_service_call_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_device" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "branch_id" BIGINT,
    "device_type" TEXT,
    "name" TEXT,
    "identifier" TEXT,
    "pairing_code" TEXT,
    "status" TEXT NOT NULL DEFAULT 'INACTIVE',
    "printer_target" TEXT,
    "config" JSONB NOT NULL DEFAULT '{}',
    "last_seen_at" TIMESTAMP(3),
    "paired_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_device_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_print_bridge" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "branch_id" BIGINT,
    "install_id" TEXT NOT NULL,
    "name" TEXT,
    "token_hash" TEXT,
    "token_prefix" TEXT,
    "token_issued_at" TIMESTAMP(3),
    "token_revoked_at" TIMESTAMP(3),
    "enroll_code_hash" TEXT,
    "enroll_expires_at" TIMESTAMP(3),
    "enroll_attempts" INTEGER NOT NULL DEFAULT 0,
    "version" TEXT,
    "hostname" TEXT,
    "platform" TEXT,
    "arch" TEXT,
    "interfaces" JSONB NOT NULL DEFAULT '[]',
    "printers" JSONB NOT NULL DEFAULT '[]',
    "printers_at" TIMESTAMP(3),
    "registry_printers" JSONB NOT NULL DEFAULT '[]',
    "registry_at" TIMESTAMP(3),
    "net_warning" TEXT,
    "last_seen_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_print_bridge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_print_job" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "branch_id" BIGINT,
    "bridge_id" BIGINT NOT NULL,
    "client_job_id" TEXT NOT NULL,
    "client_id" TEXT,
    "created_by" BIGINT,
    "kind" TEXT NOT NULL DEFAULT 'RECEIPT',
    "label" TEXT,
    "target_ip" TEXT,
    "target_port" INTEGER NOT NULL DEFAULT 9100,
    "printer_id" TEXT,
    "role" TEXT,
    "failed_over" BOOLEAN NOT NULL DEFAULT false,
    "requested_bridge_id" BIGINT,
    "payload_bytes" INTEGER NOT NULL,
    "payload_sha256" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 3,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "claimed_at" TIMESTAMP(3),
    "claim_expires_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "error_reason" TEXT,
    "error_detail" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modules_print_job_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_print_job_payload" (
    "job_id" BIGINT NOT NULL,
    "payload_base64" TEXT,
    "document" JSONB,

    CONSTRAINT "modules_print_job_payload_pkey" PRIMARY KEY ("job_id")
);

-- CreateTable
CREATE TABLE "modules_print_device_pairing" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "branch_id" BIGINT,
    "install_id" TEXT NOT NULL,
    "label" TEXT,
    "bridge_id" BIGINT,
    "routes" JSONB NOT NULL DEFAULT '{}',
    "failover_enabled" BOOLEAN NOT NULL DEFAULT true,
    "last_seen_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_print_device_pairing_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_print_pairing_session" (
    "id" BIGSERIAL NOT NULL,
    "code_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "install_id" TEXT NOT NULL,
    "hostname" TEXT,
    "platform" TEXT,
    "arch" TEXT,
    "version" TEXT,
    "claimed_at" TIMESTAMP(3),
    "claimed_organization_id" BIGINT,
    "claimed_branch_id" BIGINT,
    "claimed_by_user_id" BIGINT,
    "bridge_id" BIGINT,
    "claimed_org_name" TEXT,
    "claimed_branch_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modules_print_pairing_session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_shift" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "branch_id" BIGINT,
    "user_id" BIGINT,
    "role" TEXT,
    "start_at" TIMESTAMP(3),
    "end_at" TIMESTAMP(3),
    "break_minutes" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_shift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_time_clock_entry" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "branch_id" BIGINT,
    "user_id" BIGINT,
    "shift_id" BIGINT,
    "clock_in_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "clock_out_at" TIMESTAMP(3),
    "break_seconds" INTEGER NOT NULL DEFAULT 0,
    "is_on_break" BOOLEAN NOT NULL DEFAULT false,
    "break_started_at" TIMESTAMP(3),
    "notes" TEXT,
    "business_date" TIMESTAMP(3),
    "policy_id" BIGINT,
    "shift_template_id" BIGINT,
    "work_location_id" BIGINT,
    "check_in_status" TEXT,
    "check_out_status" TEXT,
    "daily_status" TEXT,
    "late_minutes" INTEGER,
    "early_leave_minutes" INTEGER,
    "overtime_minutes" INTEGER,
    "worked_minutes" INTEGER,
    "check_in_latitude" DECIMAL(9,6),
    "check_in_longitude" DECIMAL(9,6),
    "check_in_accuracy_m" INTEGER,
    "check_in_distance_m" INTEGER,
    "check_in_geo_verdict" TEXT,
    "check_out_latitude" DECIMAL(9,6),
    "check_out_longitude" DECIMAL(9,6),
    "check_out_accuracy_m" INTEGER,
    "check_out_distance_m" INTEGER,
    "check_out_geo_verdict" TEXT,
    "source" TEXT NOT NULL DEFAULT 'POS',
    "device_install_id" TEXT,
    "external_local_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_time_clock_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_attendance_policy" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "branch_id" BIGINT NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "work_start_minutes" INTEGER NOT NULL DEFAULT 510,
    "work_end_minutes" INTEGER NOT NULL DEFAULT 1050,
    "late_grace_minutes" INTEGER NOT NULL DEFAULT 10,
    "critical_late_minutes" INTEGER NOT NULL DEFAULT 30,
    "early_leave_grace_minutes" INTEGER NOT NULL DEFAULT 10,
    "overtime_after_minutes" INTEGER NOT NULL DEFAULT 0,
    "half_day_threshold_minutes" INTEGER NOT NULL DEFAULT 240,
    "lunch_start_minutes" INTEGER,
    "lunch_end_minutes" INTEGER,
    "working_weekdays" INTEGER NOT NULL DEFAULT 63,
    "gps_enabled" BOOLEAN NOT NULL DEFAULT false,
    "gps_required_check_in" BOOLEAN NOT NULL DEFAULT false,
    "gps_required_check_out" BOOLEAN NOT NULL DEFAULT false,
    "gps_radius_m" INTEGER NOT NULL DEFAULT 100,
    "gps_max_accuracy_m" INTEGER NOT NULL DEFAULT 100,
    "allow_offline" BOOLEAN NOT NULL DEFAULT true,
    "auto_checkout_after_minutes" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_attendance_policy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_work_location" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "branch_id" BIGINT,
    "name" TEXT NOT NULL,
    "latitude" DECIMAL(9,6) NOT NULL,
    "longitude" DECIMAL(9,6) NOT NULL,
    "radius_m" INTEGER NOT NULL DEFAULT 100,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "modules_work_location_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_shift_template" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "branch_id" BIGINT,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "start_minutes" INTEGER NOT NULL,
    "end_minutes" INTEGER NOT NULL,
    "crosses_midnight" BOOLEAN NOT NULL DEFAULT false,
    "break_minutes" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "late_grace_minutes" INTEGER,
    "critical_late_minutes" INTEGER,
    "early_leave_grace_minutes" INTEGER,
    "overtime_after_minutes" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "modules_shift_template_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_attendance_assignment" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "user_id" BIGINT NOT NULL,
    "branch_id" BIGINT,
    "policy_id" BIGINT,
    "shift_template_id" BIGINT,
    "team_id" BIGINT,
    "effective_from" TIMESTAMP(3) NOT NULL,
    "effective_to" TIMESTAMP(3),
    "work_start_minutes" INTEGER,
    "work_end_minutes" INTEGER,
    "late_grace_minutes" INTEGER,
    "critical_late_minutes" INTEGER,
    "early_leave_grace_minutes" INTEGER,
    "overtime_after_minutes" INTEGER,
    "working_weekdays" INTEGER,
    "gps_enabled" BOOLEAN,
    "gps_required_check_in" BOOLEAN,
    "gps_required_check_out" BOOLEAN,
    "gps_radius_m" INTEGER,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_attendance_assignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_attendance_correction" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "branch_id" BIGINT,
    "entry_id" BIGINT,
    "user_id" BIGINT NOT NULL,
    "business_date" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "requested_check_in_at" TIMESTAMP(3),
    "requested_check_out_at" TIMESTAMP(3),
    "requested_daily_status" TEXT,
    "reason" TEXT NOT NULL,
    "requested_by_user_id" BIGINT NOT NULL,
    "reviewed_by_user_id" BIGINT,
    "reviewed_at" TIMESTAMP(3),
    "review_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_attendance_correction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_attendance_event" (
    "id" BIGSERIAL NOT NULL,
    "entry_id" BIGINT NOT NULL,
    "organization_id" BIGINT,
    "seq" INTEGER NOT NULL DEFAULT 0,
    "type" TEXT NOT NULL,
    "actor_user_id" BIGINT,
    "reason" TEXT,
    "before_json" JSONB,
    "after_json" JSONB,
    "external_op_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_attendance_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_attendance_day_exception" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "branch_id" BIGINT,
    "date" TIMESTAMP(3) NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'HOLIDAY',
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_attendance_day_exception_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_cash_handover" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "branch_id" BIGINT,
    "business_date" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ISSUED',
    "issued_by_user_id" BIGINT,
    "issued_to_user_id" BIGINT,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "issue_note" TEXT,
    "received_by_user_id" BIGINT,
    "received_at" TIMESTAMP(3),
    "receive_note" TEXT,
    "returned_by_user_id" BIGINT,
    "returned_to_user_id" BIGINT,
    "returned_at" TIMESTAMP(3),
    "return_note" TEXT,
    "reconciled_by_user_id" BIGINT,
    "reconciled_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "status_note" TEXT,
    "return_approved_by_user_id" BIGINT,
    "return_approved_at" TIMESTAMP(3),
    "return_approval_note" TEXT,
    "amended_at" TIMESTAMP(3),
    "amend_count" INTEGER NOT NULL DEFAULT 0,
    "shift_id" BIGINT,
    "created_by_user_id" BIGINT,
    "external_local_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_cash_handover_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_cash_handover_line" (
    "id" BIGSERIAL NOT NULL,
    "cash_handover_id" BIGINT,
    "currency_code" VARCHAR(3) NOT NULL DEFAULT 'LAK',
    "issued_amount_cents" INTEGER NOT NULL DEFAULT 0,
    "returned_amount_cents" INTEGER NOT NULL DEFAULT 0,
    "received_amount_cents" INTEGER NOT NULL DEFAULT 0,
    "approved_return_cents" INTEGER NOT NULL DEFAULT 0,
    "variance_cents" INTEGER NOT NULL DEFAULT 0,
    "expected_return_cents" INTEGER,
    "cash_sales_cents" INTEGER NOT NULL DEFAULT 0,
    "paid_in_cents" INTEGER NOT NULL DEFAULT 0,
    "paid_out_cents" INTEGER NOT NULL DEFAULT 0,
    "safe_drop_cents" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_cash_handover_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_cash_handover_denomination" (
    "id" BIGSERIAL NOT NULL,
    "cash_handover_id" BIGINT NOT NULL,
    "leg" TEXT NOT NULL,
    "currency_code" VARCHAR(3) NOT NULL DEFAULT 'LAK',
    "denomination_minor" INTEGER NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_cash_handover_denomination_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_cash_movement" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "branch_id" BIGINT,
    "cash_handover_id" BIGINT,
    "shift_id" BIGINT,
    "type" TEXT NOT NULL,
    "currency_code" VARCHAR(3) NOT NULL DEFAULT 'LAK',
    "amount_cents" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT,
    "actor_user_id" BIGINT,
    "external_local_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_cash_movement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_cash_handover_event" (
    "id" BIGSERIAL NOT NULL,
    "cash_handover_id" BIGINT NOT NULL,
    "organization_id" BIGINT,
    "seq" INTEGER NOT NULL DEFAULT 0,
    "type" TEXT NOT NULL,
    "actor_user_id" BIGINT,
    "reason" TEXT,
    "amounts_json" JSONB,
    "external_op_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_cash_handover_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_tip_config" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "prompt_on_checkout" BOOLEAN NOT NULL DEFAULT true,
    "allow_custom" BOOLEAN NOT NULL DEFAULT true,
    "pool_mode" TEXT NOT NULL DEFAULT 'INDIVIDUAL',
    "role_weights" JSONB,
    "service_charge_bps" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_tip_config_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_tip_preset" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "config_id" BIGINT,
    "label" TEXT,
    "percent_bps" INTEGER NOT NULL DEFAULT 0,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_tip_preset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_promotion" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "name" TEXT,
    "description" TEXT,
    "code" TEXT,
    "type" TEXT,
    "discount_bps" INTEGER,
    "discount_amount" INTEGER,
    "min_order_value_cents" INTEGER,
    "applies_to" TEXT NOT NULL DEFAULT 'ALL',
    "product_ids" BIGINT[],
    "menu_ids" BIGINT[] DEFAULT ARRAY[]::BIGINT[],
    "category_ids" BIGINT[],
    "starts_at" TIMESTAMP(3),
    "ends_at" TIMESTAMP(3),
    "days_of_week" INTEGER[],
    "hour_start" INTEGER,
    "hour_end" INTEGER,
    "max_uses_total" INTEGER,
    "max_uses_per_customer" INTEGER,
    "usage_count" INTEGER NOT NULL DEFAULT 0,
    "stackable" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "modules_promotion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_combo" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "name" TEXT,
    "description" TEXT,
    "mode" TEXT NOT NULL DEFAULT 'FIXED',
    "fixed_price" INTEGER,
    "discount_bps" INTEGER,
    "discount_amount" INTEGER,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "image_url" TEXT,
    "branch_ids" BIGINT[] DEFAULT ARRAY[]::BIGINT[],
    "starts_at" TIMESTAMP(3),
    "ends_at" TIMESTAMP(3),
    "days_of_week" INTEGER[],
    "hour_start" INTEGER,
    "hour_end" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "modules_combo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_combo_channel_setting" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "combo_id" BIGINT NOT NULL,
    "channel_id" BIGINT NOT NULL,
    "is_available" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_combo_channel_setting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_combo_component" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "combo_id" BIGINT,
    "slot_name" TEXT,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "eligible_product_ids" BIGINT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_combo_component_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_combo_option" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "component_id" BIGINT NOT NULL,
    "item_type" TEXT NOT NULL,
    "modules_product_id" BIGINT,
    "modules_menu_id" BIGINT,
    "price_delta" INTEGER NOT NULL DEFAULT 0,
    "price_override" INTEGER,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_combo_option_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_combo_option_variant" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "combo_option_id" BIGINT NOT NULL,
    "modules_variant_id" BIGINT NOT NULL,
    "price_delta" INTEGER NOT NULL DEFAULT 0,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_combo_option_variant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_combo_option_modifier" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "combo_option_id" BIGINT NOT NULL,
    "modules_menu_modifier_group_id" BIGINT NOT NULL,
    "modules_menu_modifier_group_option_id" BIGINT,
    "price_delta" INTEGER NOT NULL DEFAULT 0,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_combo_option_modifier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_payment_method" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "code" TEXT,
    "type" TEXT DEFAULT 'OTHER',
    "name" TEXT,
    "description" TEXT,
    "icon" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "surcharge_bps" INTEGER NOT NULL DEFAULT 0,
    "surcharge_fixed" INTEGER NOT NULL DEFAULT 0,
    "min_amount" INTEGER,
    "max_amount" INTEGER,
    "requires_reference" BOOLEAN NOT NULL DEFAULT false,
    "config" JSONB NOT NULL DEFAULT '{}',
    "image_storage_key" TEXT,
    "image_file_name" TEXT,
    "image_size" INTEGER,
    "image_content_type" TEXT,
    "qr_storage_key" TEXT,
    "qr_file_name" TEXT,
    "qr_size" INTEGER,
    "qr_content_type" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "modules_payment_method_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "manager_pin" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "user_id" BIGINT NOT NULL,
    "pin_hash" TEXT NOT NULL,
    "set_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "set_by_user_id" BIGINT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "attempts_from" TIMESTAMP(3),
    "last_failed_at" TIMESTAMP(3),
    "locked_until" TIMESTAMP(3),
    "locked_by_user_id" BIGINT,
    "unlocked_at" TIMESTAMP(3),
    "unlocked_by_user_id" BIGINT,
    "last_used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "manager_pin_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "manager_approval" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "branch_id" BIGINT,
    "jti" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "subject_type" TEXT,
    "subject_id" BIGINT,
    "amount_cents" INTEGER,
    "actor_user_id" BIGINT NOT NULL,
    "approver_user_id" BIGINT,
    "status" TEXT NOT NULL,
    "denied_reason" TEXT,
    "reason" TEXT,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "consumed_endpoint" TEXT,
    "request_id" TEXT,
    "ip" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "manager_approval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_charge_application" (
    "id" BIGSERIAL NOT NULL,
    "sale_order_id" BIGINT NOT NULL,
    "rate_bps" INTEGER,
    "fixed_cents" INTEGER,
    "amount_cents" INTEGER,
    "label" TEXT NOT NULL DEFAULT 'Service charge',
    "label_lo" TEXT,
    "charge_type" TEXT,
    "channel" TEXT,
    "cap_cents" INTEGER,
    "was_capped" BOOLEAN NOT NULL DEFAULT false,
    "tier_label" TEXT,
    "tier_min_cents" INTEGER,
    "tier_max_cents" INTEGER,
    "source_scope" TEXT,
    "source_policy_id" BIGINT,
    "is_manual" BOOLEAN NOT NULL DEFAULT false,
    "applied_by_user_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "service_charge_application_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "branch_service_charge" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "branch_id" BIGINT NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "charge_type" TEXT NOT NULL DEFAULT 'PERCENT',
    "rate_bps" INTEGER,
    "fixed_cents" INTEGER,
    "max_cents" INTEGER,
    "use_tiers" BOOLEAN NOT NULL DEFAULT false,
    "applies_dine_in" BOOLEAN NOT NULL DEFAULT true,
    "applies_counter" BOOLEAN NOT NULL DEFAULT true,
    "applies_storefront" BOOLEAN NOT NULL DEFAULT true,
    "label" TEXT NOT NULL DEFAULT 'Service charge',
    "label_lo" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "branch_service_charge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_charge_tier" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "branch_service_charge_id" BIGINT NOT NULL,
    "min_cents" INTEGER NOT NULL DEFAULT 0,
    "max_cents" INTEGER,
    "charge_type" TEXT NOT NULL,
    "rate_bps" INTEGER,
    "fixed_cents" INTEGER,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_charge_tier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_tip" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "sale_order_id" BIGINT NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "distribution" TEXT NOT NULL DEFAULT 'INDIVIDUAL',
    "recipient_user_id" BIGINT,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "order_tip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "return_transaction" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "original_order_id" BIGINT NOT NULL,
    "refund_order_id" BIGINT,
    "exchange_order_id" BIGINT,
    "reason_code" TEXT,
    "reason_note" TEXT,
    "approved_by_user_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "return_transaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outlet_bill_config" (
    "organization_id" BIGINT NOT NULL,
    "vertical" TEXT NOT NULL DEFAULT 'SHOP',
    "shop_display_name" TEXT,
    "shop_display_name_lo" TEXT,
    "receipt_title" TEXT,
    "receipt_title_lo" TEXT,
    "header_text" TEXT,
    "header_text_lo" TEXT,
    "footer_text" TEXT,
    "footer_text_lo" TEXT,
    "show_vat_line" BOOLEAN NOT NULL DEFAULT true,
    "show_service_charge_line" BOOLEAN NOT NULL DEFAULT true,
    "show_cashier_name" BOOLEAN NOT NULL DEFAULT true,
    "show_order_number" BOOLEAN NOT NULL DEFAULT true,
    "show_qr_code" BOOLEAN NOT NULL DEFAULT false,
    "show_branch_name" BOOLEAN NOT NULL DEFAULT true,
    "paper_size" TEXT NOT NULL DEFAULT 'P80MM',
    "font_size_pt" INTEGER NOT NULL DEFAULT 12,
    "logo_storage_key" TEXT,
    "logo_file_name" TEXT,
    "logo_size" INTEGER,
    "logo_content_type" TEXT,
    "auto_print" BOOLEAN NOT NULL DEFAULT false,
    "open_cash_drawer" BOOLEAN NOT NULL DEFAULT false,
    "auto_cut" BOOLEAN NOT NULL DEFAULT true,
    "print_customer_receipt" BOOLEAN NOT NULL DEFAULT true,
    "print_kitchen_ticket" BOOLEAN NOT NULL DEFAULT false,
    "kitchen_show_prices" BOOLEAN NOT NULL DEFAULT false,
    "kitchen_title" TEXT,
    "customer_copies" INTEGER NOT NULL DEFAULT 1,
    "kitchen_copies" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "outlet_bill_config_pkey" PRIMARY KEY ("organization_id","vertical")
);

-- CreateTable
CREATE TABLE "outlet_branch_bill_config" (
    "branch_id" BIGINT NOT NULL,
    "organization_id" BIGINT,
    "use_org_default" BOOLEAN NOT NULL DEFAULT false,
    "shop_display_name" TEXT,
    "shop_display_name_lo" TEXT,
    "receipt_title" TEXT,
    "receipt_title_lo" TEXT,
    "header_text" TEXT,
    "header_text_lo" TEXT,
    "footer_text" TEXT,
    "footer_text_lo" TEXT,
    "show_vat_line" BOOLEAN NOT NULL DEFAULT true,
    "show_service_charge_line" BOOLEAN NOT NULL DEFAULT true,
    "show_cashier_name" BOOLEAN NOT NULL DEFAULT true,
    "show_order_number" BOOLEAN NOT NULL DEFAULT true,
    "show_qr_code" BOOLEAN NOT NULL DEFAULT false,
    "show_branch_name" BOOLEAN NOT NULL DEFAULT true,
    "paper_size" TEXT NOT NULL DEFAULT 'P80MM',
    "font_size_pt" INTEGER NOT NULL DEFAULT 12,
    "logo_storage_key" TEXT,
    "logo_file_name" TEXT,
    "logo_size" INTEGER,
    "logo_content_type" TEXT,
    "auto_print" BOOLEAN NOT NULL DEFAULT false,
    "open_cash_drawer" BOOLEAN NOT NULL DEFAULT false,
    "auto_cut" BOOLEAN NOT NULL DEFAULT true,
    "print_customer_receipt" BOOLEAN NOT NULL DEFAULT true,
    "print_kitchen_ticket" BOOLEAN NOT NULL DEFAULT false,
    "kitchen_show_prices" BOOLEAN NOT NULL DEFAULT false,
    "kitchen_title" TEXT,
    "customer_copies" INTEGER NOT NULL DEFAULT 1,
    "kitchen_copies" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "outlet_branch_bill_config_pkey" PRIMARY KEY ("branch_id")
);

-- CreateTable
CREATE TABLE "org_currency" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "currency_code" VARCHAR(3) NOT NULL,
    "display_name" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "minor_units" INTEGER NOT NULL DEFAULT 2,
    "rate_to_base" DECIMAL(18,9) NOT NULL,
    "is_base" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "updated_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "org_currency_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coupon" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "code" TEXT,
    "discount_type" TEXT,
    "discount_value" INTEGER,
    "discount_meta_json" JSONB,
    "min_order_value_cents" INTEGER NOT NULL DEFAULT 0,
    "usage_limit_total" INTEGER,
    "usage_limit_per_customer" INTEGER,
    "usage_count" INTEGER NOT NULL DEFAULT 0,
    "applicable_verticals" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "valid_from" TIMESTAMP(3),
    "valid_to" TIMESTAMP(3),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_user_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "coupon_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coupon_redemption" (
    "id" BIGSERIAL NOT NULL,
    "coupon_id" BIGINT,
    "organization_id" BIGINT,
    "customer_id" BIGINT,
    "order_id" BIGINT,
    "order_type" TEXT,
    "discount_applied" INTEGER,
    "redeemed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "coupon_redemption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "voucher" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "customer_id" BIGINT,
    "code" TEXT,
    "discount_type" TEXT,
    "discount_value" INTEGER,
    "discount_meta_json" JSONB,
    "single_use" BOOLEAN NOT NULL DEFAULT true,
    "source" TEXT,
    "issued_by_user_id" BIGINT,
    "valid_from" TIMESTAMP(3),
    "valid_to" TIMESTAMP(3),
    "consumed_at" TIMESTAMP(3),
    "consumed_order_id" BIGINT,
    "consumed_order_type" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "voucher_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_program" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "name" TEXT,
    "earn_rate_per_currency" INTEGER NOT NULL DEFAULT 1,
    "redeem_rate_lak_per_point_int" INTEGER NOT NULL DEFAULT 10,
    "points_expiry_days" INTEGER,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "loyalty_program_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_credit_account" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "customer_id" BIGINT NOT NULL,
    "balance_minor" INTEGER NOT NULL DEFAULT 0,
    "lifetime_issued_minor" INTEGER NOT NULL DEFAULT 0,
    "lifetime_spent_minor" INTEGER NOT NULL DEFAULT 0,
    "status" VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "store_credit_account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_credit_ledger_entry" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "store_credit_account_id" BIGINT NOT NULL,
    "sale_order_id" BIGINT,
    "branch_id" BIGINT,
    "amount_minor" INTEGER NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "reason" TEXT,
    "actor_user_id" BIGINT,
    "idempotency_key" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "store_credit_ledger_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_account" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "customer_id" BIGINT,
    "program_id" BIGINT,
    "points_balance" INTEGER NOT NULL DEFAULT 0,
    "lifetime_points" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "loyalty_account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_ledger_entry" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "loyalty_account_id" BIGINT,
    "sale_order_id" BIGINT,
    "points_delta" INTEGER,
    "kind" TEXT,
    "value_cents" INTEGER,
    "reason" TEXT,
    "actor_user_id" BIGINT,
    "idempotency_key" TEXT,
    "branch_id" BIGINT,
    "expires_at" TIMESTAMP(3),
    "points_remaining" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "loyalty_ledger_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_policy" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "branch_id" BIGINT NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "points_per" INTEGER NOT NULL DEFAULT 1,
    "per_amount_minor" INTEGER NOT NULL DEFAULT 10000,
    "earn_basis" TEXT NOT NULL DEFAULT 'NET_OF_DISCOUNT',
    "earn_rounding" TEXT NOT NULL DEFAULT 'FLOOR',
    "max_points_per_order" INTEGER,
    "redeem_value_minor_per_point" INTEGER NOT NULL DEFAULT 10,
    "min_redeem_points" INTEGER NOT NULL DEFAULT 0,
    "max_redeem_bps" INTEGER NOT NULL DEFAULT 10000,
    "redeem_step_points" INTEGER NOT NULL DEFAULT 0,
    "points_expiry_days" INTEGER,
    "cashback_enabled" BOOLEAN NOT NULL DEFAULT false,
    "cashback_bps" INTEGER NOT NULL DEFAULT 0,
    "cashback_min_order_minor" INTEGER NOT NULL DEFAULT 0,
    "cashback_expiry_days" INTEGER,
    "applies_dine_in" BOOLEAN NOT NULL DEFAULT true,
    "applies_counter" BOOLEAN NOT NULL DEFAULT true,
    "applies_storefront" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "loyalty_policy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_earn_rule" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "loyalty_policy_id" BIGINT NOT NULL,
    "scope" VARCHAR(16) NOT NULL,
    "target_id" BIGINT,
    "multiplier_bps" INTEGER NOT NULL DEFAULT 10000,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "starts_at" TIMESTAMP(3),
    "ends_at" TIMESTAMP(3),
    "label" VARCHAR(120),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "loyalty_earn_rule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_tier" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "loyalty_policy_id" BIGINT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "color" TEXT,
    "threshold_basis" TEXT NOT NULL DEFAULT 'SPEND',
    "threshold_value" INTEGER NOT NULL DEFAULT 0,
    "discount_bps" INTEGER NOT NULL DEFAULT 0,
    "earn_multiplier_bps" INTEGER NOT NULL DEFAULT 10000,
    "cashback_bonus_bps" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loyalty_tier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stamp_card_program" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "name" TEXT,
    "stamps_required" INTEGER NOT NULL DEFAULT 10,
    "reward_type" TEXT,
    "reward_value" INTEGER,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "stamp_card_program_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stamp_card" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "customer_id" BIGINT,
    "program_id" BIGINT,
    "stamps_collected" INTEGER NOT NULL DEFAULT 0,
    "completed_at" TIMESTAMP(3),
    "redeemed_at" TIMESTAMP(3),
    "redeemed_order_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "stamp_card_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plan" (
    "id" BIGSERIAL NOT NULL,
    "name" TEXT,
    "name_lo" TEXT,
    "slug" TEXT,
    "description" TEXT,
    "tagline" TEXT,
    "billing_interval" TEXT,
    "base_price_cents" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'LAK',
    "pricing_mode" TEXT NOT NULL DEFAULT 'FLAT',
    "price_per_branch_cents" INTEGER NOT NULL DEFAULT 0,
    "price_per_user_cents" INTEGER NOT NULL DEFAULT 0,
    "included_branches" INTEGER NOT NULL DEFAULT 0,
    "included_users" INTEGER NOT NULL DEFAULT 0,
    "trial_days" INTEGER NOT NULL DEFAULT 14,
    "is_custom_price" BOOLEAN NOT NULL DEFAULT false,
    "is_featured" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_public" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "plan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plan_module" (
    "id" BIGSERIAL NOT NULL,
    "plan_id" BIGINT,
    "module_code" TEXT,
    "included" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "plan_module_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plan_limit" (
    "id" BIGSERIAL NOT NULL,
    "plan_id" BIGINT,
    "limit_key" TEXT,
    "limit_value" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "plan_limit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plan_feature" (
    "id" BIGSERIAL NOT NULL,
    "plan_id" BIGINT,
    "feature_code" TEXT,
    "included" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "plan_feature_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feature" (
    "id" BIGSERIAL NOT NULL,
    "code" TEXT,
    "name" TEXT,
    "name_lo" TEXT,
    "module" TEXT,
    "description" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "feature_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_subscription" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "plan_id" BIGINT,
    "status" TEXT,
    "billing_interval" TEXT NOT NULL DEFAULT 'MONTHLY',
    "current_period_start" TIMESTAMP(3),
    "current_period_end" TIMESTAMP(3),
    "trial_end" TIMESTAMP(3),
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelled_at" TIMESTAMP(3),
    "cancel_at_period_end" BOOLEAN NOT NULL DEFAULT false,
    "grace_until" TIMESTAMP(3),
    "coupon_id" BIGINT,
    "coupon_applied_until" TIMESTAMP(3),
    "promo_price_cents" INTEGER,
    "promo_until" TIMESTAMP(3),
    "promo_reason" TEXT,
    "bonus_months_granted" INTEGER NOT NULL DEFAULT 0,
    "pricing_mode_override" TEXT,
    "price_per_branch_cents_override" INTEGER,
    "price_per_user_cents_override" INTEGER,
    "included_branches_override" INTEGER,
    "included_users_override" INTEGER,
    "invoice_mode" TEXT NOT NULL DEFAULT 'CONSOLIDATED',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "organization_subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_module" (
    "id" BIGSERIAL NOT NULL,
    "organization_subscription_id" BIGINT,
    "module_code" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "added_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "subscription_module_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_event" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "subscription_id" BIGINT,
    "kind" TEXT,
    "from_plan_id" BIGINT,
    "to_plan_id" BIGINT,
    "actor_user_id" BIGINT,
    "reason" TEXT,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "subscription_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_coupon" (
    "id" BIGSERIAL NOT NULL,
    "code" TEXT,
    "name" TEXT,
    "name_lo" TEXT,
    "description" TEXT,
    "percent_off_bps" INTEGER,
    "amount_off_cents" INTEGER,
    "override_price_cents" INTEGER,
    "bonus_months" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'LAK',
    "duration" TEXT NOT NULL DEFAULT 'ONCE',
    "duration_in_months" INTEGER,
    "max_redemptions" INTEGER,
    "redemptions" INTEGER NOT NULL DEFAULT 0,
    "applies_to_plan_ids" JSONB,
    "valid_from" TIMESTAMP(3),
    "valid_until" TIMESTAMP(3),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "subscription_coupon_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_coupon_redemption" (
    "id" BIGSERIAL NOT NULL,
    "coupon_id" BIGINT,
    "subscription_id" BIGINT,
    "organization_id" BIGINT,
    "redeemed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "subscription_coupon_redemption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_discount" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "organization_subscription_id" BIGINT,
    "scope" TEXT NOT NULL DEFAULT 'ORG',
    "branch_id" BIGINT,
    "discount_type" TEXT NOT NULL,
    "percent_off_bps" INTEGER,
    "amount_off_cents" INTEGER,
    "currency" TEXT NOT NULL DEFAULT 'LAK',
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3),
    "reason" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_user_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "subscription_discount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "reference" TEXT NOT NULL,
    "subscription_id" BIGINT,
    "subtotal_cents" INTEGER NOT NULL DEFAULT 0,
    "discount_cents" INTEGER NOT NULL DEFAULT 0,
    "vat_cents" INTEGER NOT NULL DEFAULT 0,
    "total_cents" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'LAK',
    "status" TEXT,
    "period_start" TIMESTAMP(3),
    "period_end" TIMESTAMP(3),
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "due_date" TIMESTAMP(3),
    "paid_at" TIMESTAMP(3),
    "billing_contact_email" TEXT,
    "memo" TEXT,
    "issued_by_user_id" BIGINT,
    "branch_id" BIGINT,
    "invoice_group_id" TEXT,
    "billing_mode" TEXT,
    "generation_key" TEXT,
    "tax_rate_bps" INTEGER NOT NULL DEFAULT 0,
    "tax_inclusive" BOOLEAN NOT NULL DEFAULT false,
    "payment_terms" TEXT,
    "locale" VARCHAR(10),
    "issuer_snapshot" JSONB,
    "bill_to_snapshot" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "invoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_line" (
    "id" BIGSERIAL NOT NULL,
    "invoice_id" BIGINT,
    "description" TEXT,
    "amount_cents" INTEGER,
    "product_code" TEXT,
    "quantity" INTEGER,
    "unit_price_cents" INTEGER,
    "branch_id" BIGINT,
    "period_start" TIMESTAMP(3),
    "period_end" TIMESTAMP(3),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "invoice_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment" (
    "id" BIGSERIAL NOT NULL,
    "invoice_id" BIGINT,
    "organization_id" BIGINT,
    "amount_cents" INTEGER,
    "refunded_amount_cents" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'LAK',
    "method" TEXT NOT NULL DEFAULT 'BANK_TRANSFER',
    "payment_account_id" BIGINT,
    "reference" TEXT,
    "idempotency_key" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "paid_on" TIMESTAMP(3),
    "payer_note" TEXT,
    "slip_file_id" BIGINT,
    "submitted_by_user_id" BIGINT,
    "submitted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewed_by_user_id" BIGINT,
    "reviewed_at" TIMESTAMP(3),
    "review_note" TEXT,
    "refunded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_payment_account" (
    "id" BIGSERIAL NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'BANK_TRANSFER',
    "bank_name" TEXT NOT NULL,
    "bank_name_lo" TEXT,
    "account_name" TEXT NOT NULL,
    "account_number" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'LAK',
    "qr_image_key" TEXT,
    "instructions" TEXT,
    "instructions_lo" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "billing_payment_account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_billing_profile" (
    "id" BIGSERIAL NOT NULL,
    "singleton" BOOLEAN NOT NULL DEFAULT true,
    "legal_name" TEXT NOT NULL,
    "legal_name_lo" TEXT,
    "address" TEXT,
    "address_lo" TEXT,
    "vat_id" TEXT,
    "tax_id" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "website" TEXT,
    "logo_key" TEXT,
    "default_payment_terms" TEXT NOT NULL DEFAULT 'DUE_ON_RECEIPT',
    "default_tax_rate_bps" INTEGER NOT NULL DEFAULT 0,
    "tax_label" TEXT NOT NULL DEFAULT 'VAT',
    "notes_i18n" JSONB,
    "terms_i18n" JSONB,
    "footer_i18n" JSONB,
    "updated_by_user_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "platform_billing_profile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "entity_translation" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "entity_type" VARCHAR(48) NOT NULL,
    "entity_id" BIGINT NOT NULL,
    "field" VARCHAR(32) NOT NULL,
    "locale" VARCHAR(8) NOT NULL,
    "value" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "entity_translation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_language" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "code" VARCHAR(8) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "ui_enabled" BOOLEAN NOT NULL DEFAULT true,
    "ui_fallback_code" VARCHAR(8),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_language_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "setting" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "key" TEXT,
    "value" JSONB,
    "scope" TEXT NOT NULL DEFAULT 'ORG',
    "branch_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "setting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification" (
    "id" BIGSERIAL NOT NULL,
    "user_id" BIGINT,
    "organization_id" BIGINT,
    "type" TEXT,
    "channel" TEXT NOT NULL DEFAULT 'IN_APP',
    "title" TEXT,
    "body" TEXT,
    "link" TEXT,
    "read_at" TIMESTAMP(3),
    "delivered_at" TIMESTAMP(3),
    "failure_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preference" (
    "id" BIGSERIAL NOT NULL,
    "user_id" BIGINT,
    "organization_id" BIGINT,
    "type" TEXT,
    "channel" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "notification_preference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "branch_id" BIGINT,
    "actor_type" "AuditActorType" NOT NULL DEFAULT 'USER',
    "actor_user_id" BIGINT,
    "actor_name" TEXT,
    "actor_email" TEXT,
    "actor_role" TEXT,
    "session_id" BIGINT,
    "is_staff_action" BOOLEAN NOT NULL DEFAULT false,
    "action" "AuditAction" NOT NULL,
    "severity" "AuditSeverity" NOT NULL DEFAULT 'INFO',
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT,
    "entity_label" TEXT,
    "summary_key" TEXT,
    "summary_params" JSONB,
    "changes" JSONB,
    "old_value" JSONB,
    "new_value" JSONB,
    "is_reversible" BOOLEAN NOT NULL DEFAULT false,
    "request_id" TEXT,
    "ip" TEXT,
    "user_agent" TEXT,
    "http_method" TEXT,
    "endpoint_path" TEXT,
    "status_code" INTEGER,
    "duration_ms" INTEGER,
    "device_label" VARCHAR(96),
    "device_type" VARCHAR(16),
    "country_code" VARCHAR(2),
    "region" VARCHAR(96),
    "city" VARCHAR(96),
    "client_app" VARCHAR(48),
    "client_version" VARCHAR(32),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "api_key" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "user_id" BIGINT,
    "name" TEXT,
    "key_prefix" TEXT,
    "key_hash" TEXT,
    "scopes" JSONB NOT NULL DEFAULT '[]',
    "last_used_at" TIMESTAMP(3),
    "last_used_ip" TEXT,
    "expires_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "api_key_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "display_counter" (
    "organization_id" BIGINT NOT NULL,
    "scope" TEXT NOT NULL,
    "last" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "display_counter_pkey" PRIMARY KEY ("organization_id","scope")
);

-- CreateTable
CREATE TABLE "queue_ticket_counter" (
    "branch_id" BIGINT NOT NULL,
    "business_date" VARCHAR(10) NOT NULL,
    "last" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "queue_ticket_counter_pkey" PRIMARY KEY ("branch_id","business_date")
);

-- CreateTable
CREATE TABLE "usage_event" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "branch_id" BIGINT NOT NULL DEFAULT 0,
    "metric_type" "UsageMetricType" NOT NULL,
    "subtype" VARCHAR(64) NOT NULL,
    "quantity" BIGINT NOT NULL,
    "unit" VARCHAR(16) NOT NULL,
    "metadata" JSONB DEFAULT '{}',
    "dedupe_key" VARCHAR(200) NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usage_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "usage_daily_rollup" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "branch_id" BIGINT NOT NULL DEFAULT 0,
    "metric_type" "UsageMetricType" NOT NULL,
    "subtype" VARCHAR(64) NOT NULL,
    "day" DATE NOT NULL,
    "total_quantity" BIGINT NOT NULL DEFAULT 0,
    "count" INTEGER NOT NULL DEFAULT 0,
    "cumulative_quantity" BIGINT,
    "timezone" VARCHAR(64) NOT NULL,
    "finalized_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usage_daily_rollup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "usage_api_endpoint_daily" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "branch_id" BIGINT NOT NULL DEFAULT 0,
    "day" DATE NOT NULL,
    "route" VARCHAR(200) NOT NULL,
    "method" VARCHAR(10) NOT NULL,
    "status_class" VARCHAR(16) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "latency_ms_sum" BIGINT NOT NULL DEFAULT 0,
    "rate_limited" INTEGER NOT NULL DEFAULT 0,
    "timezone" VARCHAR(64) NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usage_api_endpoint_daily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_outbox" (
    "id" BIGSERIAL NOT NULL,
    "message_id" UUID NOT NULL,
    "channel" VARCHAR(16) NOT NULL,
    "type" VARCHAR(64) NOT NULL,
    "payload" JSONB,
    "status" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" VARCHAR(1000),
    "organization_id" BIGINT,
    "user_id" BIGINT,
    "request_id" VARCHAR(64),
    "locale" VARCHAR(8) NOT NULL DEFAULT 'en',
    "time_zone" VARCHAR(64),
    "recipient" VARCHAR(320),
    "recipient_count" INTEGER NOT NULL DEFAULT 1,
    "sender" VARCHAR(320),
    "subject" VARCHAR(500),
    "provider" VARCHAR(32),
    "provider_message_id" VARCHAR(255),
    "duration_ms" INTEGER,
    "sent_at" TIMESTAMP(3),
    "last_error_permanent" BOOLEAN,
    "payload_purged_at" TIMESTAMP(3),
    "available_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_attempt" (
    "id" BIGSERIAL NOT NULL,
    "message_id" UUID NOT NULL,
    "attempt_no" INTEGER NOT NULL,
    "outcome" VARCHAR(16) NOT NULL,
    "provider" VARCHAR(32),
    "provider_message_id" VARCHAR(255),
    "duration_ms" INTEGER,
    "error_code" VARCHAR(120),
    "error_message" VARCHAR(1000),
    "error_permanent" BOOLEAN,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_attempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_notify_config" (
    "id" BIGSERIAL NOT NULL,
    "singleton" BOOLEAN NOT NULL DEFAULT true,
    "email_enabled" BOOLEAN NOT NULL DEFAULT false,
    "email_provider" VARCHAR(16),
    "smtp_host" VARCHAR(255),
    "smtp_port" INTEGER,
    "smtp_secure" BOOLEAN,
    "smtp_user" VARCHAR(255),
    "smtp_password_sealed" JSONB,
    "smtp_from" VARCHAR(320),
    "mail_reply_to" VARCHAR(320),
    "email_brand_name" VARCHAR(120),
    "test_recipient_domains" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "whatsapp_enabled" BOOLEAN NOT NULL DEFAULT false,
    "whatsapp_provider" VARCHAR(16),
    "whatsapp_session_id" VARCHAR(64),
    "revision" INTEGER NOT NULL DEFAULT 1,
    "updated_by_user_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_notify_config_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_whatsapp_destination" (
    "id" BIGSERIAL NOT NULL,
    "key" VARCHAR(64) NOT NULL,
    "label" VARCHAR(120) NOT NULL,
    "jid" VARCHAR(64) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "note" VARCHAR(500),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "platform_whatsapp_destination_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_email_key" ON "user"("email");

-- CreateIndex
CREATE INDEX "user_is_platform_staff_idx" ON "user"("is_platform_staff");

-- CreateIndex
CREATE INDEX "user_pending_email_token_hash_idx" ON "user"("pending_email_token_hash");

-- CreateIndex
CREATE INDEX "user_password_reset_token_hash_idx" ON "user"("password_reset_token_hash");

-- CreateIndex
CREATE INDEX "user_name_email_idx" ON "user" USING GIN ("name" gin_trgm_ops, "email" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "mfa_recovery_code_user_id_idx" ON "mfa_recovery_code"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "webauthn_credential_credential_id_key" ON "webauthn_credential"("credential_id");

-- CreateIndex
CREATE INDEX "webauthn_credential_user_id_idx" ON "webauthn_credential"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "webauthn_challenge_challenge_hash_key" ON "webauthn_challenge"("challenge_hash");

-- CreateIndex
CREATE INDEX "webauthn_challenge_expires_at_idx" ON "webauthn_challenge"("expires_at");

-- CreateIndex
CREATE INDEX "session_user_id_idx" ON "session"("user_id");

-- CreateIndex
CREATE INDEX "session_organization_id_idx" ON "session"("organization_id");

-- CreateIndex
CREATE INDEX "session_refresh_token_hash_idx" ON "session"("refresh_token_hash");

-- CreateIndex
CREATE INDEX "session_ip_address_idx" ON "session"("ip_address");

-- CreateIndex
CREATE INDEX "session_device_fingerprint_idx" ON "session"("device_fingerprint");

-- CreateIndex
CREATE INDEX "session_user_id_revoked_at_created_at_idx" ON "session"("user_id", "revoked_at", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "organization_slug_key" ON "organization"("slug");

-- CreateIndex
CREATE INDEX "organization_deletion_scheduled_at_idx" ON "organization"("deletion_scheduled_at");

-- CreateIndex
CREATE INDEX "organization_status_created_at_idx" ON "organization"("status", "created_at");

-- CreateIndex
CREATE INDEX "organization_name_slug_idx" ON "organization" USING GIN ("name" gin_trgm_ops, "slug" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "organization_member_badge_token_key" ON "organization_member"("badge_token");

-- CreateIndex
CREATE INDEX "organization_member_organization_id_role_id_idx" ON "organization_member"("organization_id", "role_id");

-- CreateIndex
CREATE INDEX "organization_member_organization_id_status_idx" ON "organization_member"("organization_id", "status");

-- CreateIndex
CREATE INDEX "organization_member_role_id_idx" ON "organization_member"("role_id");

-- CreateIndex
CREATE INDEX "organization_member_invited_by_id_idx" ON "organization_member"("invited_by_id");

-- CreateIndex
CREATE INDEX "organization_member_default_branch_id_idx" ON "organization_member"("default_branch_id");

-- CreateIndex
CREATE INDEX "organization_member_department_id_idx" ON "organization_member"("department_id");

-- CreateIndex
CREATE INDEX "organization_member_invitation_token_hash_idx" ON "organization_member"("invitation_token_hash");

-- CreateIndex
CREATE INDEX "organization_member_accepted_at_idx" ON "organization_member"("accepted_at");

-- CreateIndex
CREATE UNIQUE INDEX "organization_member_user_id_organization_id_key" ON "organization_member"("user_id", "organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "organization_member_organization_id_barcode_key" ON "organization_member"("organization_id", "barcode");

-- CreateIndex
CREATE INDEX "member_branch_access_branch_id_idx" ON "member_branch_access"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "permission_code_key" ON "permission"("code");

-- CreateIndex
CREATE INDEX "role_organization_id_deleted_at_idx" ON "role"("organization_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "role_organization_id_name_key" ON "role"("organization_id", "name");

-- CreateIndex
CREATE INDEX "role_permission_permission_id_idx" ON "role_permission"("permission_id");

-- CreateIndex
CREATE INDEX "policy_organization_id_subject_action_idx" ON "policy"("organization_id", "subject", "action");

-- CreateIndex
CREATE INDEX "policy_role_id_idx" ON "policy"("role_id");

-- CreateIndex
CREATE INDEX "branch_organization_id_vertical_idx" ON "branch"("organization_id", "vertical");

-- CreateIndex
CREATE INDEX "branch_organization_id_is_main_idx" ON "branch"("organization_id", "is_main");

-- CreateIndex
CREATE INDEX "branch_organization_id_is_active_idx" ON "branch"("organization_id", "is_active");

-- CreateIndex
CREATE INDEX "branch_organization_id_deleted_at_idx" ON "branch"("organization_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "branch_organization_id_code_key" ON "branch"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "branch_organization_id_slug_key" ON "branch"("organization_id", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "branch_organization_id_barcode_key" ON "branch"("organization_id", "barcode");

-- CreateIndex
CREATE INDEX "modules_department_organization_id_sort_order_idx" ON "modules_department"("organization_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "modules_department_organization_id_name_key" ON "modules_department"("organization_id", "name");

-- CreateIndex
CREATE INDEX "entitlement_override_expires_at_idx" ON "entitlement_override"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "entitlement_override_organization_id_kind_code_key" ON "entitlement_override"("organization_id", "kind", "code");

-- CreateIndex
CREATE INDEX "file_organization_id_idx" ON "file"("organization_id");

-- CreateIndex
CREATE INDEX "file_uploaded_by_id_idx" ON "file"("uploaded_by_id");

-- CreateIndex
CREATE INDEX "file_bucket_key_idx" ON "file"("bucket", "key");

-- CreateIndex
CREATE UNIQUE INDEX "program_slug_key" ON "program"("slug");

-- CreateIndex
CREATE INDEX "program_is_active_sort_order_idx" ON "program"("is_active", "sort_order");

-- CreateIndex
CREATE INDEX "program_release_program_id_channel_status_published_at_idx" ON "program_release"("program_id", "channel", "status", "published_at");

-- CreateIndex
CREATE INDEX "program_release_program_id_status_idx" ON "program_release"("program_id", "status");

-- CreateIndex
CREATE INDEX "program_release_published_by_id_idx" ON "program_release"("published_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "program_release_program_id_version_key" ON "program_release"("program_id", "version");

-- CreateIndex
CREATE INDEX "program_release_asset_release_id_idx" ON "program_release_asset"("release_id");

-- CreateIndex
CREATE INDEX "program_release_asset_storage_key_idx" ON "program_release_asset"("storage_key");

-- CreateIndex
CREATE INDEX "program_release_asset_uploaded_by_id_idx" ON "program_release_asset"("uploaded_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "program_release_asset_release_id_platform_arch_kind_key" ON "program_release_asset"("release_id", "platform", "arch", "kind");

-- CreateIndex
CREATE INDEX "category_organization_id_idx" ON "category"("organization_id");

-- CreateIndex
CREATE INDEX "category_parent_id_idx" ON "category"("parent_id");

-- CreateIndex
CREATE INDEX "category_branch_ids_idx" ON "category" USING GIN ("branch_ids");

-- CreateIndex
CREATE INDEX "category_organization_id_deleted_at_idx" ON "category"("organization_id", "deleted_at");

-- CreateIndex
CREATE INDEX "category_name_barcode_idx" ON "category" USING GIN ("name" gin_trgm_ops, "barcode" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "category_organization_id_barcode_key" ON "category"("organization_id", "barcode");

-- CreateIndex
CREATE INDEX "supplier_organization_id_status_idx" ON "supplier"("organization_id", "status");

-- CreateIndex
CREATE INDEX "supplier_organization_id_name_idx" ON "supplier"("organization_id", "name");

-- CreateIndex
CREATE INDEX "supplier_name_legal_name_email_idx" ON "supplier" USING GIN ("name" gin_trgm_ops, "legal_name" gin_trgm_ops, "email" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "supplier_media_supplier_id_idx" ON "supplier_media"("supplier_id");

-- CreateIndex
CREATE INDEX "supplier_media_organization_id_idx" ON "supplier_media"("organization_id");

-- CreateIndex
CREATE INDEX "supplier_currency_organization_id_idx" ON "supplier_currency"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_currency_supplier_id_currency_code_key" ON "supplier_currency"("supplier_id", "currency_code");

-- CreateIndex
CREATE INDEX "customer_organization_id_phone_idx" ON "customer"("organization_id", "phone");

-- CreateIndex
CREATE INDEX "customer_name_phone_email_idx" ON "customer" USING GIN ("name" gin_trgm_ops, "phone" gin_trgm_ops, "email" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "customer_organization_id_status_idx" ON "customer"("organization_id", "status");

-- CreateIndex
CREATE INDEX "customer_organization_id_last_visit_at_idx" ON "customer"("organization_id", "last_visit_at");

-- CreateIndex
CREATE INDEX "customer_organization_id_membership_tier_id_idx" ON "customer"("organization_id", "membership_tier_id");

-- CreateIndex
CREATE INDEX "customer_organization_id_loyalty_enrolled_at_idx" ON "customer"("organization_id", "loyalty_enrolled_at");

-- CreateIndex
CREATE INDEX "customer_organization_id_current_points_balance_idx" ON "customer"("organization_id", "current_points_balance");

-- CreateIndex
CREATE INDEX "customer_organization_id_deleted_at_idx" ON "customer"("organization_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "customer_organization_id_email_key" ON "customer"("organization_id", "email");

-- CreateIndex
CREATE UNIQUE INDEX "province_country_name_en_key" ON "province"("country", "name_en");

-- CreateIndex
CREATE UNIQUE INDEX "district_province_id_name_en_key" ON "district"("province_id", "name_en");

-- CreateIndex
CREATE INDEX "modules_inventory_organization_id_status_idx" ON "modules_inventory"("organization_id", "status");

-- CreateIndex
CREATE INDEX "modules_inventory_organization_id_branch_id_code_idx" ON "modules_inventory"("organization_id", "branch_id", "code");

-- CreateIndex
CREATE INDEX "modules_inventory_supplier_id_idx" ON "modules_inventory"("supplier_id");

-- CreateIndex
CREATE INDEX "modules_inventory_name_code_barcode_idx" ON "modules_inventory" USING GIN ("name" gin_trgm_ops, "code" gin_trgm_ops, "barcode" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "modules_inventory_organization_id_branch_id_deleted_at_idx" ON "modules_inventory"("organization_id", "branch_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "modules_inventory_organization_id_barcode_key" ON "modules_inventory"("organization_id", "barcode");

-- CreateIndex
CREATE INDEX "modules_inventory_media_modules_inventory_id_idx" ON "modules_inventory_media"("modules_inventory_id");

-- CreateIndex
CREATE INDEX "modules_inventory_media_organization_id_idx" ON "modules_inventory_media"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_inventory_damage_stock_movement_id_key" ON "modules_inventory_damage"("stock_movement_id");

-- CreateIndex
CREATE INDEX "modules_inventory_damage_organization_id_status_incident_da_idx" ON "modules_inventory_damage"("organization_id", "status", "incident_date");

-- CreateIndex
CREATE INDEX "modules_inventory_damage_modules_inventory_id_idx" ON "modules_inventory_damage"("modules_inventory_id");

-- CreateIndex
CREATE INDEX "modules_stock_movement_organization_id_modules_inventory_id_idx" ON "modules_stock_movement"("organization_id", "modules_inventory_id", "created_at");

-- CreateIndex
CREATE INDEX "modules_stock_movement_organization_id_type_created_at_idx" ON "modules_stock_movement"("organization_id", "type", "created_at");

-- CreateIndex
CREATE INDEX "modules_stock_movement_modules_inventory_id_idx" ON "modules_stock_movement"("modules_inventory_id");

-- CreateIndex
CREATE INDEX "modules_stock_movement_modules_inventory_batch_id_idx" ON "modules_stock_movement"("modules_inventory_batch_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_stock_receipt_stock_movement_id_key" ON "modules_stock_receipt"("stock_movement_id");

-- CreateIndex
CREATE INDEX "modules_stock_receipt_organization_id_modules_inventory_id_idx" ON "modules_stock_receipt"("organization_id", "modules_inventory_id");

-- CreateIndex
CREATE INDEX "modules_stock_receipt_organization_id_created_at_idx" ON "modules_stock_receipt"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "modules_stock_receipt_modules_inventory_id_idx" ON "modules_stock_receipt"("modules_inventory_id");

-- CreateIndex
CREATE INDEX "modules_stock_receipt_supplier_id_idx" ON "modules_stock_receipt"("supplier_id");

-- CreateIndex
CREATE INDEX "modules_stock_receipt_modules_inventory_batch_id_idx" ON "modules_stock_receipt"("modules_inventory_batch_id");

-- CreateIndex
CREATE INDEX "modules_stock_receipt_modules_purchase_order_receipt_line_i_idx" ON "modules_stock_receipt"("modules_purchase_order_receipt_line_id");

-- CreateIndex
CREATE INDEX "modules_inventory_batch_organization_id_modules_inventory_i_idx" ON "modules_inventory_batch"("organization_id", "modules_inventory_id", "expiry_date");

-- CreateIndex
CREATE INDEX "modules_inventory_batch_organization_id_status_expiry_date_idx" ON "modules_inventory_batch"("organization_id", "status", "expiry_date");

-- CreateIndex
CREATE INDEX "modules_inventory_batch_modules_inventory_id_idx" ON "modules_inventory_batch"("modules_inventory_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_inventory_settings_organization_id_key" ON "modules_inventory_settings"("organization_id");

-- CreateIndex
CREATE INDEX "modules_measurement_unit_organization_id_code_idx" ON "modules_measurement_unit"("organization_id", "code");

-- CreateIndex
CREATE INDEX "modules_measurement_unit_organization_id_barcode_idx" ON "modules_measurement_unit"("organization_id", "barcode");

-- CreateIndex
CREATE INDEX "modules_measurement_unit_organization_id_family_idx" ON "modules_measurement_unit"("organization_id", "family");

-- CreateIndex
CREATE INDEX "modules_measurement_unit_organization_id_deleted_at_idx" ON "modules_measurement_unit"("organization_id", "deleted_at");

-- CreateIndex
CREATE INDEX "modules_product_organization_id_display_order_idx" ON "modules_product"("organization_id", "display_order");

-- CreateIndex
CREATE INDEX "modules_product_organization_id_status_idx" ON "modules_product"("organization_id", "status");

-- CreateIndex
CREATE INDEX "modules_product_organization_id_on_sale_idx" ON "modules_product"("organization_id", "on_sale");

-- CreateIndex
CREATE INDEX "modules_product_modules_inventory_id_idx" ON "modules_product"("modules_inventory_id");

-- CreateIndex
CREATE INDEX "modules_product_branch_ids_idx" ON "modules_product" USING GIN ("branch_ids");

-- CreateIndex
CREATE INDEX "modules_product_name_sku_barcode_idx" ON "modules_product" USING GIN ("name" gin_trgm_ops, "sku" gin_trgm_ops, "barcode" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "modules_product_organization_id_deleted_at_idx" ON "modules_product"("organization_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "modules_product_organization_id_barcode_key" ON "modules_product"("organization_id", "barcode");

-- CreateIndex
CREATE INDEX "modules_product_media_modules_product_id_idx" ON "modules_product_media"("modules_product_id");

-- CreateIndex
CREATE INDEX "modules_product_media_organization_id_idx" ON "modules_product_media"("organization_id");

-- CreateIndex
CREATE INDEX "modules_variant_modules_product_id_idx" ON "modules_variant"("modules_product_id");

-- CreateIndex
CREATE INDEX "modules_variant_organization_id_idx" ON "modules_variant"("organization_id");

-- CreateIndex
CREATE INDEX "modules_product_stock_item_organization_id_idx" ON "modules_product_stock_item"("organization_id");

-- CreateIndex
CREATE INDEX "modules_product_stock_item_branch_id_idx" ON "modules_product_stock_item"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_product_stock_item_modules_product_id_branch_id_key" ON "modules_product_stock_item"("modules_product_id", "branch_id");

-- CreateIndex
CREATE INDEX "modules_variant_stock_item_modules_product_id_idx" ON "modules_variant_stock_item"("modules_product_id");

-- CreateIndex
CREATE INDEX "modules_variant_stock_item_organization_id_idx" ON "modules_variant_stock_item"("organization_id");

-- CreateIndex
CREATE INDEX "modules_variant_stock_item_branch_id_idx" ON "modules_variant_stock_item"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_variant_stock_item_modules_variant_id_branch_id_key" ON "modules_variant_stock_item"("modules_variant_id", "branch_id");

-- CreateIndex
CREATE INDEX "modules_product_batch_organization_id_modules_product_id_br_idx" ON "modules_product_batch"("organization_id", "modules_product_id", "branch_id", "expiry_date");

-- CreateIndex
CREATE INDEX "modules_product_batch_organization_id_modules_variant_id_br_idx" ON "modules_product_batch"("organization_id", "modules_variant_id", "branch_id", "expiry_date");

-- CreateIndex
CREATE INDEX "modules_product_batch_organization_id_status_expiry_date_idx" ON "modules_product_batch"("organization_id", "status", "expiry_date");

-- CreateIndex
CREATE INDEX "modules_product_batch_modules_product_id_idx" ON "modules_product_batch"("modules_product_id");

-- CreateIndex
CREATE INDEX "modules_product_batch_modules_variant_id_idx" ON "modules_product_batch"("modules_variant_id");

-- CreateIndex
CREATE INDEX "modules_product_stock_movement_organization_id_modules_prod_idx" ON "modules_product_stock_movement"("organization_id", "modules_product_id", "created_at");

-- CreateIndex
CREATE INDEX "modules_product_stock_movement_modules_product_id_idx" ON "modules_product_stock_movement"("modules_product_id");

-- CreateIndex
CREATE INDEX "modules_product_stock_movement_branch_id_idx" ON "modules_product_stock_movement"("branch_id");

-- CreateIndex
CREATE INDEX "modules_product_stock_movement_organization_id_type_referen_idx" ON "modules_product_stock_movement"("organization_id", "type", "reference");

-- CreateIndex
CREATE INDEX "modules_product_stock_movement_modules_product_batch_id_idx" ON "modules_product_stock_movement"("modules_product_batch_id");

-- CreateIndex
CREATE INDEX "modules_menu_organization_id_idx" ON "modules_menu"("organization_id");

-- CreateIndex
CREATE INDEX "modules_menu_modules_kitchen_ids_idx" ON "modules_menu" USING GIN ("modules_kitchen_ids");

-- CreateIndex
CREATE INDEX "modules_menu_branch_ids_idx" ON "modules_menu" USING GIN ("branch_ids");

-- CreateIndex
CREATE INDEX "modules_menu_name_barcode_idx" ON "modules_menu" USING GIN ("name" gin_trgm_ops, "barcode" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "modules_menu_organization_id_deleted_at_idx" ON "modules_menu"("organization_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "modules_menu_organization_id_barcode_key" ON "modules_menu"("organization_id", "barcode");

-- CreateIndex
CREATE INDEX "modules_menu_media_modules_menu_id_idx" ON "modules_menu_media"("modules_menu_id");

-- CreateIndex
CREATE INDEX "modules_menu_media_organization_id_idx" ON "modules_menu_media"("organization_id");

-- CreateIndex
CREATE INDEX "modules_menu_modifier_group_organization_id_idx" ON "modules_menu_modifier_group"("organization_id");

-- CreateIndex
CREATE INDEX "modules_menu_modifier_group_modules_menu_id_idx" ON "modules_menu_modifier_group"("modules_menu_id");

-- CreateIndex
CREATE INDEX "modules_menu_modifier_group_option_organization_id_idx" ON "modules_menu_modifier_group_option"("organization_id");

-- CreateIndex
CREATE INDEX "modules_menu_modifier_group_option_modules_menu_modifier_gr_idx" ON "modules_menu_modifier_group_option"("modules_menu_modifier_group_id");

-- CreateIndex
CREATE INDEX "modules_menu_modifier_group_option_cost_recipe_organization_idx" ON "modules_menu_modifier_group_option_cost_recipe"("organization_id");

-- CreateIndex
CREATE INDEX "modules_menu_modifier_group_option_cost_recipe_modules_menu_idx" ON "modules_menu_modifier_group_option_cost_recipe"("modules_menu_modifier_group_option_id");

-- CreateIndex
CREATE INDEX "modules_menu_modifier_group_option_cost_recipe_modules_inve_idx" ON "modules_menu_modifier_group_option_cost_recipe"("modules_inventory_id");

-- CreateIndex
CREATE INDEX "modules_menu_portion_set_organization_id_idx" ON "modules_menu_portion_set"("organization_id");

-- CreateIndex
CREATE INDEX "modules_menu_portion_set_organization_id_deleted_at_idx" ON "modules_menu_portion_set"("organization_id", "deleted_at");

-- CreateIndex
CREATE INDEX "modules_menu_portion_set_organization_id_is_active_idx" ON "modules_menu_portion_set"("organization_id", "is_active");

-- CreateIndex
CREATE INDEX "modules_menu_portion_set_organization_id_barcode_idx" ON "modules_menu_portion_set"("organization_id", "barcode");

-- CreateIndex
CREATE INDEX "modules_menu_portion_set_branch_ids_idx" ON "modules_menu_portion_set" USING GIN ("branch_ids");

-- CreateIndex
CREATE INDEX "modules_menu_portion_set_category_ids_idx" ON "modules_menu_portion_set" USING GIN ("category_ids");

-- CreateIndex
CREATE INDEX "modules_menu_portion_set_size_portion_set_id_idx" ON "modules_menu_portion_set_size"("portion_set_id");

-- CreateIndex
CREATE INDEX "modules_menu_portion_set_size_organization_id_idx" ON "modules_menu_portion_set_size"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_menu_portion_set_size_portion_set_id_code_key" ON "modules_menu_portion_set_size"("portion_set_id", "code");

-- CreateIndex
CREATE INDEX "modules_menu_portion_set_member_modules_menu_id_idx" ON "modules_menu_portion_set_member"("modules_menu_id");

-- CreateIndex
CREATE INDEX "modules_menu_portion_set_member_organization_id_idx" ON "modules_menu_portion_set_member"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_menu_portion_set_member_portion_set_id_modules_menu_key" ON "modules_menu_portion_set_member"("portion_set_id", "modules_menu_id");

-- CreateIndex
CREATE INDEX "modules_inventory_fractional_residue_modules_inventory_id_idx" ON "modules_inventory_fractional_residue"("modules_inventory_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_inventory_fractional_residue_organization_id_branch_key" ON "modules_inventory_fractional_residue"("organization_id", "branch_id", "modules_inventory_id");

-- CreateIndex
CREATE INDEX "modules_sales_channel_organization_id_is_active_display_ord_idx" ON "modules_sales_channel"("organization_id", "is_active", "display_order");

-- CreateIndex
CREATE INDEX "modules_sales_channel_branch_ids_idx" ON "modules_sales_channel" USING GIN ("branch_ids");

-- CreateIndex
CREATE INDEX "modules_sales_channel_organization_id_deleted_at_idx" ON "modules_sales_channel"("organization_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "modules_sales_channel_organization_id_code_key" ON "modules_sales_channel"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "modules_sales_channel_organization_id_barcode_key" ON "modules_sales_channel"("organization_id", "barcode");

-- CreateIndex
CREATE INDEX "modules_sales_channel_media_modules_sales_channel_id_idx" ON "modules_sales_channel_media"("modules_sales_channel_id");

-- CreateIndex
CREATE INDEX "modules_sales_channel_media_organization_id_idx" ON "modules_sales_channel_media"("organization_id");

-- CreateIndex
CREATE INDEX "modules_menu_channel_setting_channel_id_idx" ON "modules_menu_channel_setting"("channel_id");

-- CreateIndex
CREATE INDEX "modules_menu_channel_setting_organization_id_idx" ON "modules_menu_channel_setting"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_menu_channel_setting_modules_menu_id_channel_id_key" ON "modules_menu_channel_setting"("modules_menu_id", "channel_id");

-- CreateIndex
CREATE INDEX "modules_menu_option_channel_price_channel_id_idx" ON "modules_menu_option_channel_price"("channel_id");

-- CreateIndex
CREATE INDEX "modules_menu_option_channel_price_modules_menu_id_idx" ON "modules_menu_option_channel_price"("modules_menu_id");

-- CreateIndex
CREATE INDEX "modules_menu_option_channel_price_organization_id_idx" ON "modules_menu_option_channel_price"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_menu_option_channel_price_option_channel_key" ON "modules_menu_option_channel_price"("modules_menu_modifier_group_option_id", "channel_id");

-- CreateIndex
CREATE INDEX "modules_product_channel_price_modules_product_id_idx" ON "modules_product_channel_price"("modules_product_id");

-- CreateIndex
CREATE INDEX "modules_product_channel_price_modules_variant_id_idx" ON "modules_product_channel_price"("modules_variant_id");

-- CreateIndex
CREATE INDEX "modules_product_channel_price_channel_id_idx" ON "modules_product_channel_price"("channel_id");

-- CreateIndex
CREATE INDEX "modules_product_channel_price_organization_id_idx" ON "modules_product_channel_price"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_product_channel_price_product_variant_channel_key" ON "modules_product_channel_price"("modules_product_id", "modules_variant_id", "channel_id");

-- CreateIndex
CREATE INDEX "sale_order_organization_id_branch_id_created_at_idx" ON "sale_order"("organization_id", "branch_id", "created_at");

-- CreateIndex
CREATE INDEX "sale_order_organization_id_vertical_status_created_at_idx" ON "sale_order"("organization_id", "vertical", "status", "created_at");

-- CreateIndex
CREATE INDEX "sale_order_organization_id_channel_id_created_at_idx" ON "sale_order"("organization_id", "channel_id", "created_at");

-- CreateIndex
CREATE INDEX "sale_order_session_id_idx" ON "sale_order"("session_id");

-- CreateIndex
CREATE INDEX "sale_order_pos_session_id_idx" ON "sale_order"("pos_session_id");

-- CreateIndex
CREATE INDEX "sale_order_organization_id_customer_id_idx" ON "sale_order"("organization_id", "customer_id");

-- CreateIndex
CREATE INDEX "sale_order_applied_coupon_id_idx" ON "sale_order"("applied_coupon_id");

-- CreateIndex
CREATE INDEX "sale_order_created_by_user_id_idx" ON "sale_order"("created_by_user_id");

-- CreateIndex
CREATE INDEX "sale_order_organization_id_created_by_user_id_created_at_idx" ON "sale_order"("organization_id", "created_by_user_id", "created_at");

-- CreateIndex
CREATE INDEX "sale_order_table_id_idx" ON "sale_order"("table_id");

-- CreateIndex
CREATE INDEX "sale_order_organization_id_branch_id_guest_hold_until_idx" ON "sale_order"("organization_id", "branch_id", "guest_hold_until");

-- CreateIndex
CREATE INDEX "sale_order_order_number_customer_name_idx" ON "sale_order" USING GIN ("order_number" gin_trgm_ops, "customer_name" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "sale_order_organization_id_external_local_id_key" ON "sale_order"("organization_id", "external_local_id");

-- CreateIndex
CREATE UNIQUE INDEX "sale_order_organization_id_idempotency_key_key" ON "sale_order"("organization_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "sale_order_organization_id_order_number_key" ON "sale_order"("organization_id", "order_number");

-- CreateIndex
CREATE INDEX "guest_cancel_request_organization_id_branch_id_status_creat_idx" ON "guest_cancel_request"("organization_id", "branch_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "guest_cancel_request_sale_order_id_idx" ON "guest_cancel_request"("sale_order_id");

-- CreateIndex
CREATE INDEX "guest_cancel_request_session_id_idx" ON "guest_cancel_request"("session_id");

-- CreateIndex
CREATE INDEX "sale_order_line_product_id_idx" ON "sale_order_line"("product_id");

-- CreateIndex
CREATE INDEX "sale_order_line_kitchen_station_id_idx" ON "sale_order_line"("kitchen_station_id");

-- CreateIndex
CREATE INDEX "sale_order_line_sale_order_id_line_status_idx" ON "sale_order_line"("sale_order_id", "line_status");

-- CreateIndex
CREATE INDEX "sale_order_line_sale_order_id_combo_group_id_idx" ON "sale_order_line"("sale_order_id", "combo_group_id");

-- CreateIndex
CREATE INDEX "sale_order_line_combo_id_idx" ON "sale_order_line"("combo_id");

-- CreateIndex
CREATE INDEX "sale_order_line_combo_id_combo_item_type_idx" ON "sale_order_line"("combo_id", "combo_item_type");

-- CreateIndex
CREATE INDEX "sale_order_line_sale_order_id_portion_plate_id_idx" ON "sale_order_line"("sale_order_id", "portion_plate_id");

-- CreateIndex
CREATE INDEX "sale_order_line_portion_set_id_idx" ON "sale_order_line"("portion_set_id");

-- CreateIndex
CREATE INDEX "sale_order_line_fired_at_idx" ON "sale_order_line"("fired_at");

-- CreateIndex
CREATE INDEX "sale_order_line_served_by_served_at_idx" ON "sale_order_line"("served_by", "served_at");

-- CreateIndex
CREATE UNIQUE INDEX "sale_order_line_sale_order_id_external_line_local_id_key" ON "sale_order_line"("sale_order_id", "external_line_local_id");

-- CreateIndex
CREATE INDEX "sale_order_payment_sale_order_id_idx" ON "sale_order_payment"("sale_order_id");

-- CreateIndex
CREATE INDEX "sale_order_payment_sale_order_id_method_idx" ON "sale_order_payment"("sale_order_id", "method");

-- CreateIndex
CREATE INDEX "sale_order_payment_created_at_idx" ON "sale_order_payment"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "sale_order_payment_sale_order_id_client_leg_id_key" ON "sale_order_payment"("sale_order_id", "client_leg_id");

-- CreateIndex
CREATE UNIQUE INDEX "sale_order_line_modules_product_sale_order_line_id_key" ON "sale_order_line_modules_product"("sale_order_line_id");

-- CreateIndex
CREATE INDEX "sale_order_line_modules_product_modules_product_id_idx" ON "sale_order_line_modules_product"("modules_product_id");

-- CreateIndex
CREATE UNIQUE INDEX "sale_order_line_modules_menu_sale_order_line_id_key" ON "sale_order_line_modules_menu"("sale_order_line_id");

-- CreateIndex
CREATE INDEX "sale_order_line_modules_menu_modules_menu_id_idx" ON "sale_order_line_modules_menu"("modules_menu_id");

-- CreateIndex
CREATE INDEX "modules_sale_order_discount_organization_id_source_created__idx" ON "modules_sale_order_discount"("organization_id", "source", "created_at");

-- CreateIndex
CREATE INDEX "modules_sale_order_discount_sale_order_id_idx" ON "modules_sale_order_discount"("sale_order_id");

-- CreateIndex
CREATE INDEX "modules_sale_order_discount_sale_order_line_id_idx" ON "modules_sale_order_discount"("sale_order_line_id");

-- CreateIndex
CREATE INDEX "modules_sale_order_discount_applied_by_user_id_idx" ON "modules_sale_order_discount"("applied_by_user_id");

-- CreateIndex
CREATE INDEX "modules_sale_order_discount_reason_code_idx" ON "modules_sale_order_discount"("reason_code");

-- CreateIndex
CREATE INDEX "modules_stock_transfer_organization_id_status_idx" ON "modules_stock_transfer"("organization_id", "status");

-- CreateIndex
CREATE INDEX "modules_stock_transfer_from_branch_id_idx" ON "modules_stock_transfer"("from_branch_id");

-- CreateIndex
CREATE INDEX "modules_stock_transfer_to_branch_id_idx" ON "modules_stock_transfer"("to_branch_id");

-- CreateIndex
CREATE INDEX "modules_stock_transfer_reference_idx" ON "modules_stock_transfer" USING GIN ("reference" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "modules_stock_transfer_organization_id_reference_key" ON "modules_stock_transfer"("organization_id", "reference");

-- CreateIndex
CREATE INDEX "modules_stock_transfer_line_transfer_id_idx" ON "modules_stock_transfer_line"("transfer_id");

-- CreateIndex
CREATE INDEX "modules_stock_transfer_line_source_inventory_id_idx" ON "modules_stock_transfer_line"("source_inventory_id");

-- CreateIndex
CREATE INDEX "modules_stock_transfer_line_destination_inventory_id_idx" ON "modules_stock_transfer_line"("destination_inventory_id");

-- CreateIndex
CREATE INDEX "modules_stock_request_organization_id_status_idx" ON "modules_stock_request"("organization_id", "status");

-- CreateIndex
CREATE INDEX "modules_stock_request_organization_id_supplying_branch_id_s_idx" ON "modules_stock_request"("organization_id", "supplying_branch_id", "status");

-- CreateIndex
CREATE INDEX "modules_stock_request_organization_id_requesting_branch_id__idx" ON "modules_stock_request"("organization_id", "requesting_branch_id", "status");

-- CreateIndex
CREATE INDEX "modules_stock_request_parent_request_id_idx" ON "modules_stock_request"("parent_request_id");

-- CreateIndex
CREATE INDEX "modules_stock_request_reference_idx" ON "modules_stock_request" USING GIN ("reference" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "modules_stock_request_organization_id_reference_key" ON "modules_stock_request"("organization_id", "reference");

-- CreateIndex
CREATE INDEX "modules_stock_request_line_request_id_idx" ON "modules_stock_request_line"("request_id");

-- CreateIndex
CREATE INDEX "modules_stock_request_line_source_inventory_id_idx" ON "modules_stock_request_line"("source_inventory_id");

-- CreateIndex
CREATE INDEX "modules_stock_request_line_destination_inventory_id_idx" ON "modules_stock_request_line"("destination_inventory_id");

-- CreateIndex
CREATE INDEX "modules_stock_request_event_request_id_created_at_idx" ON "modules_stock_request_event"("request_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "modules_stock_request_event_request_id_client_action_id_key" ON "modules_stock_request_event"("request_id", "client_action_id");

-- CreateIndex
CREATE INDEX "modules_purchase_order_organization_id_status_idx" ON "modules_purchase_order"("organization_id", "status");

-- CreateIndex
CREATE INDEX "modules_purchase_order_organization_id_created_at_idx" ON "modules_purchase_order"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "modules_purchase_order_supplier_id_idx" ON "modules_purchase_order"("supplier_id");

-- CreateIndex
CREATE INDEX "modules_purchase_order_organization_id_payment_due_date_idx" ON "modules_purchase_order"("organization_id", "payment_due_date");

-- CreateIndex
CREATE INDEX "modules_purchase_order_reference_idx" ON "modules_purchase_order" USING GIN ("reference" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "modules_purchase_order_organization_id_reference_key" ON "modules_purchase_order"("organization_id", "reference");

-- CreateIndex
CREATE INDEX "modules_purchase_order_line_purchase_order_id_idx" ON "modules_purchase_order_line"("purchase_order_id");

-- CreateIndex
CREATE INDEX "modules_purchase_order_line_modules_inventory_id_idx" ON "modules_purchase_order_line"("modules_inventory_id");

-- CreateIndex
CREATE INDEX "modules_purchase_order_receipt_organization_id_purchase_ord_idx" ON "modules_purchase_order_receipt"("organization_id", "purchase_order_id");

-- CreateIndex
CREATE INDEX "modules_purchase_order_receipt_line_receipt_id_idx" ON "modules_purchase_order_receipt_line"("receipt_id");

-- CreateIndex
CREATE INDEX "modules_purchase_order_receipt_line_purchase_order_line_id_idx" ON "modules_purchase_order_receipt_line"("purchase_order_line_id");

-- CreateIndex
CREATE INDEX "modules_prep_item_organization_id_is_active_idx" ON "modules_prep_item"("organization_id", "is_active");

-- CreateIndex
CREATE INDEX "modules_prep_item_organization_id_branch_id_idx" ON "modules_prep_item"("organization_id", "branch_id");

-- CreateIndex
CREATE INDEX "modules_prep_item_output_inventory_id_idx" ON "modules_prep_item"("output_inventory_id");

-- CreateIndex
CREATE INDEX "modules_prep_item_organization_id_barcode_idx" ON "modules_prep_item"("organization_id", "barcode");

-- CreateIndex
CREATE INDEX "modules_prep_item_line_organization_id_idx" ON "modules_prep_item_line"("organization_id");

-- CreateIndex
CREATE INDEX "modules_prep_item_line_prep_item_id_deleted_at_idx" ON "modules_prep_item_line"("prep_item_id", "deleted_at");

-- CreateIndex
CREATE INDEX "modules_prep_item_line_modules_inventory_id_idx" ON "modules_prep_item_line"("modules_inventory_id");

-- CreateIndex
CREATE INDEX "modules_prep_batch_organization_id_created_at_idx" ON "modules_prep_batch"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "modules_prep_batch_organization_id_branch_id_created_at_idx" ON "modules_prep_batch"("organization_id", "branch_id", "created_at");

-- CreateIndex
CREATE INDEX "modules_prep_batch_organization_id_status_expires_at_idx" ON "modules_prep_batch"("organization_id", "status", "expires_at");

-- CreateIndex
CREATE INDEX "modules_prep_batch_prep_item_id_idx" ON "modules_prep_batch"("prep_item_id");

-- CreateIndex
CREATE INDEX "modules_prep_batch_line_organization_id_idx" ON "modules_prep_batch_line"("organization_id");

-- CreateIndex
CREATE INDEX "modules_prep_batch_line_prep_batch_id_idx" ON "modules_prep_batch_line"("prep_batch_id");

-- CreateIndex
CREATE INDEX "modules_prep_batch_line_modules_inventory_id_idx" ON "modules_prep_batch_line"("modules_inventory_id");

-- CreateIndex
CREATE INDEX "modules_kitchen_organization_id_branch_id_deleted_at_idx" ON "modules_kitchen"("organization_id", "branch_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "modules_kitchen_organization_id_branch_id_station_type_key" ON "modules_kitchen"("organization_id", "branch_id", "station_type");

-- CreateIndex
CREATE UNIQUE INDEX "modules_kitchen_organization_id_barcode_key" ON "modules_kitchen"("organization_id", "barcode");

-- CreateIndex
CREATE UNIQUE INDEX "modules_table_qr_token_key" ON "modules_table"("qr_token");

-- CreateIndex
CREATE INDEX "modules_table_organization_id_status_idx" ON "modules_table"("organization_id", "status");

-- CreateIndex
CREATE INDEX "modules_table_organization_id_branch_id_deleted_at_idx" ON "modules_table"("organization_id", "branch_id", "deleted_at");

-- CreateIndex
CREATE INDEX "modules_table_name_code_idx" ON "modules_table" USING GIN ("name" gin_trgm_ops, "code" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "modules_table_organization_id_branch_id_name_key" ON "modules_table"("organization_id", "branch_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "modules_table_organization_id_barcode_key" ON "modules_table"("organization_id", "barcode");

-- CreateIndex
CREATE INDEX "modules_table_media_modules_table_id_idx" ON "modules_table_media"("modules_table_id");

-- CreateIndex
CREATE INDEX "modules_table_media_organization_id_idx" ON "modules_table_media"("organization_id");

-- CreateIndex
CREATE INDEX "modules_reservation_organization_id_branch_id_reserved_at_idx" ON "modules_reservation"("organization_id", "branch_id", "reserved_at");

-- CreateIndex
CREATE INDEX "modules_reservation_organization_id_status_idx" ON "modules_reservation"("organization_id", "status");

-- CreateIndex
CREATE INDEX "modules_reservation_table_id_idx" ON "modules_reservation"("table_id");

-- CreateIndex
CREATE INDEX "modules_reservation_customer_id_idx" ON "modules_reservation"("customer_id");

-- CreateIndex
CREATE INDEX "modules_reservation_organization_id_branch_id_deleted_at_idx" ON "modules_reservation"("organization_id", "branch_id", "deleted_at");

-- CreateIndex
CREATE INDEX "modules_reservation_reference_guest_name_guest_phone_idx" ON "modules_reservation" USING GIN ("reference" gin_trgm_ops, "guest_name" gin_trgm_ops, "guest_phone" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "modules_reservation_organization_id_reference_key" ON "modules_reservation"("organization_id", "reference");

-- CreateIndex
CREATE INDEX "modules_reservation_media_modules_reservation_id_idx" ON "modules_reservation_media"("modules_reservation_id");

-- CreateIndex
CREATE INDEX "modules_reservation_media_organization_id_idx" ON "modules_reservation_media"("organization_id");

-- CreateIndex
CREATE INDEX "modules_table_session_organization_id_branch_id_idx" ON "modules_table_session"("organization_id", "branch_id");

-- CreateIndex
CREATE INDEX "modules_table_session_table_id_status_idx" ON "modules_table_session"("table_id", "status");

-- CreateIndex
CREATE INDEX "modules_table_session_reservation_id_idx" ON "modules_table_session"("reservation_id");

-- CreateIndex
CREATE INDEX "modules_table_transfer_organization_id_target_table_id_crea_idx" ON "modules_table_transfer"("organization_id", "target_table_id", "created_at");

-- CreateIndex
CREATE INDEX "modules_table_transfer_organization_id_branch_id_created_at_idx" ON "modules_table_transfer"("organization_id", "branch_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "modules_table_transfer_organization_id_idempotency_key_key" ON "modules_table_transfer"("organization_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "modules_service_call_organization_id_branch_id_status_idx" ON "modules_service_call"("organization_id", "branch_id", "status");

-- CreateIndex
CREATE INDEX "modules_service_call_organization_id_branch_id_kind_status_idx" ON "modules_service_call"("organization_id", "branch_id", "kind", "status");

-- CreateIndex
CREATE INDEX "modules_service_call_table_id_status_idx" ON "modules_service_call"("table_id", "status");

-- CreateIndex
CREATE INDEX "modules_service_call_session_id_idx" ON "modules_service_call"("session_id");

-- CreateIndex
CREATE INDEX "modules_service_call_sale_order_line_id_idx" ON "modules_service_call"("sale_order_line_id");

-- CreateIndex
CREATE INDEX "modules_service_call_organization_id_branch_id_requested_at_idx" ON "modules_service_call"("organization_id", "branch_id", "requested_at");

-- CreateIndex
CREATE INDEX "modules_service_call_resolved_by_resolved_at_idx" ON "modules_service_call"("resolved_by", "resolved_at");

-- CreateIndex
CREATE INDEX "modules_device_organization_id_branch_id_status_idx" ON "modules_device"("organization_id", "branch_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "modules_device_organization_id_identifier_key" ON "modules_device"("organization_id", "identifier");

-- CreateIndex
CREATE INDEX "modules_print_bridge_organization_id_branch_id_deleted_at_idx" ON "modules_print_bridge"("organization_id", "branch_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "modules_print_bridge_organization_id_install_id_key" ON "modules_print_bridge"("organization_id", "install_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_print_bridge_token_hash_key" ON "modules_print_bridge"("token_hash");

-- CreateIndex
CREATE INDEX "modules_print_job_bridge_id_status_created_at_idx" ON "modules_print_job"("bridge_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "modules_print_job_organization_id_branch_id_created_at_idx" ON "modules_print_job"("organization_id", "branch_id", "created_at");

-- CreateIndex
CREATE INDEX "modules_print_job_status_claim_expires_at_idx" ON "modules_print_job"("status", "claim_expires_at");

-- CreateIndex
CREATE INDEX "modules_print_job_status_expires_at_idx" ON "modules_print_job"("status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "modules_print_job_organization_id_client_job_id_key" ON "modules_print_job"("organization_id", "client_job_id");

-- CreateIndex
CREATE INDEX "modules_print_device_pairing_organization_id_branch_id_dele_idx" ON "modules_print_device_pairing"("organization_id", "branch_id", "deleted_at");

-- CreateIndex
CREATE INDEX "modules_print_device_pairing_bridge_id_idx" ON "modules_print_device_pairing"("bridge_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_print_device_pairing_organization_id_install_id_key" ON "modules_print_device_pairing"("organization_id", "install_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_print_pairing_session_code_hash_key" ON "modules_print_pairing_session"("code_hash");

-- CreateIndex
CREATE INDEX "modules_print_pairing_session_expires_at_idx" ON "modules_print_pairing_session"("expires_at");

-- CreateIndex
CREATE INDEX "modules_shift_organization_id_branch_id_start_at_idx" ON "modules_shift"("organization_id", "branch_id", "start_at");

-- CreateIndex
CREATE INDEX "modules_shift_user_id_idx" ON "modules_shift"("user_id");

-- CreateIndex
CREATE INDEX "modules_time_clock_entry_organization_id_branch_id_user_id_idx" ON "modules_time_clock_entry"("organization_id", "branch_id", "user_id");

-- CreateIndex
CREATE INDEX "modules_time_clock_entry_user_id_clock_out_at_idx" ON "modules_time_clock_entry"("user_id", "clock_out_at");

-- CreateIndex
CREATE INDEX "modules_time_clock_entry_shift_id_idx" ON "modules_time_clock_entry"("shift_id");

-- CreateIndex
CREATE INDEX "modules_time_clock_entry_organization_id_branch_id_business_idx" ON "modules_time_clock_entry"("organization_id", "branch_id", "business_date");

-- CreateIndex
CREATE INDEX "modules_time_clock_entry_organization_id_user_id_business_d_idx" ON "modules_time_clock_entry"("organization_id", "user_id", "business_date");

-- CreateIndex
CREATE INDEX "modules_time_clock_entry_organization_id_daily_status_busin_idx" ON "modules_time_clock_entry"("organization_id", "daily_status", "business_date");

-- CreateIndex
CREATE UNIQUE INDEX "modules_time_clock_entry_organization_id_external_local_id_key" ON "modules_time_clock_entry"("organization_id", "external_local_id");

-- CreateIndex
CREATE INDEX "modules_attendance_policy_organization_id_idx" ON "modules_attendance_policy"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_attendance_policy_organization_id_branch_id_key" ON "modules_attendance_policy"("organization_id", "branch_id");

-- CreateIndex
CREATE INDEX "modules_work_location_organization_id_branch_id_idx" ON "modules_work_location"("organization_id", "branch_id");

-- CreateIndex
CREATE INDEX "modules_work_location_organization_id_is_active_idx" ON "modules_work_location"("organization_id", "is_active");

-- CreateIndex
CREATE INDEX "modules_shift_template_organization_id_branch_id_idx" ON "modules_shift_template"("organization_id", "branch_id");

-- CreateIndex
CREATE INDEX "modules_shift_template_organization_id_is_active_idx" ON "modules_shift_template"("organization_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "modules_shift_template_organization_id_code_key" ON "modules_shift_template"("organization_id", "code");

-- CreateIndex
CREATE INDEX "modules_attendance_assignment_organization_id_user_id_effec_idx" ON "modules_attendance_assignment"("organization_id", "user_id", "effective_from");

-- CreateIndex
CREATE INDEX "modules_attendance_assignment_organization_id_branch_id_idx" ON "modules_attendance_assignment"("organization_id", "branch_id");

-- CreateIndex
CREATE INDEX "modules_attendance_correction_organization_id_status_idx" ON "modules_attendance_correction"("organization_id", "status");

-- CreateIndex
CREATE INDEX "modules_attendance_correction_organization_id_branch_id_bus_idx" ON "modules_attendance_correction"("organization_id", "branch_id", "business_date");

-- CreateIndex
CREATE INDEX "modules_attendance_correction_organization_id_user_id_busin_idx" ON "modules_attendance_correction"("organization_id", "user_id", "business_date");

-- CreateIndex
CREATE INDEX "modules_attendance_correction_entry_id_idx" ON "modules_attendance_correction"("entry_id");

-- CreateIndex
CREATE INDEX "modules_attendance_event_organization_id_idx" ON "modules_attendance_event"("organization_id");

-- CreateIndex
CREATE INDEX "modules_attendance_event_organization_id_external_op_id_idx" ON "modules_attendance_event"("organization_id", "external_op_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_attendance_event_entry_id_seq_key" ON "modules_attendance_event"("entry_id", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "modules_attendance_event_entry_id_external_op_id_key" ON "modules_attendance_event"("entry_id", "external_op_id");

-- CreateIndex
CREATE INDEX "modules_attendance_day_exception_organization_id_date_idx" ON "modules_attendance_day_exception"("organization_id", "date");

-- CreateIndex
CREATE INDEX "modules_attendance_day_exception_organization_id_branch_id__idx" ON "modules_attendance_day_exception"("organization_id", "branch_id", "date");

-- CreateIndex
CREATE INDEX "modules_cash_handover_organization_id_branch_id_business_da_idx" ON "modules_cash_handover"("organization_id", "branch_id", "business_date");

-- CreateIndex
CREATE INDEX "modules_cash_handover_organization_id_status_idx" ON "modules_cash_handover"("organization_id", "status");

-- CreateIndex
CREATE INDEX "modules_cash_handover_issued_to_user_id_status_idx" ON "modules_cash_handover"("issued_to_user_id", "status");

-- CreateIndex
CREATE INDEX "modules_cash_handover_shift_id_idx" ON "modules_cash_handover"("shift_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_cash_handover_organization_id_external_local_id_key" ON "modules_cash_handover"("organization_id", "external_local_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_cash_handover_line_cash_handover_id_currency_code_key" ON "modules_cash_handover_line"("cash_handover_id", "currency_code");

-- CreateIndex
CREATE INDEX "modules_cash_handover_denomination_cash_handover_id_idx" ON "modules_cash_handover_denomination"("cash_handover_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_cash_handover_denomination_cash_handover_id_leg_cur_key" ON "modules_cash_handover_denomination"("cash_handover_id", "leg", "currency_code", "denomination_minor");

-- CreateIndex
CREATE INDEX "modules_cash_movement_cash_handover_id_idx" ON "modules_cash_movement"("cash_handover_id");

-- CreateIndex
CREATE INDEX "modules_cash_movement_organization_id_branch_id_created_at_idx" ON "modules_cash_movement"("organization_id", "branch_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "modules_cash_movement_organization_id_external_local_id_key" ON "modules_cash_movement"("organization_id", "external_local_id");

-- CreateIndex
CREATE INDEX "modules_cash_handover_event_organization_id_idx" ON "modules_cash_handover_event"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_cash_handover_event_cash_handover_id_seq_key" ON "modules_cash_handover_event"("cash_handover_id", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "modules_cash_handover_event_cash_handover_id_external_op_id_key" ON "modules_cash_handover_event"("cash_handover_id", "external_op_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_tip_config_organization_id_key" ON "modules_tip_config"("organization_id");

-- CreateIndex
CREATE INDEX "modules_tip_preset_organization_id_idx" ON "modules_tip_preset"("organization_id");

-- CreateIndex
CREATE INDEX "modules_tip_preset_config_id_idx" ON "modules_tip_preset"("config_id");

-- CreateIndex
CREATE INDEX "modules_promotion_organization_id_is_active_starts_at_ends__idx" ON "modules_promotion"("organization_id", "is_active", "starts_at", "ends_at");

-- CreateIndex
CREATE INDEX "modules_promotion_organization_id_deleted_at_idx" ON "modules_promotion"("organization_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "modules_promotion_organization_id_code_key" ON "modules_promotion"("organization_id", "code");

-- CreateIndex
CREATE INDEX "modules_combo_organization_id_idx" ON "modules_combo"("organization_id");

-- CreateIndex
CREATE INDEX "modules_combo_organization_id_deleted_at_idx" ON "modules_combo"("organization_id", "deleted_at");

-- CreateIndex
CREATE INDEX "modules_combo_organization_id_is_active_starts_at_ends_at_idx" ON "modules_combo"("organization_id", "is_active", "starts_at", "ends_at");

-- CreateIndex
CREATE INDEX "modules_combo_branch_ids_idx" ON "modules_combo" USING GIN ("branch_ids");

-- CreateIndex
CREATE INDEX "modules_combo_channel_setting_channel_id_idx" ON "modules_combo_channel_setting"("channel_id");

-- CreateIndex
CREATE INDEX "modules_combo_channel_setting_organization_id_idx" ON "modules_combo_channel_setting"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_combo_channel_setting_combo_id_channel_id_key" ON "modules_combo_channel_setting"("combo_id", "channel_id");

-- CreateIndex
CREATE INDEX "modules_combo_component_organization_id_idx" ON "modules_combo_component"("organization_id");

-- CreateIndex
CREATE INDEX "modules_combo_component_combo_id_idx" ON "modules_combo_component"("combo_id");

-- CreateIndex
CREATE INDEX "modules_combo_option_component_id_idx" ON "modules_combo_option"("component_id");

-- CreateIndex
CREATE INDEX "modules_combo_option_organization_id_idx" ON "modules_combo_option"("organization_id");

-- CreateIndex
CREATE INDEX "modules_combo_option_modules_product_id_idx" ON "modules_combo_option"("modules_product_id");

-- CreateIndex
CREATE INDEX "modules_combo_option_modules_menu_id_idx" ON "modules_combo_option"("modules_menu_id");

-- CreateIndex
CREATE INDEX "modules_combo_option_variant_combo_option_id_idx" ON "modules_combo_option_variant"("combo_option_id");

-- CreateIndex
CREATE INDEX "modules_combo_option_variant_organization_id_idx" ON "modules_combo_option_variant"("organization_id");

-- CreateIndex
CREATE INDEX "modules_combo_option_variant_modules_variant_id_idx" ON "modules_combo_option_variant"("modules_variant_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_combo_option_variant_combo_option_id_modules_varian_key" ON "modules_combo_option_variant"("combo_option_id", "modules_variant_id");

-- CreateIndex
CREATE INDEX "modules_combo_option_modifier_combo_option_id_idx" ON "modules_combo_option_modifier"("combo_option_id");

-- CreateIndex
CREATE INDEX "modules_combo_option_modifier_organization_id_idx" ON "modules_combo_option_modifier"("organization_id");

-- CreateIndex
CREATE INDEX "modules_combo_option_modifier_modules_menu_modifier_group_i_idx" ON "modules_combo_option_modifier"("modules_menu_modifier_group_id");

-- CreateIndex
CREATE INDEX "modules_combo_option_modifier_modules_menu_modifier_group_o_idx" ON "modules_combo_option_modifier"("modules_menu_modifier_group_option_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_combo_option_modifier_combo_option_id_modules_menu__key" ON "modules_combo_option_modifier"("combo_option_id", "modules_menu_modifier_group_id", "modules_menu_modifier_group_option_id");

-- CreateIndex
CREATE INDEX "modules_payment_method_organization_id_enabled_display_orde_idx" ON "modules_payment_method"("organization_id", "enabled", "display_order");

-- CreateIndex
CREATE INDEX "modules_payment_method_organization_id_deleted_at_idx" ON "modules_payment_method"("organization_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "modules_payment_method_organization_id_code_key" ON "modules_payment_method"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "manager_pin_organization_id_user_id_key" ON "manager_pin"("organization_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "manager_approval_jti_key" ON "manager_approval"("jti");

-- CreateIndex
CREATE INDEX "manager_approval_organization_id_action_issued_at_idx" ON "manager_approval"("organization_id", "action", "issued_at");

-- CreateIndex
CREATE INDEX "manager_approval_organization_id_actor_user_id_issued_at_idx" ON "manager_approval"("organization_id", "actor_user_id", "issued_at");

-- CreateIndex
CREATE INDEX "manager_approval_organization_id_approver_user_id_issued_at_idx" ON "manager_approval"("organization_id", "approver_user_id", "issued_at");

-- CreateIndex
CREATE INDEX "manager_approval_organization_id_subject_type_subject_id_idx" ON "manager_approval"("organization_id", "subject_type", "subject_id");

-- CreateIndex
CREATE UNIQUE INDEX "service_charge_application_sale_order_id_key" ON "service_charge_application"("sale_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "branch_service_charge_organization_id_branch_id_key" ON "branch_service_charge"("organization_id", "branch_id");

-- CreateIndex
CREATE INDEX "service_charge_tier_branch_service_charge_id_display_order_idx" ON "service_charge_tier"("branch_service_charge_id", "display_order");

-- CreateIndex
CREATE INDEX "order_tip_sale_order_id_idx" ON "order_tip"("sale_order_id");

-- CreateIndex
CREATE INDEX "order_tip_organization_id_idx" ON "order_tip"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "return_transaction_refund_order_id_key" ON "return_transaction"("refund_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "return_transaction_exchange_order_id_key" ON "return_transaction"("exchange_order_id");

-- CreateIndex
CREATE INDEX "return_transaction_organization_id_idx" ON "return_transaction"("organization_id");

-- CreateIndex
CREATE INDEX "return_transaction_original_order_id_idx" ON "return_transaction"("original_order_id");

-- CreateIndex
CREATE INDEX "outlet_branch_bill_config_organization_id_idx" ON "outlet_branch_bill_config"("organization_id");

-- CreateIndex
CREATE INDEX "org_currency_organization_id_is_active_idx" ON "org_currency"("organization_id", "is_active");

-- CreateIndex
CREATE INDEX "org_currency_organization_id_deleted_at_idx" ON "org_currency"("organization_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "org_currency_organization_id_currency_code_key" ON "org_currency"("organization_id", "currency_code");

-- CreateIndex
CREATE INDEX "coupon_organization_id_is_active_idx" ON "coupon"("organization_id", "is_active");

-- CreateIndex
CREATE INDEX "coupon_organization_id_valid_from_valid_to_idx" ON "coupon"("organization_id", "valid_from", "valid_to");

-- CreateIndex
CREATE UNIQUE INDEX "coupon_organization_id_code_key" ON "coupon"("organization_id", "code");

-- CreateIndex
CREATE INDEX "coupon_redemption_customer_id_coupon_id_idx" ON "coupon_redemption"("customer_id", "coupon_id");

-- CreateIndex
CREATE INDEX "coupon_redemption_organization_id_redeemed_at_idx" ON "coupon_redemption"("organization_id", "redeemed_at");

-- CreateIndex
CREATE UNIQUE INDEX "coupon_redemption_coupon_id_order_id_order_type_key" ON "coupon_redemption"("coupon_id", "order_id", "order_type");

-- CreateIndex
CREATE INDEX "voucher_customer_id_idx" ON "voucher"("customer_id");

-- CreateIndex
CREATE INDEX "voucher_organization_id_source_idx" ON "voucher"("organization_id", "source");

-- CreateIndex
CREATE UNIQUE INDEX "voucher_organization_id_code_key" ON "voucher"("organization_id", "code");

-- CreateIndex
CREATE INDEX "loyalty_program_organization_id_is_active_idx" ON "loyalty_program"("organization_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "store_credit_account_organization_id_customer_id_key" ON "store_credit_account"("organization_id", "customer_id");

-- CreateIndex
CREATE INDEX "store_credit_ledger_entry_store_credit_account_id_created_a_idx" ON "store_credit_ledger_entry"("store_credit_account_id", "created_at");

-- CreateIndex
CREATE INDEX "store_credit_ledger_entry_organization_id_created_at_idx" ON "store_credit_ledger_entry"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "store_credit_ledger_entry_sale_order_id_idx" ON "store_credit_ledger_entry"("sale_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "store_credit_ledger_entry_store_credit_account_id_idempoten_key" ON "store_credit_ledger_entry"("store_credit_account_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_account_organization_id_customer_id_key" ON "loyalty_account"("organization_id", "customer_id");

-- CreateIndex
CREATE INDEX "loyalty_ledger_entry_loyalty_account_id_created_at_idx" ON "loyalty_ledger_entry"("loyalty_account_id", "created_at");

-- CreateIndex
CREATE INDEX "loyalty_ledger_entry_organization_id_created_at_idx" ON "loyalty_ledger_entry"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "loyalty_ledger_entry_sale_order_id_idx" ON "loyalty_ledger_entry"("sale_order_id");

-- CreateIndex
CREATE INDEX "loyalty_ledger_entry_organization_id_expires_at_idx" ON "loyalty_ledger_entry"("organization_id", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_ledger_entry_loyalty_account_id_idempotency_key_key" ON "loyalty_ledger_entry"("loyalty_account_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_policy_organization_id_branch_id_key" ON "loyalty_policy"("organization_id", "branch_id");

-- CreateIndex
CREATE INDEX "loyalty_earn_rule_loyalty_policy_id_is_active_idx" ON "loyalty_earn_rule"("loyalty_policy_id", "is_active");

-- CreateIndex
CREATE INDEX "loyalty_earn_rule_organization_id_scope_target_id_idx" ON "loyalty_earn_rule"("organization_id", "scope", "target_id");

-- CreateIndex
CREATE INDEX "loyalty_tier_loyalty_policy_id_threshold_value_idx" ON "loyalty_tier"("loyalty_policy_id", "threshold_value");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_tier_organization_id_code_key" ON "loyalty_tier"("organization_id", "code");

-- CreateIndex
CREATE INDEX "stamp_card_program_organization_id_is_active_idx" ON "stamp_card_program"("organization_id", "is_active");

-- CreateIndex
CREATE INDEX "stamp_card_customer_id_program_id_idx" ON "stamp_card"("customer_id", "program_id");

-- CreateIndex
CREATE INDEX "stamp_card_organization_id_idx" ON "stamp_card"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "plan_slug_key" ON "plan"("slug");

-- CreateIndex
CREATE INDEX "plan_is_active_is_public_sort_order_idx" ON "plan"("is_active", "is_public", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "plan_module_plan_id_module_code_key" ON "plan_module"("plan_id", "module_code");

-- CreateIndex
CREATE UNIQUE INDEX "plan_limit_plan_id_limit_key_key" ON "plan_limit"("plan_id", "limit_key");

-- CreateIndex
CREATE INDEX "plan_feature_feature_code_idx" ON "plan_feature"("feature_code");

-- CreateIndex
CREATE UNIQUE INDEX "plan_feature_plan_id_feature_code_key" ON "plan_feature"("plan_id", "feature_code");

-- CreateIndex
CREATE UNIQUE INDEX "feature_code_key" ON "feature"("code");

-- CreateIndex
CREATE INDEX "feature_module_idx" ON "feature"("module");

-- CreateIndex
CREATE INDEX "feature_is_active_idx" ON "feature"("is_active");

-- CreateIndex
CREATE UNIQUE INDEX "organization_subscription_organization_id_key" ON "organization_subscription"("organization_id");

-- CreateIndex
CREATE INDEX "organization_subscription_plan_id_idx" ON "organization_subscription"("plan_id");

-- CreateIndex
CREATE INDEX "organization_subscription_status_current_period_end_idx" ON "organization_subscription"("status", "current_period_end");

-- CreateIndex
CREATE INDEX "organization_subscription_trial_end_idx" ON "organization_subscription"("trial_end");

-- CreateIndex
CREATE INDEX "organization_subscription_promo_until_idx" ON "organization_subscription"("promo_until");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_module_organization_subscription_id_module_cod_key" ON "subscription_module"("organization_subscription_id", "module_code");

-- CreateIndex
CREATE INDEX "subscription_event_organization_id_created_at_idx" ON "subscription_event"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "subscription_event_subscription_id_created_at_idx" ON "subscription_event"("subscription_id", "created_at");

-- CreateIndex
CREATE INDEX "subscription_event_organization_id_kind_created_at_idx" ON "subscription_event"("organization_id", "kind", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_coupon_code_key" ON "subscription_coupon"("code");

-- CreateIndex
CREATE INDEX "subscription_coupon_is_active_valid_from_valid_until_idx" ON "subscription_coupon"("is_active", "valid_from", "valid_until");

-- CreateIndex
CREATE INDEX "subscription_coupon_redemption_coupon_id_idx" ON "subscription_coupon_redemption"("coupon_id");

-- CreateIndex
CREATE INDEX "subscription_coupon_redemption_subscription_id_idx" ON "subscription_coupon_redemption"("subscription_id");

-- CreateIndex
CREATE INDEX "subscription_coupon_redemption_organization_id_idx" ON "subscription_coupon_redemption"("organization_id");

-- CreateIndex
CREATE INDEX "subscription_discount_organization_id_is_active_starts_at_e_idx" ON "subscription_discount"("organization_id", "is_active", "starts_at", "ends_at");

-- CreateIndex
CREATE INDEX "subscription_discount_organization_subscription_id_idx" ON "subscription_discount"("organization_subscription_id");

-- CreateIndex
CREATE INDEX "subscription_discount_branch_id_idx" ON "subscription_discount"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_generation_key_key" ON "invoice"("generation_key");

-- CreateIndex
CREATE INDEX "invoice_subscription_id_idx" ON "invoice"("subscription_id");

-- CreateIndex
CREATE INDEX "invoice_organization_id_status_idx" ON "invoice"("organization_id", "status");

-- CreateIndex
CREATE INDEX "invoice_issued_by_user_id_idx" ON "invoice"("issued_by_user_id");

-- CreateIndex
CREATE INDEX "invoice_status_due_date_idx" ON "invoice"("status", "due_date");

-- CreateIndex
CREATE INDEX "invoice_organization_id_invoice_group_id_idx" ON "invoice"("organization_id", "invoice_group_id");

-- CreateIndex
CREATE INDEX "invoice_branch_id_idx" ON "invoice"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_organization_id_reference_key" ON "invoice"("organization_id", "reference");

-- CreateIndex
CREATE INDEX "invoice_line_invoice_id_idx" ON "invoice_line"("invoice_id");

-- CreateIndex
CREATE INDEX "invoice_line_invoice_id_sort_order_idx" ON "invoice_line"("invoice_id", "sort_order");

-- CreateIndex
CREATE INDEX "invoice_line_branch_id_idx" ON "invoice_line"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_idempotency_key_key" ON "payment"("idempotency_key");

-- CreateIndex
CREATE INDEX "payment_invoice_id_idx" ON "payment"("invoice_id");

-- CreateIndex
CREATE INDEX "payment_organization_id_status_idx" ON "payment"("organization_id", "status");

-- CreateIndex
CREATE INDEX "payment_status_submitted_at_idx" ON "payment"("status", "submitted_at");

-- CreateIndex
CREATE INDEX "payment_payment_account_id_idx" ON "payment"("payment_account_id");

-- CreateIndex
CREATE INDEX "payment_slip_file_id_idx" ON "payment"("slip_file_id");

-- CreateIndex
CREATE INDEX "billing_payment_account_is_active_sort_order_idx" ON "billing_payment_account"("is_active", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "platform_billing_profile_singleton_key" ON "platform_billing_profile"("singleton");

-- CreateIndex
CREATE INDEX "entity_translation_organization_id_entity_type_entity_id_idx" ON "entity_translation"("organization_id", "entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "entity_translation_organization_id_locale_idx" ON "entity_translation"("organization_id", "locale");

-- CreateIndex
CREATE INDEX "entity_translation_value_idx" ON "entity_translation" USING GIN ("value" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "entity_translation_entity_type_entity_id_field_locale_key" ON "entity_translation"("entity_type", "entity_id", "field", "locale");

-- CreateIndex
CREATE INDEX "organization_language_organization_id_enabled_idx" ON "organization_language"("organization_id", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "organization_language_organization_id_code_key" ON "organization_language"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "setting_organization_id_key_branch_id_key" ON "setting"("organization_id", "key", "branch_id");

-- CreateIndex
CREATE INDEX "notification_user_id_read_at_created_at_idx" ON "notification"("user_id", "read_at", "created_at");

-- CreateIndex
CREATE INDEX "notification_organization_id_type_idx" ON "notification"("organization_id", "type");

-- CreateIndex
CREATE UNIQUE INDEX "notification_preference_user_id_organization_id_type_channe_key" ON "notification_preference"("user_id", "organization_id", "type", "channel");

-- CreateIndex
CREATE INDEX "audit_log_organization_id_created_at_idx" ON "audit_log"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_log_organization_id_action_created_at_idx" ON "audit_log"("organization_id", "action", "created_at");

-- CreateIndex
CREATE INDEX "audit_log_organization_id_actor_user_id_created_at_idx" ON "audit_log"("organization_id", "actor_user_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_log_organization_id_branch_id_created_at_idx" ON "audit_log"("organization_id", "branch_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_log_organization_id_severity_created_at_idx" ON "audit_log"("organization_id", "severity", "created_at");

-- CreateIndex
CREATE INDEX "audit_log_organization_id_entity_type_entity_id_created_at_idx" ON "audit_log"("organization_id", "entity_type", "entity_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_log_entity_type_entity_id_idx" ON "audit_log"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "audit_log_is_staff_action_created_at_idx" ON "audit_log"("is_staff_action", "created_at");

-- CreateIndex
CREATE INDEX "audit_log_organization_id_session_id_created_at_idx" ON "audit_log"("organization_id", "session_id", "created_at");

-- CreateIndex
CREATE INDEX "api_key_user_id_idx" ON "api_key"("user_id");

-- CreateIndex
CREATE INDEX "api_key_key_prefix_idx" ON "api_key"("key_prefix");

-- CreateIndex
CREATE INDEX "api_key_revoked_at_idx" ON "api_key"("revoked_at");

-- CreateIndex
CREATE UNIQUE INDEX "api_key_organization_id_name_key" ON "api_key"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "usage_event_dedupe_key_key" ON "usage_event"("dedupe_key");

-- CreateIndex
CREATE INDEX "usage_event_organization_id_branch_id_metric_type_occurred__idx" ON "usage_event"("organization_id", "branch_id", "metric_type", "occurred_at");

-- CreateIndex
CREATE INDEX "usage_event_occurred_at_idx" ON "usage_event"("occurred_at");

-- CreateIndex
CREATE INDEX "usage_daily_rollup_organization_id_branch_id_metric_type_da_idx" ON "usage_daily_rollup"("organization_id", "branch_id", "metric_type", "day");

-- CreateIndex
CREATE INDEX "usage_daily_rollup_metric_type_day_idx" ON "usage_daily_rollup"("metric_type", "day");

-- CreateIndex
CREATE UNIQUE INDEX "usage_daily_rollup_organization_id_branch_id_metric_type_su_key" ON "usage_daily_rollup"("organization_id", "branch_id", "metric_type", "subtype", "day");

-- CreateIndex
CREATE INDEX "usage_api_endpoint_daily_organization_id_branch_id_day_idx" ON "usage_api_endpoint_daily"("organization_id", "branch_id", "day");

-- CreateIndex
CREATE UNIQUE INDEX "usage_api_endpoint_daily_organization_id_branch_id_day_rout_key" ON "usage_api_endpoint_daily"("organization_id", "branch_id", "day", "route", "method", "status_class");

-- CreateIndex
CREATE UNIQUE INDEX "notification_outbox_message_id_key" ON "notification_outbox"("message_id");

-- CreateIndex
CREATE INDEX "notification_outbox_status_available_at_idx" ON "notification_outbox"("status", "available_at");

-- CreateIndex
CREATE INDEX "notification_outbox_status_published_at_idx" ON "notification_outbox"("status", "published_at");

-- CreateIndex
CREATE INDEX "notification_outbox_organization_id_created_at_idx" ON "notification_outbox"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "notification_outbox_created_at_idx" ON "notification_outbox"("created_at");

-- CreateIndex
CREATE INDEX "notification_outbox_status_created_at_idx" ON "notification_outbox"("status", "created_at");

-- CreateIndex
CREATE INDEX "notification_outbox_recipient_idx" ON "notification_outbox"("recipient");

-- CreateIndex
CREATE INDEX "notification_attempt_message_id_created_at_idx" ON "notification_attempt"("message_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "notification_attempt_message_id_attempt_no_key" ON "notification_attempt"("message_id", "attempt_no");

-- CreateIndex
CREATE UNIQUE INDEX "platform_notify_config_singleton_key" ON "platform_notify_config"("singleton");

-- CreateIndex
CREATE UNIQUE INDEX "platform_whatsapp_destination_key_key" ON "platform_whatsapp_destination"("key");

-- CreateIndex
CREATE INDEX "platform_whatsapp_destination_enabled_idx" ON "platform_whatsapp_destination"("enabled");

-- AddForeignKey
ALTER TABLE "mfa_recovery_code" ADD CONSTRAINT "mfa_recovery_code_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webauthn_credential" ADD CONSTRAINT "webauthn_credential_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session" ADD CONSTRAINT "session_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_member" ADD CONSTRAINT "organization_member_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_member" ADD CONSTRAINT "organization_member_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_member" ADD CONSTRAINT "organization_member_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_member" ADD CONSTRAINT "organization_member_invited_by_id_fkey" FOREIGN KEY ("invited_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_member" ADD CONSTRAINT "organization_member_default_branch_id_fkey" FOREIGN KEY ("default_branch_id") REFERENCES "branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_member" ADD CONSTRAINT "organization_member_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "modules_department"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_branch_access" ADD CONSTRAINT "member_branch_access_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "organization_member"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_branch_access" ADD CONSTRAINT "member_branch_access_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role" ADD CONSTRAINT "role_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permission" ADD CONSTRAINT "role_permission_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "role"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permission" ADD CONSTRAINT "role_permission_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policy" ADD CONSTRAINT "policy_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policy" ADD CONSTRAINT "policy_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "role"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch" ADD CONSTRAINT "branch_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_department" ADD CONSTRAINT "modules_department_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entitlement_override" ADD CONSTRAINT "entitlement_override_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "file" ADD CONSTRAINT "file_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "file" ADD CONSTRAINT "file_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "program_release" ADD CONSTRAINT "program_release_program_id_fkey" FOREIGN KEY ("program_id") REFERENCES "program"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "program_release_asset" ADD CONSTRAINT "program_release_asset_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "program_release"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_media" ADD CONSTRAINT "supplier_media_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_currency" ADD CONSTRAINT "supplier_currency_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "district" ADD CONSTRAINT "district_province_id_fkey" FOREIGN KEY ("province_id") REFERENCES "province"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_inventory" ADD CONSTRAINT "modules_inventory_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_inventory_media" ADD CONSTRAINT "modules_inventory_media_modules_inventory_id_fkey" FOREIGN KEY ("modules_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_inventory_damage" ADD CONSTRAINT "modules_inventory_damage_modules_inventory_id_fkey" FOREIGN KEY ("modules_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_inventory_damage" ADD CONSTRAINT "modules_inventory_damage_stock_movement_id_fkey" FOREIGN KEY ("stock_movement_id") REFERENCES "modules_stock_movement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_stock_movement" ADD CONSTRAINT "modules_stock_movement_modules_inventory_id_fkey" FOREIGN KEY ("modules_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_stock_movement" ADD CONSTRAINT "modules_stock_movement_modules_inventory_batch_id_fkey" FOREIGN KEY ("modules_inventory_batch_id") REFERENCES "modules_inventory_batch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_stock_receipt" ADD CONSTRAINT "modules_stock_receipt_modules_inventory_id_fkey" FOREIGN KEY ("modules_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_stock_receipt" ADD CONSTRAINT "modules_stock_receipt_stock_movement_id_fkey" FOREIGN KEY ("stock_movement_id") REFERENCES "modules_stock_movement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_stock_receipt" ADD CONSTRAINT "modules_stock_receipt_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_stock_receipt" ADD CONSTRAINT "modules_stock_receipt_modules_inventory_batch_id_fkey" FOREIGN KEY ("modules_inventory_batch_id") REFERENCES "modules_inventory_batch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_stock_receipt" ADD CONSTRAINT "modules_stock_receipt_modules_purchase_order_receipt_line__fkey" FOREIGN KEY ("modules_purchase_order_receipt_line_id") REFERENCES "modules_purchase_order_receipt_line"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_inventory_batch" ADD CONSTRAINT "modules_inventory_batch_modules_inventory_id_fkey" FOREIGN KEY ("modules_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_product" ADD CONSTRAINT "modules_product_modules_inventory_id_fkey" FOREIGN KEY ("modules_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_product_media" ADD CONSTRAINT "modules_product_media_modules_product_id_fkey" FOREIGN KEY ("modules_product_id") REFERENCES "modules_product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_variant" ADD CONSTRAINT "modules_variant_modules_product_id_fkey" FOREIGN KEY ("modules_product_id") REFERENCES "modules_product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_product_stock_item" ADD CONSTRAINT "modules_product_stock_item_modules_product_id_fkey" FOREIGN KEY ("modules_product_id") REFERENCES "modules_product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_variant_stock_item" ADD CONSTRAINT "modules_variant_stock_item_modules_product_id_fkey" FOREIGN KEY ("modules_product_id") REFERENCES "modules_product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_variant_stock_item" ADD CONSTRAINT "modules_variant_stock_item_modules_variant_id_fkey" FOREIGN KEY ("modules_variant_id") REFERENCES "modules_variant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_product_batch" ADD CONSTRAINT "modules_product_batch_modules_product_id_fkey" FOREIGN KEY ("modules_product_id") REFERENCES "modules_product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_product_batch" ADD CONSTRAINT "modules_product_batch_modules_variant_id_fkey" FOREIGN KEY ("modules_variant_id") REFERENCES "modules_variant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_product_stock_movement" ADD CONSTRAINT "modules_product_stock_movement_modules_product_id_fkey" FOREIGN KEY ("modules_product_id") REFERENCES "modules_product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_menu_media" ADD CONSTRAINT "modules_menu_media_modules_menu_id_fkey" FOREIGN KEY ("modules_menu_id") REFERENCES "modules_menu"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_menu_modifier_group" ADD CONSTRAINT "modules_menu_modifier_group_modules_menu_id_fkey" FOREIGN KEY ("modules_menu_id") REFERENCES "modules_menu"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_menu_modifier_group_option" ADD CONSTRAINT "modules_menu_modifier_group_option_modules_menu_modifier_g_fkey" FOREIGN KEY ("modules_menu_modifier_group_id") REFERENCES "modules_menu_modifier_group"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_menu_modifier_group_option_cost_recipe" ADD CONSTRAINT "modules_menu_mod_cost_recipe_option_fkey" FOREIGN KEY ("modules_menu_modifier_group_option_id") REFERENCES "modules_menu_modifier_group_option"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_menu_modifier_group_option_cost_recipe" ADD CONSTRAINT "modules_menu_mod_cost_recipe_inventory_fkey" FOREIGN KEY ("modules_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_menu_portion_set_size" ADD CONSTRAINT "modules_menu_portion_set_size_portion_set_id_fkey" FOREIGN KEY ("portion_set_id") REFERENCES "modules_menu_portion_set"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_menu_portion_set_member" ADD CONSTRAINT "modules_menu_portion_set_member_portion_set_id_fkey" FOREIGN KEY ("portion_set_id") REFERENCES "modules_menu_portion_set"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_menu_portion_set_member" ADD CONSTRAINT "modules_menu_portion_set_member_modules_menu_id_fkey" FOREIGN KEY ("modules_menu_id") REFERENCES "modules_menu"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_inventory_fractional_residue" ADD CONSTRAINT "modules_inventory_fractional_residue_modules_inventory_id_fkey" FOREIGN KEY ("modules_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_sales_channel_media" ADD CONSTRAINT "modules_sales_channel_media_modules_sales_channel_id_fkey" FOREIGN KEY ("modules_sales_channel_id") REFERENCES "modules_sales_channel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_menu_channel_setting" ADD CONSTRAINT "modules_menu_channel_setting_modules_menu_id_fkey" FOREIGN KEY ("modules_menu_id") REFERENCES "modules_menu"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_menu_channel_setting" ADD CONSTRAINT "modules_menu_channel_setting_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "modules_sales_channel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_menu_option_channel_price" ADD CONSTRAINT "modules_menu_option_channel_price_menu_fkey" FOREIGN KEY ("modules_menu_id") REFERENCES "modules_menu"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_menu_option_channel_price" ADD CONSTRAINT "modules_menu_option_channel_price_option_fkey" FOREIGN KEY ("modules_menu_modifier_group_option_id") REFERENCES "modules_menu_modifier_group_option"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_menu_option_channel_price" ADD CONSTRAINT "modules_menu_option_channel_price_channel_fkey" FOREIGN KEY ("channel_id") REFERENCES "modules_sales_channel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_product_channel_price" ADD CONSTRAINT "modules_product_channel_price_product_fkey" FOREIGN KEY ("modules_product_id") REFERENCES "modules_product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_product_channel_price" ADD CONSTRAINT "modules_product_channel_price_variant_fkey" FOREIGN KEY ("modules_variant_id") REFERENCES "modules_variant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_product_channel_price" ADD CONSTRAINT "modules_product_channel_price_channel_fkey" FOREIGN KEY ("channel_id") REFERENCES "modules_sales_channel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "modules_table_session"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_order_line" ADD CONSTRAINT "sale_order_line_sale_order_id_fkey" FOREIGN KEY ("sale_order_id") REFERENCES "sale_order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_order_payment" ADD CONSTRAINT "sale_order_payment_sale_order_id_fkey" FOREIGN KEY ("sale_order_id") REFERENCES "sale_order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_order_line_modules_product" ADD CONSTRAINT "sale_order_line_modules_product_sale_order_line_id_fkey" FOREIGN KEY ("sale_order_line_id") REFERENCES "sale_order_line"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_order_line_modules_product" ADD CONSTRAINT "sale_order_line_modules_product_modules_product_id_fkey" FOREIGN KEY ("modules_product_id") REFERENCES "modules_product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_order_line_modules_menu" ADD CONSTRAINT "sale_order_line_modules_menu_sale_order_line_id_fkey" FOREIGN KEY ("sale_order_line_id") REFERENCES "sale_order_line"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_order_line_modules_menu" ADD CONSTRAINT "sale_order_line_modules_menu_modules_menu_id_fkey" FOREIGN KEY ("modules_menu_id") REFERENCES "modules_menu"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_sale_order_discount" ADD CONSTRAINT "modules_sale_order_discount_sale_order_id_fkey" FOREIGN KEY ("sale_order_id") REFERENCES "sale_order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_sale_order_discount" ADD CONSTRAINT "modules_sale_order_discount_sale_order_line_id_fkey" FOREIGN KEY ("sale_order_line_id") REFERENCES "sale_order_line"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_stock_transfer_line" ADD CONSTRAINT "modules_stock_transfer_line_transfer_id_fkey" FOREIGN KEY ("transfer_id") REFERENCES "modules_stock_transfer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_stock_transfer_line" ADD CONSTRAINT "modules_stock_transfer_line_source_inventory_id_fkey" FOREIGN KEY ("source_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_stock_transfer_line" ADD CONSTRAINT "modules_stock_transfer_line_destination_inventory_id_fkey" FOREIGN KEY ("destination_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_stock_request" ADD CONSTRAINT "modules_stock_request_parent_request_id_fkey" FOREIGN KEY ("parent_request_id") REFERENCES "modules_stock_request"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_stock_request_line" ADD CONSTRAINT "modules_stock_request_line_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "modules_stock_request"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_stock_request_line" ADD CONSTRAINT "modules_stock_request_line_source_inventory_id_fkey" FOREIGN KEY ("source_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_stock_request_line" ADD CONSTRAINT "modules_stock_request_line_destination_inventory_id_fkey" FOREIGN KEY ("destination_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_stock_request_event" ADD CONSTRAINT "modules_stock_request_event_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "modules_stock_request"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_purchase_order" ADD CONSTRAINT "modules_purchase_order_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_purchase_order_line" ADD CONSTRAINT "modules_purchase_order_line_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "modules_purchase_order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_purchase_order_line" ADD CONSTRAINT "modules_purchase_order_line_modules_inventory_id_fkey" FOREIGN KEY ("modules_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_purchase_order_receipt" ADD CONSTRAINT "modules_purchase_order_receipt_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "modules_purchase_order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_purchase_order_receipt_line" ADD CONSTRAINT "modules_purchase_order_receipt_line_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "modules_purchase_order_receipt"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_purchase_order_receipt_line" ADD CONSTRAINT "modules_purchase_order_receipt_line_purchase_order_line_id_fkey" FOREIGN KEY ("purchase_order_line_id") REFERENCES "modules_purchase_order_line"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_prep_item" ADD CONSTRAINT "modules_prep_item_output_inventory_id_fkey" FOREIGN KEY ("output_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_prep_item_line" ADD CONSTRAINT "modules_prep_item_line_prep_item_id_fkey" FOREIGN KEY ("prep_item_id") REFERENCES "modules_prep_item"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_prep_item_line" ADD CONSTRAINT "modules_prep_item_line_modules_inventory_id_fkey" FOREIGN KEY ("modules_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_prep_batch" ADD CONSTRAINT "modules_prep_batch_prep_item_id_fkey" FOREIGN KEY ("prep_item_id") REFERENCES "modules_prep_item"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_prep_batch_line" ADD CONSTRAINT "modules_prep_batch_line_prep_batch_id_fkey" FOREIGN KEY ("prep_batch_id") REFERENCES "modules_prep_batch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_prep_batch_line" ADD CONSTRAINT "modules_prep_batch_line_modules_inventory_id_fkey" FOREIGN KEY ("modules_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_table_media" ADD CONSTRAINT "modules_table_media_modules_table_id_fkey" FOREIGN KEY ("modules_table_id") REFERENCES "modules_table"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_reservation" ADD CONSTRAINT "modules_reservation_table_id_fkey" FOREIGN KEY ("table_id") REFERENCES "modules_table"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_reservation_media" ADD CONSTRAINT "modules_reservation_media_modules_reservation_id_fkey" FOREIGN KEY ("modules_reservation_id") REFERENCES "modules_reservation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_table_session" ADD CONSTRAINT "modules_table_session_table_id_fkey" FOREIGN KEY ("table_id") REFERENCES "modules_table"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_print_job" ADD CONSTRAINT "modules_print_job_bridge_id_fkey" FOREIGN KEY ("bridge_id") REFERENCES "modules_print_bridge"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_print_job_payload" ADD CONSTRAINT "modules_print_job_payload_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "modules_print_job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_print_device_pairing" ADD CONSTRAINT "modules_print_device_pairing_bridge_id_fkey" FOREIGN KEY ("bridge_id") REFERENCES "modules_print_bridge"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_time_clock_entry" ADD CONSTRAINT "modules_time_clock_entry_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "modules_shift"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_attendance_correction" ADD CONSTRAINT "modules_attendance_correction_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "modules_time_clock_entry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_attendance_event" ADD CONSTRAINT "modules_attendance_event_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "modules_time_clock_entry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_cash_handover" ADD CONSTRAINT "modules_cash_handover_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "modules_shift"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_cash_handover_line" ADD CONSTRAINT "modules_cash_handover_line_cash_handover_id_fkey" FOREIGN KEY ("cash_handover_id") REFERENCES "modules_cash_handover"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_cash_handover_denomination" ADD CONSTRAINT "modules_cash_handover_denomination_cash_handover_id_fkey" FOREIGN KEY ("cash_handover_id") REFERENCES "modules_cash_handover"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_cash_movement" ADD CONSTRAINT "modules_cash_movement_cash_handover_id_fkey" FOREIGN KEY ("cash_handover_id") REFERENCES "modules_cash_handover"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_cash_handover_event" ADD CONSTRAINT "modules_cash_handover_event_cash_handover_id_fkey" FOREIGN KEY ("cash_handover_id") REFERENCES "modules_cash_handover"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_tip_preset" ADD CONSTRAINT "modules_tip_preset_config_id_fkey" FOREIGN KEY ("config_id") REFERENCES "modules_tip_config"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_combo_channel_setting" ADD CONSTRAINT "modules_combo_channel_setting_combo_id_fkey" FOREIGN KEY ("combo_id") REFERENCES "modules_combo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_combo_channel_setting" ADD CONSTRAINT "modules_combo_channel_setting_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "modules_sales_channel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_combo_component" ADD CONSTRAINT "modules_combo_component_combo_id_fkey" FOREIGN KEY ("combo_id") REFERENCES "modules_combo"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_combo_option" ADD CONSTRAINT "modules_combo_option_component_id_fkey" FOREIGN KEY ("component_id") REFERENCES "modules_combo_component"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_combo_option_variant" ADD CONSTRAINT "modules_combo_option_variant_combo_option_id_fkey" FOREIGN KEY ("combo_option_id") REFERENCES "modules_combo_option"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_combo_option_modifier" ADD CONSTRAINT "modules_combo_option_modifier_combo_option_id_fkey" FOREIGN KEY ("combo_option_id") REFERENCES "modules_combo_option"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_charge_application" ADD CONSTRAINT "service_charge_application_sale_order_id_fkey" FOREIGN KEY ("sale_order_id") REFERENCES "sale_order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_charge_tier" ADD CONSTRAINT "service_charge_tier_branch_service_charge_id_fkey" FOREIGN KEY ("branch_service_charge_id") REFERENCES "branch_service_charge"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_credit_ledger_entry" ADD CONSTRAINT "store_credit_ledger_entry_store_credit_account_id_fkey" FOREIGN KEY ("store_credit_account_id") REFERENCES "store_credit_account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_earn_rule" ADD CONSTRAINT "loyalty_earn_rule_loyalty_policy_id_fkey" FOREIGN KEY ("loyalty_policy_id") REFERENCES "loyalty_policy"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_tier" ADD CONSTRAINT "loyalty_tier_loyalty_policy_id_fkey" FOREIGN KEY ("loyalty_policy_id") REFERENCES "loyalty_policy"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_language" ADD CONSTRAINT "organization_language_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
