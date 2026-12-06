import { desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  adminSessions,
  campaigns,
  customerReviews,
  inquiries,
  recentWork,
  reputationSettings,
} from './schema.ts';

function toDateOrNow(val: unknown): Date {
  if (val instanceof Date && !Number.isNaN(val.getTime())) return val;
  if (typeof val === 'string' && val.trim()) {
    const d = new Date(val);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}

function toNullableDate(val: unknown): Date | null {
  if (!val) return null;
  if (val instanceof Date && !Number.isNaN(val.getTime())) return val;
  if (typeof val === 'string' && val.trim()) {
    const d = new Date(val);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
}

function toIsoString(val: Date | null | undefined): string | null {
  if (!val) return null;
  return val instanceof Date ? val.toISOString() : String(val);
}

// ----------------- CAMPAIGNS -----------------
export interface CampaignRecord {
  id: string;
  title: string;
  serviceCategory: string;
  targetAudience: string;
  goal: string;
  aspectRatio: string;
  headline: string;
  hook: string;
  bodyCopy: string;
  callToAction: string;
  hashtags: string[];
  graphicData: Record<string, unknown> | null;
  customGraphicImage: string | null;
  status: string;
  approval: Record<string, unknown> | null;
  platforms: string[];
  scheduledFor: string | null;
  publishedAt: string | null;
  metaPublishResult: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export async function sqlGetCampaigns(): Promise<CampaignRecord[]> {
  try {
    const rows = await db.select().from(campaigns).orderBy(desc(campaigns.createdAt));
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      serviceCategory: r.serviceCategory,
      targetAudience: r.targetAudience || '',
      goal: r.goal || '',
      aspectRatio: r.aspectRatio || '1:1',
      headline: r.headline || '',
      hook: r.hook || '',
      bodyCopy: r.bodyCopy || '',
      callToAction: r.callToAction || '',
      hashtags: Array.isArray(r.hashtags) ? r.hashtags : [],
      graphicData: r.graphicData || null,
      customGraphicImage: r.customGraphicImage || null,
      status: r.status,
      approval: r.approval || { approved: false, approvedAt: null, approvedBy: null },
      platforms: Array.isArray(r.platforms) ? r.platforms : ['facebook', 'instagram'],
      scheduledFor: toIsoString(r.scheduledFor),
      publishedAt: toIsoString(r.publishedAt),
      metaPublishResult: r.metaPublishResult || null,
      createdAt: toIsoString(r.createdAt) || new Date().toISOString(),
      updatedAt: toIsoString(r.updatedAt) || new Date().toISOString(),
    }));
  } catch (error) {
    console.error('SQL getCampaigns failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function sqlUpsertCampaign(campaign: Record<string, unknown>): Promise<void> {
  try {
    const values = {
      id: String(campaign.id),
      title: String(campaign.title || 'Untitled Campaign'),
      serviceCategory: String(campaign.serviceCategory || 'Personal Concierge'),
      targetAudience: String(campaign.targetAudience || ''),
      goal: String(campaign.goal || ''),
      aspectRatio: String(campaign.aspectRatio || '1:1'),
      headline: String(campaign.headline || ''),
      hook: String(campaign.hook || ''),
      bodyCopy: String(campaign.bodyCopy || ''),
      callToAction: String(campaign.callToAction || ''),
      hashtags: Array.isArray(campaign.hashtags) ? (campaign.hashtags as string[]) : [],
      graphicData: (campaign.graphicData as Record<string, unknown>) || null,
      customGraphicImage: campaign.customGraphicImage ? String(campaign.customGraphicImage) : null,
      status: String(campaign.status || 'draft'),
      approval: (campaign.approval as Record<string, unknown>) || null,
      platforms: Array.isArray(campaign.platforms)
        ? (campaign.platforms as string[])
        : ['facebook', 'instagram'],
      scheduledFor: toNullableDate(campaign.scheduledFor),
      publishedAt: toNullableDate(campaign.publishedAt),
      metaPublishResult: (campaign.metaPublishResult as Record<string, unknown>) || null,
      createdAt: toDateOrNow(campaign.createdAt),
      updatedAt: toDateOrNow(campaign.updatedAt),
    };

    await db
      .insert(campaigns)
      .values(values)
      .onConflictDoUpdate({
        target: campaigns.id,
        set: {
          title: values.title,
          serviceCategory: values.serviceCategory,
          targetAudience: values.targetAudience,
          goal: values.goal,
          aspectRatio: values.aspectRatio,
          headline: values.headline,
          hook: values.hook,
          bodyCopy: values.bodyCopy,
          callToAction: values.callToAction,
          hashtags: values.hashtags,
          graphicData: values.graphicData,
          customGraphicImage: values.customGraphicImage,
          status: values.status,
          approval: values.approval,
          platforms: values.platforms,
          scheduledFor: values.scheduledFor,
          publishedAt: values.publishedAt,
          metaPublishResult: values.metaPublishResult,
          updatedAt: values.updatedAt,
        },
      });
  } catch (error) {
    console.error('SQL upsertCampaign failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function sqlDeleteCampaign(campaignId: string): Promise<void> {
  try {
    await db.delete(campaigns).where(eq(campaigns.id, campaignId));
  } catch (error) {
    console.error('SQL deleteCampaign failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

// ----------------- INQUIRIES -----------------
export async function sqlGetInquiries() {
  try {
    const rows = await db.select().from(inquiries).orderBy(desc(inquiries.createdAt));
    return rows.map((r) => ({
      id: r.id,
      userId: r.userId || null,
      customerName: r.customerName,
      whatsappNumber: r.whatsappNumber,
      email: r.email || '',
      serviceCategory: r.serviceCategory,
      location: r.location || '',
      preferredDate: r.preferredDate || '',
      urgency: r.urgency || 'Standard',
      taskDescription: r.taskDescription,
      additionalDetails: r.additionalDetails || '',
      businessName: r.businessName || '',
      existingWebsite: r.existingWebsite || '',
      websiteType: r.websiteType || '',
      includeMaintenance: Boolean(r.includeMaintenance),
      status: r.status,
      adminNotes: r.adminNotes || '',
      createdAt: toIsoString(r.createdAt) || new Date().toISOString(),
      updatedAt: toIsoString(r.updatedAt) || new Date().toISOString(),
    }));
  } catch (error) {
    console.error('SQL getInquiries failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function sqlUpsertInquiry(inquiry: Record<string, unknown>): Promise<void> {
  try {
    const values = {
      id: String(inquiry.id),
      userId: typeof inquiry.userId === 'number' ? inquiry.userId : null,
      customerName: String(inquiry.customerName || ''),
      whatsappNumber: String(inquiry.whatsappNumber || ''),
      email: String(inquiry.email || ''),
      serviceCategory: String(inquiry.serviceCategory || ''),
      location: String(inquiry.location || ''),
      preferredDate: String(inquiry.preferredDate || ''),
      urgency: String(inquiry.urgency || 'Standard'),
      taskDescription: String(inquiry.taskDescription || ''),
      additionalDetails: String(inquiry.additionalDetails || ''),
      businessName: String(inquiry.businessName || ''),
      existingWebsite: String(inquiry.existingWebsite || ''),
      websiteType: String(inquiry.websiteType || ''),
      includeMaintenance: Boolean(inquiry.includeMaintenance),
      status: String(inquiry.status || 'new'),
      adminNotes: String(inquiry.adminNotes || ''),
      createdAt: toDateOrNow(inquiry.createdAt),
      updatedAt: toDateOrNow(inquiry.updatedAt),
    };

    await db
      .insert(inquiries)
      .values(values)
      .onConflictDoUpdate({
        target: inquiries.id,
        set: {
          status: values.status,
          adminNotes: values.adminNotes,
          updatedAt: values.updatedAt,
        },
      });
  } catch (error) {
    console.error('SQL upsertInquiry failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function sqlDeleteInquiry(inquiryId: string): Promise<void> {
  try {
    await db.delete(inquiries).where(eq(inquiries.id, inquiryId));
  } catch (error) {
    console.error('SQL deleteInquiry failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

// ----------------- CUSTOMER REVIEWS -----------------
export async function sqlGetReviews() {
  try {
    const rows = await db.select().from(customerReviews).orderBy(desc(customerReviews.createdAt));
    return rows.map((r) => ({
      id: r.id,
      userId: r.userId || null,
      customerName: r.customerName,
      displayName: r.displayName,
      serviceCategory: r.serviceCategory,
      rating: r.rating,
      reviewText: r.reviewText,
      contactInformation: r.contactInformation || null,
      verifiedCustomer: Boolean(r.verifiedCustomer),
      hasMatchingCompletedRecord: Boolean(r.hasMatchingCompletedRecord),
      matchedInquiryId: r.matchedInquiryId || null,
      displayPermission: Boolean(r.displayPermission),
      status: r.status,
      adminNotes: r.adminNotes || '',
      reviewedBy: r.reviewedBy || null,
      approvedAt: toIsoString(r.approvedAt),
      createdAt: toIsoString(r.createdAt) || new Date().toISOString(),
      updatedAt: toIsoString(r.updatedAt) || new Date().toISOString(),
    }));
  } catch (error) {
    console.error('SQL getReviews failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function sqlUpsertReview(review: Record<string, unknown>): Promise<void> {
  try {
    const values = {
      id: String(review.id),
      userId: typeof review.userId === 'number' ? review.userId : null,
      customerName: String(review.customerName || ''),
      displayName: String(review.displayName || 'Allora Customer'),
      serviceCategory: String(review.serviceCategory || 'Local Assistance'),
      rating: Number(review.rating) || 5,
      reviewText: String(review.reviewText || ''),
      contactInformation: review.contactInformation ? String(review.contactInformation) : null,
      verifiedCustomer: Boolean(review.verifiedCustomer),
      hasMatchingCompletedRecord: Boolean(review.hasMatchingCompletedRecord),
      matchedInquiryId: review.matchedInquiryId ? String(review.matchedInquiryId) : null,
      displayPermission: review.displayPermission !== undefined ? Boolean(review.displayPermission) : true,
      status: String(review.status || 'pending'),
      adminNotes: String(review.adminNotes || ''),
      reviewedBy: review.reviewedBy ? String(review.reviewedBy) : null,
      approvedAt: toNullableDate(review.approvedAt),
      createdAt: toDateOrNow(review.createdAt),
      updatedAt: toDateOrNow(review.updatedAt),
    };

    await db
      .insert(customerReviews)
      .values(values)
      .onConflictDoUpdate({
        target: customerReviews.id,
        set: {
          displayName: values.displayName,
          verifiedCustomer: values.verifiedCustomer,
          displayPermission: values.displayPermission,
          status: values.status,
          adminNotes: values.adminNotes,
          reviewedBy: values.reviewedBy,
          approvedAt: values.approvedAt,
          updatedAt: values.updatedAt,
        },
      });
  } catch (error) {
    console.error('SQL upsertReview failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function sqlDeleteReview(reviewId: string): Promise<void> {
  try {
    await db.delete(customerReviews).where(eq(customerReviews.id, reviewId));
  } catch (error) {
    console.error('SQL deleteReview failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

// ----------------- RECENT WORK -----------------
export async function sqlGetRecentWork() {
  try {
    const rows = await db.select().from(recentWork);
    rows.sort((a, b) => String(a.id).localeCompare(String(b.id)));
    return rows.map((r) => ({
      id: r.id,
      jobNumber: r.jobNumber,
      title: r.title,
      category: r.category,
      description: r.description,
      location: r.location || 'Sylhet, Bangladesh',
      status: r.status || 'Completed',
      imageUrl: r.imageUrl || '',
      updatedAt: toIsoString(r.updatedAt) || new Date().toISOString(),
    }));
  } catch (error) {
    console.error('SQL getRecentWork failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function sqlUpsertRecentWorkItem(item: Record<string, unknown>): Promise<void> {
  try {
    const values = {
      id: String(item.id),
      jobNumber: String(item.jobNumber || 'JOB 01'),
      title: String(item.title || ''),
      category: String(item.category || ''),
      description: String(item.description || ''),
      location: String(item.location || 'Sylhet, Bangladesh'),
      status: String(item.status || 'Completed'),
      imageUrl: String(item.imageUrl || ''),
      updatedAt: toDateOrNow(item.updatedAt),
    };

    await db
      .insert(recentWork)
      .values(values)
      .onConflictDoUpdate({
        target: recentWork.id,
        set: {
          jobNumber: values.jobNumber,
          title: values.title,
          category: values.category,
          description: values.description,
          location: values.location,
          status: values.status,
          imageUrl: values.imageUrl,
          updatedAt: values.updatedAt,
        },
      });
  } catch (error) {
    console.error('SQL upsertRecentWorkItem failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

// ----------------- SESSIONS & REPUTATION CONFIG -----------------
export async function sqlGetAdminSession(token: string) {
  try {
    const rows = await db
      .select()
      .from(adminSessions)
      .where(eq(adminSessions.token, token))
      .limit(1);
    return rows[0] || null;
  } catch (error) {
    console.error('SQL getAdminSession failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function sqlUpsertAdminSession(
  token: string,
  sessionData: {
    email: string;
    isAdmin: boolean;
    ip?: string;
    userAgent?: string;
    createdAt: number;
    lastActiveAt: number;
  }
): Promise<void> {
  try {
    await db
      .insert(adminSessions)
      .values({
        token,
        email: sessionData.email,
        isAdmin: sessionData.isAdmin,
        ip: sessionData.ip || 'unknown',
        userAgent: sessionData.userAgent || 'unknown',
        createdAt: sessionData.createdAt,
        lastActiveAt: sessionData.lastActiveAt,
      })
      .onConflictDoUpdate({
        target: adminSessions.token,
        set: {
          lastActiveAt: sessionData.lastActiveAt,
        },
      });
  } catch (error) {
    console.error('SQL upsertAdminSession failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function sqlDeleteAdminSession(token: string): Promise<void> {
  try {
    await db.delete(adminSessions).where(eq(adminSessions.token, token));
  } catch (error) {
    console.error('SQL deleteAdminSession failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function sqlGetReputationConfig(): Promise<Record<string, unknown> | null> {
  try {
    const rows = await db
      .select()
      .from(reputationSettings)
      .where(eq(reputationSettings.id, 'reputation'))
      .limit(1);
    return rows[0]?.config || null;
  } catch (error) {
    console.error('SQL getReputationConfig failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function sqlUpsertReputationConfig(config: Record<string, unknown>): Promise<void> {
  try {
    await db
      .insert(reputationSettings)
      .values({
        id: 'reputation',
        config,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: reputationSettings.id,
        set: {
          config,
          updatedAt: new Date(),
        },
      });
  } catch (error) {
    console.error('SQL upsertReputationConfig failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}
