import { relations } from 'drizzle-orm';
import {
  bigint,
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

// Authenticated users synchronized from Firebase Auth
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  role: text('role').notNull().default('customer'),
  createdAt: timestamp('created_at').defaultNow(),
});

// Customer service inquiries submitted on the public site or tracked in admin
export const inquiries = pgTable('inquiries', {
  id: text('id').primaryKey(),
  userId: integer('user_id').references(() => users.id),
  customerName: text('customer_name').notNull(),
  whatsappNumber: text('whatsapp_number').notNull(),
  email: text('email').default(''),
  serviceCategory: text('service_category').notNull(),
  location: text('location').default(''),
  preferredDate: text('preferred_date').default(''),
  urgency: text('urgency').default('Standard'),
  taskDescription: text('task_description').notNull(),
  additionalDetails: text('additional_details').default(''),
  businessName: text('business_name').default(''),
  existingWebsite: text('existing_website').default(''),
  websiteType: text('website_type').default(''),
  includeMaintenance: boolean('include_maintenance').notNull().default(false),
  status: text('status').notNull().default('new'),
  adminNotes: text('admin_notes').default(''),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

// Customer reputation & reviews moderated by Allora administrators
export const customerReviews = pgTable('customer_reviews', {
  id: text('id').primaryKey(),
  userId: integer('user_id').references(() => users.id),
  customerName: text('customer_name').notNull(),
  displayName: text('display_name').notNull(),
  serviceCategory: text('service_category').notNull(),
  rating: integer('rating').notNull(),
  reviewText: text('review_text').notNull(),
  contactInformation: text('contact_information'),
  verifiedCustomer: boolean('verified_customer').notNull().default(false),
  hasMatchingCompletedRecord: boolean('has_matching_completed_record').notNull().default(false),
  matchedInquiryId: text('matched_inquiry_id'),
  displayPermission: boolean('display_permission').notNull().default(true),
  status: text('status').notNull().default('pending'),
  adminNotes: text('admin_notes').default(''),
  reviewedBy: text('reviewed_by'),
  approvedAt: timestamp('approved_at'),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

// AI-assisted social marketing campaigns & Meta publishing state
export const campaigns = pgTable('campaigns', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  serviceCategory: text('service_category').notNull(),
  targetAudience: text('target_audience').default(''),
  goal: text('goal').default(''),
  aspectRatio: text('aspect_ratio').default('1:1'),
  headline: text('headline').default(''),
  hook: text('hook').default(''),
  bodyCopy: text('body_copy').default(''),
  callToAction: text('call_to_action').default(''),
  hashtags: jsonb('hashtags').$type<string[]>().notNull().default([]),
  graphicData: jsonb('graphic_data').$type<Record<string, unknown> | null>(),
  customGraphicImage: text('custom_graphic_image'),
  status: text('status').notNull().default('draft'),
  approval: jsonb('approval').$type<Record<string, unknown> | null>(),
  platforms: jsonb('platforms').$type<string[]>().notNull().default(['facebook', 'instagram']),
  scheduledFor: timestamp('scheduled_for'),
  publishedAt: timestamp('published_at'),
  metaPublishResult: jsonb('meta_publish_result').$type<Record<string, unknown> | null>(),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

// Featured completed work portfolio entries
export const recentWork = pgTable('recent_work', {
  id: text('id').primaryKey(),
  jobNumber: text('job_number').notNull(),
  title: text('title').notNull(),
  category: text('category').notNull(),
  description: text('description').notNull(),
  location: text('location').default('Sylhet, Bangladesh'),
  status: text('status').default('Completed'),
  imageUrl: text('image_url').default(''),
  updatedAt: timestamp('updated_at').defaultNow(),
});

// Persistent administrator sessions
export const adminSessions = pgTable('admin_sessions', {
  token: text('token').primaryKey(),
  email: text('email').notNull(),
  isAdmin: boolean('is_admin').notNull().default(true),
  ip: text('ip'),
  userAgent: text('user_agent'),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  lastActiveAt: bigint('last_active_at', { mode: 'number' }).notNull(),
});

// External reputation & integration settings
export const reputationSettings = pgTable('reputation_settings', {
  id: text('id').primaryKey(),
  config: jsonb('config').$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const usersRelations = relations(users, ({ many }) => ({
  inquiries: many(inquiries),
  reviews: many(customerReviews),
}));

export const inquiriesRelations = relations(inquiries, ({ one }) => ({
  user: one(users, {
    fields: [inquiries.userId],
    references: [users.id],
  }),
}));

export const customerReviewsRelations = relations(customerReviews, ({ one }) => ({
  user: one(users, {
    fields: [customerReviews.userId],
    references: [users.id],
  }),
}));
